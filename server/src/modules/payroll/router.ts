import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import type { PayrollRun, Payslip, PayrollRunStatus } from '@prisma/client';
import type { PayrollRunDto, PayslipDto, PayslipLine } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { money, dateOnly, parseDateOnly, iso } from '../../lib/serialize.js';
import { requireRole, orgScope } from '../../middleware/auth.js';
import { computePayslip, sumRunTotals, dayAfter } from './service.js';

/** Mounted at /api — routes are /payroll/runs* and /payslips/mine. */
export const payrollRouter = Router();

type PayslipWithWorker = Payslip & { worker?: { firstName: string; lastName: string } | null };

function toPayslipDto(p: PayslipWithWorker, run?: Pick<PayrollRun, 'periodStart' | 'periodEnd'>): PayslipDto {
  const dto: PayslipDto = {
    id: p.id,
    payrollRunId: p.payrollRunId,
    workerId: p.workerId,
    currency: p.currency,
    gross: money(p.gross),
    employerCost: money(p.employerCost),
    deductions: money(p.deductions),
    reimbursements: money(p.reimbursements),
    net: money(p.net),
    lines: (Array.isArray(p.lines) ? p.lines : []) as unknown as PayslipLine[],
  };
  if (p.worker) dto.workerName = `${p.worker.firstName} ${p.worker.lastName}`;
  if (run) {
    dto.periodStart = dateOnly(run.periodStart);
    dto.periodEnd = dateOnly(run.periodEnd);
  }
  return dto;
}

function toRunDto(r: PayrollRun, payslipCount: number, payslips?: PayslipWithWorker[]): PayrollRunDto {
  const dto: PayrollRunDto = {
    id: r.id,
    orgId: r.orgId,
    countryCode: r.countryCode,
    currency: r.currency,
    periodStart: dateOnly(r.periodStart),
    periodEnd: dateOnly(r.periodEnd),
    status: r.status,
    totalGross: money(r.totalGross),
    totalEmployerCost: money(r.totalEmployerCost),
    totalNet: money(r.totalNet),
    payslipCount,
    rejectedReason: r.rejectedReason,
    processedAt: iso(r.processedAt),
    createdAt: iso(r.createdAt)!,
  };
  if (payslips) dto.payslips = payslips.map((p) => toPayslipDto(p));
  return dto;
}

const dateOnlyInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine((s) => !Number.isNaN(parseDateOnly(s).getTime()) && dateOnly(parseDateOnly(s)) === s, 'invalid date');

const createRunSchema = z
  .object({
    countryCode: z.string().length(3),
    periodStart: dateOnlyInput,
    periodEnd: dateOnlyInput,
    orgId: z.string().min(1).optional(),
  })
  .refine((b) => b.periodEnd >= b.periodStart, { message: 'periodEnd must be on or after periodStart', path: ['periodEnd'] });

const rejectSchema = z.object({
  reason: z.string().trim().min(1).max(2000),
});

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

async function loadScopedRun(req: Request, id: string): Promise<PayrollRun> {
  const orgId = orgScope(req);
  const run = await prisma.payrollRun.findFirst({ where: { id, ...(orgId ? { orgId } : {}) } });
  if (!run) throw ApiError.notFound('Payroll run not found');
  return run;
}

