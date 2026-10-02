import { Router } from 'express';
import type { Request } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import type { Contract } from '@prisma/client';
import type { ContractDto, ContractStatus } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { money, dateOnly, parseDateOnly, iso } from '../../lib/serialize.js';
import { requireRole, orgScope } from '../../middleware/auth.js';

export const contractsRouter = Router();

const OPEN_STATUSES: ContractStatus[] = ['DRAFT', 'SENT', 'SIGNED', 'ACTIVE'];
const ALL_STATUSES = ['DRAFT', 'SENT', 'SIGNED', 'ACTIVE', 'TERMINATED'] as const;

function toContractDto(c: Contract): ContractDto {
  return {
    id: c.id,
    workerId: c.workerId,
    orgId: c.orgId,
    countryCode: c.countryCode,
    currency: c.currency,
    annualSalary: money(c.annualSalary),
    probationMonths: c.probationMonths,
    ptoDays: c.ptoDays,
    noticeDays: c.noticeDays,
    status: c.status,
    startDate: dateOnly(c.startDate),
    endDate: c.endDate ? dateOnly(c.endDate) : null,
    signedAt: iso(c.signedAt),
    terminatedAt: iso(c.terminatedAt),
    terminationReason: c.terminationReason,
  };
}

const dateOnlyInput = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine((s) => !Number.isNaN(parseDateOnly(s).getTime()) && dateOnly(parseDateOnly(s)) === s, 'invalid date');

const moneyInput = z
  .union([z.number(), z.string()])
  .refine((v) => /^-?\d+(\.\d+)?$/.test(String(v).trim()), 'must be a number')
  .transform((v) => new Prisma.Decimal(String(v).trim()))
  .refine((d) => d.gt(0), 'must be greater than 0')
  .refine((d) => d.lt('1000000000000'), 'too large');

const createContractSchema = z.object({
  workerId: z.string().min(1),
  annualSalary: moneyInput,
  probationMonths: z.number().int().min(0),
  ptoDays: z.number().int().min(0),
  noticeDays: z.number().int().min(0),
  startDate: dateOnlyInput,
});

const terminateSchema = z.object({
  reason: z.string().trim().min(1).max(2000),
});

/**
 * Load a contract the caller may see: org-scoped for ADMIN/CLIENT_ADMIN,
 * own-only for WORKER. Anything else is a 404 (never leak existence).
 */
async function loadVisibleContract(req: Request, id: string): Promise<Contract> {
  const auth = req.auth!;
  const orgId = orgScope(req);
  const where: Prisma.ContractWhereInput = { id };
  if (orgId) where.orgId = orgId;
  if (auth.role === 'WORKER') {
    if (!auth.workerId) throw ApiError.notFound('Contract not found');
    where.workerId = auth.workerId;
  }
  const contract = await prisma.contract.findFirst({ where });
  if (!contract) throw ApiError.notFound('Contract not found');
  return contract;
}

function requireStatus(c: Contract, expected: ContractStatus, action: string) {
  if (c.status !== expected) {
    throw ApiError.conflict(`Cannot ${action} a contract in status ${c.status} (expected ${expected})`);
  }
}

contractsRouter.post('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const body = createContractSchema.parse(req.body);
    const auth = req.auth!;
    const orgId = orgScope(req);

    const worker = await prisma.worker.findFirst({
      where: { id: body.workerId, ...(orgId ? { orgId } : {}) },
      include: { country: true },
    });
    if (!worker) throw ApiError.notFound('Worker not found');

    const country = worker.country;
    const violations: string[] = [];
    if (body.probationMonths > country.probationMaxMonths) {
      violations.push(`probationMonths must be <= ${country.probationMaxMonths} in ${country.code}`);
    }
    if (body.ptoDays < country.minAnnualLeaveDays) {
      violations.push(`ptoDays must be >= ${country.minAnnualLeaveDays} in ${country.code}`);
    }
    if (body.noticeDays < country.noticePeriodDays) {
      violations.push(`noticeDays must be >= ${country.noticePeriodDays} in ${country.code}`);
    }
    if (violations.length > 0) throw ApiError.badRequest(violations.join('; '), 'country_rule');

    const contract = await prisma.$transaction(async (tx) => {
      const open = await tx.contract.findFirst({
        where: { workerId: worker.id, status: { in: OPEN_STATUSES } },
      });
      if (open) {
        throw ApiError.conflict(`Worker already has a ${open.status} contract`, 'active_contract_exists');
      }
      const c = await tx.contract.create({
        data: {
          workerId: worker.id,
          orgId: worker.orgId,
          countryCode: country.code,
          currency: country.currency,
          annualSalary: body.annualSalary.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP),
          probationMonths: body.probationMonths,
          ptoDays: body.ptoDays,
          noticeDays: body.noticeDays,
          status: 'DRAFT',
          startDate: parseDateOnly(body.startDate),
        },
      });
      await audit(tx, {
        orgId: worker.orgId,
        actorUserId: auth.sub,
        action: 'contract.create',
        entity: 'Contract',
        entityId: c.id,
        meta: { workerId: worker.id, annualSalary: money(c.annualSalary), currency: c.currency },
      });
      return c;
    });

    res.status(201).json(toContractDto(contract));
  } catch (err) {
    next(err);
  }
});

