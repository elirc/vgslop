import { Router, type Request } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import type { ExpenseClaimDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { iso, money } from '../../lib/serialize.js';
import { requireRole, orgScope } from '../../middleware/auth.js';

export const expensesRouter = Router();

type ExpenseRow = Prisma.ExpenseClaimGetPayload<{ include: { worker: true } }>;

function toExpenseDto(e: ExpenseRow): ExpenseClaimDto {
  return {
    id: e.id,
    workerId: e.workerId,
    workerName: `${e.worker.firstName} ${e.worker.lastName}`,
    orgId: e.orgId,
    category: e.category,
    description: e.description,
    amount: money(e.amount),
    currency: e.currency,
    receiptName: e.receiptName,
    status: e.status,
    decidedAt: iso(e.decidedAt),
    createdAt: e.createdAt.toISOString(),
  };
}

function requireWorkerId(req: Request): string {
  const workerId = req.auth!.workerId;
  if (!workerId) throw ApiError.forbidden('No worker profile linked to this account');
  return workerId;
}

/** Accepts 12.5 or "12.50"; must be > 0 with at most 2 decimal places. */
const amountSchema = z
  .union([z.number(), z.string().regex(/^\d+(\.\d+)?$/, 'Expected a decimal amount')])
  .transform((v, ctx) => {
    let d: Prisma.Decimal;
    try {
      d = new Prisma.Decimal(v);
    } catch {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid amount' });
      return z.NEVER;
    }
    if (!d.isFinite() || d.lte(0)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Amount must be greater than 0' });
      return z.NEVER;
    }
    if (d.decimalPlaces() > 2) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Amount may have at most 2 decimal places' });
      return z.NEVER;
    }
    return d;
  });

const createSchema = z.object({
  category: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(1000),
  amount: amountSchema,
  receiptName: z.string().trim().min(1).max(255).optional(),
});

const statusFilter = z.enum(['PENDING', 'APPROVED', 'REJECTED', 'REIMBURSED']).optional();

expensesRouter.post('/', requireRole('WORKER'), async (req, res, next) => {
  try {
    const body = createSchema.parse(req.body);
    const workerId = requireWorkerId(req);
    const worker = await prisma.worker.findUnique({ where: { id: workerId }, include: { country: true } });
    if (!worker) throw ApiError.notFound('Worker not found');

    const created = await prisma.$transaction(async (tx) => {
      const row = await tx.expenseClaim.create({
        data: {
          workerId: worker.id,
          orgId: worker.orgId,
          category: body.category,
          description: body.description,
          amount: body.amount,
          currency: worker.country.currency,
          receiptName: body.receiptName ?? null,
          status: 'PENDING',
        },
        include: { worker: true },
      });
      await audit(tx, {
        orgId: worker.orgId,
        actorUserId: req.auth!.sub,
        action: 'expense.submit',
        entity: 'ExpenseClaim',
        entityId: row.id,
        meta: { category: row.category, amount: money(row.amount), currency: row.currency },
      });
      return row;
    });

    res.status(201).json(toExpenseDto(created));
  } catch (err) {
    next(err);
  }
});

expensesRouter.get('/', async (req, res, next) => {
  try {
    const status = statusFilter.parse(req.query.status);
    const where: Prisma.ExpenseClaimWhereInput = { status };
    if (req.auth!.role === 'WORKER') {
      where.workerId = requireWorkerId(req);
    } else {
      where.orgId = orgScope(req);
    }
    const rows = await prisma.expenseClaim.findMany({
      where,
      include: { worker: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(rows.map(toExpenseDto));
  } catch (err) {
    next(err);
  }
});

async function decide(req: Request, decision: 'APPROVED' | 'REJECTED') {
  const id = String(req.params.id);
  const existing = await prisma.expenseClaim.findFirst({ where: { id, orgId: orgScope(req) } });
  if (!existing) throw ApiError.notFound('Expense claim not found');
  if (existing.status !== 'PENDING') {
    throw ApiError.conflict(`Cannot ${decision === 'APPROVED' ? 'approve' : 'reject'} a ${existing.status} claim`);
  }

  return prisma.$transaction(async (tx) => {
    const result = await tx.expenseClaim.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: decision, decidedById: req.auth!.sub, decidedAt: new Date() },
    });
    if (result.count === 0) throw ApiError.conflict('Claim is no longer pending');
    await audit(tx, {
      orgId: existing.orgId,
      actorUserId: req.auth!.sub,
      action: decision === 'APPROVED' ? 'expense.approve' : 'expense.reject',
      entity: 'ExpenseClaim',
      entityId: id,
      meta: { workerId: existing.workerId, amount: money(existing.amount), currency: existing.currency },
    });
    return tx.expenseClaim.findUniqueOrThrow({ where: { id }, include: { worker: true } });
  });
}

expensesRouter.post('/:id/approve', requireRole('CLIENT_ADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    res.json(toExpenseDto(await decide(req, 'APPROVED')));
  } catch (err) {
    next(err);
  }
});

expensesRouter.post('/:id/reject', requireRole('CLIENT_ADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    res.json(toExpenseDto(await decide(req, 'REJECTED')));
  } catch (err) {
    next(err);
  }
});