payrollRouter.post('/payroll/runs', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const body = createRunSchema.parse(req.body);
    const auth = req.auth!;

    let orgId: string;
    if (auth.role === 'ADMIN') {
      if (!body.orgId) throw ApiError.badRequest('orgId is required for platform admins', 'org_required');
      const org = await prisma.organization.findUnique({ where: { id: body.orgId } });
      if (!org) throw ApiError.notFound('Organization not found');
      orgId = org.id;
    } else {
      if (!auth.orgId) throw ApiError.forbidden('No organization');
      orgId = auth.orgId;
    }

    const country = await prisma.country.findUnique({ where: { code: body.countryCode } });
    if (!country) throw ApiError.badRequest(`Unsupported country: ${body.countryCode}`, 'unsupported_country');

    const periodStart = parseDateOnly(body.periodStart);
    const periodEnd = parseDateOnly(body.periodEnd);

    const existing = await prisma.payrollRun.findUnique({
      where: { orgId_countryCode_periodStart_periodEnd: { orgId, countryCode: country.code, periodStart, periodEnd } },
    });
    if (existing) throw ApiError.conflict('A payroll run already exists for this period', 'duplicate_period');

    let result: { run: PayrollRun; payslipCount: number; reimbursedClaims: number };
    try {
      result = await prisma.$transaction(async (tx) => {
        const contracts = await tx.contract.findMany({
          where: { orgId, countryCode: country.code, status: 'ACTIVE' },
          orderBy: { createdAt: 'asc' },
        });
        if (contracts.length === 0) {
          throw ApiError.badRequest(`No active contracts in ${country.code} for this organization`, 'no_active_contracts');
        }

        const run = await tx.payrollRun.create({
          data: { orgId, countryCode: country.code, currency: country.currency, periodStart, periodEnd, status: 'DRAFT' },
        });

        const calcs = [];
        let reimbursedClaims = 0;
        for (const contract of contracts) {
          const claims = await tx.expenseClaim.findMany({
            where: {
              workerId: contract.workerId,
              orgId,
              status: 'APPROVED',
              reimbursedInPayslipId: null,
              createdAt: { gte: periodStart, lt: dayAfter(periodEnd) },
            },
            orderBy: { createdAt: 'asc' },
          });
          const calc = computePayslip({
            annualSalary: contract.annualSalary,
            employerBurdenPct: country.employerBurdenPct,
            claims: claims.map((c) => ({ id: c.id, description: c.description, amount: c.amount })),
          });
          const payslip = await tx.payslip.create({
            data: {
              payrollRunId: run.id,
              workerId: contract.workerId,
              currency: contract.currency,
              gross: calc.gross,
              employerCost: calc.employerCost,
              deductions: calc.deductions,
              reimbursements: calc.reimbursements,
              net: calc.net,
              lines: calc.lines as unknown as Prisma.InputJsonValue,
            },
          });
          if (claims.length > 0) {
            // Guarded flip: a claim can only ever be reimbursed once.
            const flipped = await tx.expenseClaim.updateMany({
              where: { id: { in: claims.map((c) => c.id) }, status: 'APPROVED', reimbursedInPayslipId: null },
              data: { status: 'REIMBURSED', reimbursedInPayslipId: payslip.id },
            });
            if (flipped.count !== claims.length) {
              throw ApiError.conflict('Expense claims changed concurrently; retry', 'expense_conflict');
            }
            reimbursedClaims += claims.length;
          }
          calcs.push(calc);
        }

        const totals = sumRunTotals(calcs);
        const finalRun = await tx.payrollRun.update({ where: { id: run.id }, data: totals });
        await audit(tx, {
          orgId,
          actorUserId: auth.sub,
          action: 'payroll.create',
          entity: 'PayrollRun',
          entityId: run.id,
          meta: {
            countryCode: country.code,
            periodStart: body.periodStart,
            periodEnd: body.periodEnd,
            payslipCount: calcs.length,
            reimbursedClaims,
            totalGross: money(totals.totalGross),
            totalNet: money(totals.totalNet),
          },
        });
        return { run: finalRun, payslipCount: calcs.length, reimbursedClaims };
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw ApiError.conflict('A payroll run already exists for this period', 'duplicate_period');
      }
      throw err;
    }

    const payslips = await prisma.payslip.findMany({
      where: { payrollRunId: result.run.id },
      include: { worker: { select: { firstName: true, lastName: true } } },
      orderBy: { id: 'asc' },
    });
    res.status(201).json(toRunDto(result.run, payslips.length, payslips));
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/payroll/runs', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const orgId = orgScope(req);
    const where: Prisma.PayrollRunWhereInput = orgId ? { orgId } : {};
    const status = req.query.status;
    if (typeof status === 'string' && status.length > 0) {
      const allowed = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PROCESSED', 'REJECTED'];
      if (!allowed.includes(status)) throw ApiError.badRequest(`Invalid status: ${status}`);
      where.status = status as PayrollRunStatus;
    }
    const runs = await prisma.payrollRun.findMany({
      where,
      include: { _count: { select: { payslips: true } } },
      orderBy: [{ periodStart: 'desc' }, { createdAt: 'desc' }],
    });
    res.json(runs.map((r) => toRunDto(r, r._count.payslips)));
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/payroll/runs/:id', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const run = await loadScopedRun(req, req.params.id as string);
    const payslips = await prisma.payslip.findMany({
      where: { payrollRunId: run.id },
      include: { worker: { select: { firstName: true, lastName: true } } },
      orderBy: { id: 'asc' },
    });
    res.json(toRunDto(run, payslips.length, payslips));
  } catch (err) {
    next(err);
  }
});