contractsRouter.get('/', async (req, res, next) => {
  try {
    const auth = req.auth!;
    const orgId = orgScope(req);
    const where: Prisma.ContractWhereInput = {};
    if (orgId) where.orgId = orgId;

    const status = req.query.status;
    if (typeof status === 'string' && status.length > 0) {
      if (!(ALL_STATUSES as readonly string[]).includes(status)) {
        throw ApiError.badRequest(`Invalid status: ${status}`);
      }
      where.status = status as ContractStatus;
    }
    const workerId = req.query.workerId;
    if (typeof workerId === 'string' && workerId.length > 0) where.workerId = workerId;

    if (auth.role === 'WORKER') {
      if (!auth.workerId) {
        res.json([]);
        return;
      }
      // A worker's filter can never widen beyond their own contracts.
      if (where.workerId && where.workerId !== auth.workerId) {
        res.json([]);
        return;
      }
      where.workerId = auth.workerId;
    }

    const contracts = await prisma.contract.findMany({ where, orderBy: { createdAt: 'desc' } });
    res.json(contracts.map(toContractDto));
  } catch (err) {
    next(err);
  }
});

contractsRouter.get('/:id', async (req, res, next) => {
  try {
    const contract = await loadVisibleContract(req, req.params.id as string);
    res.json(toContractDto(contract));
  } catch (err) {
    next(err);
  }
});

contractsRouter.post('/:id/send', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const contract = await loadVisibleContract(req, req.params.id as string);
    requireStatus(contract, 'DRAFT', 'send');
    const updated = await prisma.$transaction(async (tx) => {
      const r = await tx.contract.updateMany({ where: { id: contract.id, status: 'DRAFT' }, data: { status: 'SENT' } });
      if (r.count !== 1) throw ApiError.conflict('Contract status changed concurrently');
      await audit(tx, {
        orgId: contract.orgId,
        actorUserId: auth.sub,
        action: 'contract.send',
        entity: 'Contract',
        entityId: contract.id,
        meta: { from: 'DRAFT', to: 'SENT' },
      });
      return tx.contract.findUniqueOrThrow({ where: { id: contract.id } });
    });
    res.json(toContractDto(updated));
  } catch (err) {
    next(err);
  }
});

contractsRouter.post('/:id/sign', requireRole('ADMIN', 'WORKER'), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const contract = await loadVisibleContract(req, req.params.id as string);
    requireStatus(contract, 'SENT', 'sign');
    const updated = await prisma.$transaction(async (tx) => {
      const r = await tx.contract.updateMany({
        where: { id: contract.id, status: 'SENT' },
        data: { status: 'SIGNED', signedAt: new Date() },
      });
      if (r.count !== 1) throw ApiError.conflict('Contract status changed concurrently');
      await audit(tx, {
        orgId: contract.orgId,
        actorUserId: auth.sub,
        action: 'contract.sign',
        entity: 'Contract',
        entityId: contract.id,
        meta: { from: 'SENT', to: 'SIGNED', signedBy: auth.role },
      });
      return tx.contract.findUniqueOrThrow({ where: { id: contract.id } });
    });
    res.json(toContractDto(updated));
  } catch (err) {
    next(err);
  }
});

contractsRouter.post('/:id/activate', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const contract = await loadVisibleContract(req, req.params.id as string);
    requireStatus(contract, 'SIGNED', 'activate');
    const updated = await prisma.$transaction(async (tx) => {
      const r = await tx.contract.updateMany({ where: { id: contract.id, status: 'SIGNED' }, data: { status: 'ACTIVE' } });
      if (r.count !== 1) throw ApiError.conflict('Contract status changed concurrently');
      const worker = await tx.worker.update({ where: { id: contract.workerId }, data: { status: 'ACTIVE' } });
      await audit(tx, {
        orgId: contract.orgId,
        actorUserId: auth.sub,
        action: 'contract.activate',
        entity: 'Contract',
        entityId: contract.id,
        meta: { from: 'SIGNED', to: 'ACTIVE', workerId: worker.id, workerStatus: worker.status },
      });
      return tx.contract.findUniqueOrThrow({ where: { id: contract.id } });
    });
    res.json(toContractDto(updated));
  } catch (err) {
    next(err);
  }
});

contractsRouter.post('/:id/terminate', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const body = terminateSchema.parse(req.body);
    const contract = await loadVisibleContract(req, req.params.id as string);
    requireStatus(contract, 'ACTIVE', 'terminate');
    const now = new Date();
    const today = parseDateOnly(dateOnly(now));
    const updated = await prisma.$transaction(async (tx) => {
      const r = await tx.contract.updateMany({
        where: { id: contract.id, status: 'ACTIVE' },
        data: { status: 'TERMINATED', terminatedAt: now, endDate: today, terminationReason: body.reason },
      });
      if (r.count !== 1) throw ApiError.conflict('Contract status changed concurrently');
      await tx.worker.update({ where: { id: contract.workerId }, data: { status: 'OFFBOARDING' } });
      await audit(tx, {
        orgId: contract.orgId,
        actorUserId: auth.sub,
        action: 'contract.terminate',
        entity: 'Contract',
        entityId: contract.id,
        meta: { from: 'ACTIVE', to: 'TERMINATED', reason: body.reason, workerId: contract.workerId },
      });
      return tx.contract.findUniqueOrThrow({ where: { id: contract.id } });
    });
    res.json(toContractDto(updated));
  } catch (err) {
    next(err);
  }
});
