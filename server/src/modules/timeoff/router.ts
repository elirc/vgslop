import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import type { TimeOffBalanceDto, TimeOffRequestDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { dateOnly, iso, parseDateOnly } from '../../lib/serialize.js';
import { requireRole, orgScope } from '../../middleware/auth.js';

export const timeoffRouter = Router();

type Db = Prisma.TransactionClient | typeof prisma;

type TimeOffRow = Prisma.TimeOffRequestGetPayload<{ include: { worker: true } }>;

function toTimeOffDto(r: TimeOffRow): TimeOffRequestDto {
  return {
    id: r.id,
    workerId: r.workerId,
    workerName: `${r.worker.firstName} ${r.worker.lastName}`,
    orgId: r.orgId,
    type: r.type,
    startDate: dateOnly(r.startDate),
    endDate: dateOnly(r.endDate),
    days: r.days,
    status: r.status,
    note: r.note,
    decidedAt: iso(r.decidedAt),
    createdAt: r.createdAt.toISOString(),
  };
}

/** Inclusive count of weekdays (Mon–Fri) between two UTC-midnight dates. */
export function countWeekdays(start: Date, end: Date): number {
  let days = 0;
  const cursor = new Date(start.getTime());
  while (cursor.getTime() <= end.getTime()) {
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) days++;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

/** PTO balance for a calendar year: active contract ptoDays minus APPROVED VACATION days starting in that year. */
async function computeBalance(db: Db, workerId: string, year: number) {
  const contract = await db.contract.findFirst({
    where: { workerId, status: 'ACTIVE' },
    orderBy: { startDate: 'desc' },
  });
  const used = await db.timeOffRequest.aggregate({
    _sum: { days: true },
    where: {
      workerId,
      type: 'VACATION',
      status: 'APPROVED',
      startDate: { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) },
    },
  });
  const ptoDays = contract?.ptoDays ?? 0;
  const usedDays = used._sum.days ?? 0;
  return { hasActiveContract: contract !== null, ptoDays, usedDays, remainingDays: ptoDays - usedDays };
}

/** Throws 409 if a VACATION request of `days` starting in `year` is not covered. */
async function assertVacationCovered(db: Db, workerId: string, year: number, days: number) {
  const bal = await computeBalance(db, workerId, year);
  if (!bal.hasActiveContract) {
    throw ApiError.conflict('Worker has no active contract', 'no_active_contract');
  }
  if (bal.remainingDays < days) {
    throw ApiError.conflict(
      `Insufficient PTO balance: ${bal.remainingDays} day(s) remaining, ${days} requested`,
      'insufficient_balance',
    );
  }
}

function requireWorkerId(req: Request): string {
  const workerId = req.auth!.workerId;
  if (!workerId) throw ApiError.forbidden('No worker profile linked to this account');
  return workerId;
}

const dateString = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => !Number.isNaN(parseDateOnly(s).getTime()) && dateOnly(parseDateOnly(s)) === s, 'Invalid date');

const createSchema = z.object({
  type: z.enum(['VACATION', 'SICK', 'PARENTAL', 'UNPAID']),
  startDate: dateString,
  endDate: dateString,
  note: z.string().max(1000).optional(),
});

const statusFilter = z.enum(['PENDING', 'APPROVED', 'DENIED', 'CANCELLED']).optional();

timeoffRouter.post('/', requireRole('WORKER'), async (req, res, next) => {
  try {
    const body = createSchema.parse(req.body);
    const workerId = requireWorkerId(req);
    const worker = await prisma.worker.findUnique({ where: { id: workerId } });
    if (!worker) throw ApiError.notFound('Worker not found');

    const start = parseDateOnly(body.startDate);
    const end = parseDateOnly(body.endDate);
    if (end.getTime() < start.getTime()) {
      throw ApiError.badRequest('endDate must be on or after startDate', 'invalid_range');
    }
    const days = countWeekdays(start, end);
    if (days === 0) throw ApiError.badRequest('Requested range contains no working days', 'no_working_days');

    const created = await prisma.$transaction(async (tx) => {
      if (body.type === 'VACATION') {
        await assertVacationCovered(tx, worker.id, start.getUTCFullYear(), days);
      }
      const row = await tx.timeOffRequest.create({
        data: {
          workerId: worker.id,
          orgId: worker.orgId,
          type: body.type,
          startDate: start,
          endDate: end,
          days,
          note: body.note ?? null,
          status: 'PENDING',
        },
        include: { worker: true },
      });
      await audit(tx, {
        orgId: worker.orgId,
        actorUserId: req.auth!.sub,
        action: 'timeoff.request',
        entity: 'TimeOffRequest',
        entityId: row.id,
        meta: { type: row.type, startDate: body.startDate, endDate: body.endDate, days },
      });
      return row;
    });

    res.status(201).json(toTimeOffDto(created));
  } catch (err) {
    next(err);
  }
});