/** Shared guarded transition: from -> to, audited in one transaction. */
async function transitionRun(
  req: Request,
  opts: {
    from: PayrollRunStatus;
    to: PayrollRunStatus;
    verb: string;
    action: string;
    data?: Prisma.PayrollRunUpdateManyMutationInput;
    meta?: Record<string, unknown>;
    after?: (tx: Prisma.TransactionClient, run: PayrollRun) => Promise<Record<string, unknown> | void>;
  },
): Promise<PayrollRunDto> {
  const auth = req.auth!;
  const run = await loadScopedRun(req, req.params.id as string);
  if (run.status !== opts.from) {
    throw ApiError.conflict(`Cannot ${opts.verb} a payroll run in status ${run.status} (expected ${opts.from})`);
  }
  const updated = await prisma.$transaction(async (tx) => {
    const r = await tx.payrollRun.updateMany({
      where: { id: run.id, status: opts.from },
      data: { ...(opts.data ?? {}), status: opts.to },
    });
    if (r.count !== 1) throw ApiError.conflict('Payroll run status changed concurrently');
    const extraMeta = opts.after ? await opts.after(tx, run) : undefined;
    await audit(tx, {
      orgId: run.orgId,
      actorUserId: auth.sub,
      action: opts.action,
      entity: 'PayrollRun',
      entityId: run.id,
      meta: { from: opts.from, to: opts.to, ...(opts.meta ?? {}), ...(extraMeta ?? {}) },
    });
    return tx.payrollRun.findUniqueOrThrow({
      where: { id: run.id },
      include: { _count: { select: { payslips: true } } },
    });
  });
  return toRunDto(updated, updated._count.payslips);
}

payrollRouter.post('/payroll/runs/:id/submit', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    res.json(await transitionRun(req, { from: 'DRAFT', to: 'PENDING_APPROVAL', verb: 'submit', action: 'payroll.submit' }));
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/payroll/runs/:id/approve', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    res.json(await transitionRun(req, { from: 'PENDING_APPROVAL', to: 'APPROVED', verb: 'approve', action: 'payroll.approve' }));
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/payroll/runs/:id/reject', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const body = rejectSchema.parse(req.body);
    res.json(
      await transitionRun(req, {
        from: 'PENDING_APPROVAL',
        to: 'REJECTED',
        verb: 'reject',
        action: 'payroll.reject',
        data: { rejectedReason: body.reason },
        meta: { reason: body.reason },
        // A rejected run will never pay out: release its expense claims so a
        // later run can reimburse them (otherwise they'd be stranded).
        after: async (tx, run) => {
          const payslips = await tx.payslip.findMany({ where: { payrollRunId: run.id }, select: { id: true } });
          const released = await tx.expenseClaim.updateMany({
            where: { reimbursedInPayslipId: { in: payslips.map((p) => p.id) }, status: 'REIMBURSED' },
            data: { status: 'APPROVED', reimbursedInPayslipId: null },
          });
          return { releasedClaims: released.count };
        },
      }),
    );
  } catch (err) {
    next(err);
  }
});

payrollRouter.post('/payroll/runs/:id/process', requireRole('ADMIN'), async (req, res, next) => {
  try {
    res.json(
      await transitionRun(req, {
        from: 'APPROVED',
        to: 'PROCESSED',
        verb: 'process',
        action: 'payroll.process',
        data: { processedAt: new Date() },
      }),
    );
  } catch (err) {
    next(err);
  }
});

payrollRouter.get('/payslips/mine', requireRole('WORKER'), async (req, res, next) => {
  try {
    const workerId = req.auth!.workerId;
    if (!workerId) {
      res.json([]);
      return;
    }
    const payslips = await prisma.payslip.findMany({
      where: { workerId },
      include: { payrollRun: { select: { periodStart: true, periodEnd: true } } },
      orderBy: [{ payrollRun: { periodStart: 'desc' } }, { payrollRun: { createdAt: 'desc' } }],
    });
    res.json(payslips.map((p) => toPayslipDto(p, p.payrollRun)));
  } catch (err) {
    next(err);
  }
});