timeoffRouter.get('/', async (req, res, next) => {
  try {
    const status = statusFilter.parse(req.query.status);
    const where: Prisma.TimeOffRequestWhereInput = { status };
    if (req.auth!.role === 'WORKER') {
      where.workerId = requireWorkerId(req);
    } else {
      where.orgId = orgScope(req);
    }
    const rows = await prisma.timeOffRequest.findMany({
      where,
      include: { worker: true },
      orderBy: [{ startDate: 'desc' }, { createdAt: 'desc' }],
    });
    res.json(rows.map(toTimeOffDto));
  } catch (err) {
    next(err);
  }
});

timeoffRouter.get('/balance/:workerId', async (req, res, next) => {
  try {
    const workerId = String(req.params.workerId);
    const yearParam = z.coerce.number().int().min(1900).max(3000).optional().parse(req.query.year);
    const year = yearParam ?? new Date().getUTCFullYear();

    if (req.auth!.role === 'WORKER') {
      if (req.auth!.workerId !== workerId) throw ApiError.notFound('Worker not found');
    } else {
      const worker = await prisma.worker.findFirst({ where: { id: workerId, orgId: orgScope(req) } });
      if (!worker) throw ApiError.notFound('Worker not found');
    }

    const bal = await computeBalance(prisma, workerId, year);
    const dto: TimeOffBalanceDto = {
      workerId,
      ptoDays: bal.ptoDays,
      usedDays: bal.usedDays,
      remainingDays: bal.remainingDays,
    };
    res.json(dto);
  } catch (err) {
    next(err);
  }
});

async function decide(req: Request, decision: 'APPROVED' | 'DENIED') {
  const id = String(req.params.id);
  const existing = await prisma.timeOffRequest.findFirst({ where: { id, orgId: orgScope(req) } });
  if (!existing) throw ApiError.notFound('Time off request not found');
  if (existing.status !== 'PENDING') {
    throw ApiError.conflict(`Cannot ${decision === 'APPROVED' ? 'approve' : 'deny'} a ${existing.status} request`);
  }

  return prisma.$transaction(async (tx) => {
    if (decision === 'APPROVED' && existing.type === 'VACATION') {
      await assertVacationCovered(tx, existing.workerId, existing.startDate.getUTCFullYear(), existing.days);
    }
    const result = await tx.timeOffRequest.updateMany({
      where: { id, status: 'PENDING' },
      data: { status: decision, decidedById: req.auth!.sub, decidedAt: new Date() },
    });
    if (result.count === 0) throw ApiError.conflict('Request is no longer pending');
    await audit(tx, {
      orgId: existing.orgId,
      actorUserId: req.auth!.sub,
      action: decision === 'APPROVED' ? 'timeoff.approve' : 'timeoff.deny',
      entity: 'TimeOffRequest',
      entityId: id,
      meta: { workerId: existing.workerId, type: existing.type, days: existing.days },
    });
    return tx.timeOffRequest.findUniqueOrThrow({ where: { id }, include: { worker: true } });
  });
}

timeoffRouter.post('/:id/approve', requireRole('CLIENT_ADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    res.json(toTimeOffDto(await decide(req, 'APPROVED')));
  } catch (err) {
    next(err);
  }
});

timeoffRouter.post('/:id/deny', requireRole('CLIENT_ADMIN', 'ADMIN'), async (req, res, next) => {
  try {
    res.json(toTimeOffDto(await decide(req, 'DENIED')));
  } catch (err) {
    next(err);
  }
});

timeoffRouter.post('/:id/cancel', requireRole('WORKER'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const workerId = requireWorkerId(req);
    const existing = await prisma.timeOffRequest.findFirst({ where: { id, workerId } });
    if (!existing) throw ApiError.notFound('Time off request not found');
    if (existing.status !== 'PENDING') {
      throw ApiError.conflict(`Cannot cancel a ${existing.status} request`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.timeOffRequest.updateMany({
        where: { id, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      });
      if (result.count === 0) throw ApiError.conflict('Request is no longer pending');
      await audit(tx, {
        orgId: existing.orgId,
        actorUserId: req.auth!.sub,
        action: 'timeoff.cancel',
        entity: 'TimeOffRequest',
        entityId: id,
        meta: { type: existing.type, days: existing.days },
      });
      return tx.timeOffRequest.findUniqueOrThrow({ where: { id }, include: { worker: true } });
    });

    res.json(toTimeOffDto(updated));
  } catch (err) {
    next(err);
  }
});
