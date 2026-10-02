import { Router } from 'express';
import { z } from 'zod';
import type { DocumentKind, Prisma } from '@prisma/client';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { parseDateOnly } from '../../lib/serialize.js';
import { orgScope, requireRole } from '../../middleware/auth.js';
import { canAccessWorker, canTransition, toWorkerDto } from './service.js';

export const workersRouter = Router();

const workerStatus = z.enum(['ONBOARDING', 'ACTIVE', 'OFFBOARDING', 'TERMINATED']);
const dateOnlyStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'invalid date');

/** Include the id of the worker's ACTIVE contract (if any). */
const activeContractInclude = {
  contracts: { where: { status: 'ACTIVE' as const }, select: { id: true }, take: 1 },
};

const listQuerySchema = z.object({
  status: workerStatus.optional(),
  countryCode: z.string().length(3).toUpperCase().optional(),
});

workersRouter.get('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const orgId = orgScope(req);
    const q = listQuerySchema.parse({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      countryCode: typeof req.query.countryCode === 'string' ? req.query.countryCode : undefined,
    });
    const where: Prisma.WorkerWhereInput = {};
    if (orgId) where.orgId = orgId;
    if (q.status) where.status = q.status;
    if (q.countryCode) where.countryCode = q.countryCode;

    const workers = await prisma.worker.findMany({
      where,
      include: activeContractInclude,
      orderBy: { createdAt: 'desc' },
    });
    res.json(workers.map((w) => toWorkerDto(w, w.contracts[0]?.id ?? null)));
  } catch (err) {
    next(err);
  }
});

const createWorkerSchema = z.object({
  orgId: z.string().min(1).optional(),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  email: z.string().email().toLowerCase(),
  title: z.string().trim().min(1).max(200),
  countryCode: z.string().length(3).toUpperCase(),
  startDate: dateOnlyStr,
});

const BASE_DOCUMENTS: DocumentKind[] = ['PASSPORT', 'NATIONAL_ID', 'TAX_FORM', 'BANK_DETAILS'];

workersRouter.post('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const body = createWorkerSchema.parse(req.body);
    const auth = req.auth!;

    let orgId: string;
    if (auth.role === 'ADMIN') {
      if (!body.orgId) throw ApiError.badRequest('orgId is required for platform admins', 'org_required');
      orgId = body.orgId;
    } else {
      if (!auth.orgId) throw ApiError.forbidden('No organization');
      orgId = auth.orgId; // CLIENT_ADMIN is pinned to own org; body.orgId ignored
    }

    const org = await prisma.organization.findUnique({ where: { id: orgId } });
    if (!org) throw ApiError.badRequest('Unknown organization', 'unknown_org');
    const country = await prisma.country.findUnique({ where: { code: body.countryCode } });
    if (!country) throw ApiError.badRequest(`Unsupported country: ${body.countryCode}`, 'unsupported_country');

    const kinds: DocumentKind[] = [...BASE_DOCUMENTS];
    if (body.countryCode !== org.countryCode) kinds.push('VISA');

    const worker = await prisma.$transaction(async (tx) => {
      const worker = await tx.worker.create({
        data: {
          orgId,
          countryCode: body.countryCode,
          firstName: body.firstName,
          lastName: body.lastName,
          email: body.email,
          title: body.title,
          status: 'ONBOARDING',
          startDate: parseDateOnly(body.startDate),
        },
      });
      await tx.complianceDocument.createMany({
        data: kinds.map((kind) => ({ workerId: worker.id, kind, status: 'REQUIRED' as const })),
      });
      await audit(tx, {
        orgId,
        actorUserId: auth.sub,
        action: 'worker.create',
        entity: 'Worker',
        entityId: worker.id,
        meta: { email: worker.email, countryCode: worker.countryCode, requiredDocuments: kinds },
      });
      return worker;
    });
    res.status(201).json(toWorkerDto(worker, null));
  } catch (err) {
    next(err);
  }
});

workersRouter.get('/:id', async (req, res, next) => {
  try {
    const worker = await prisma.worker.findUnique({
      where: { id: String(req.params.id) },
      include: activeContractInclude,
    });
    if (!worker || !canAccessWorker(req, worker)) throw ApiError.notFound('Worker not found');
    res.json(toWorkerDto(worker, worker.contracts[0]?.id ?? null));
  } catch (err) {
    next(err);
  }
});

const patchWorkerSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100).optional(),
    lastName: z.string().trim().min(1).max(100).optional(),
    title: z.string().trim().min(1).max(200).optional(),
    status: workerStatus.optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'At least one field is required');

workersRouter.patch('/:id', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const body = patchWorkerSchema.parse(req.body);
    const existing = await prisma.worker.findUnique({ where: { id: String(req.params.id) } });
    if (!existing || !canAccessWorker(req, existing)) throw ApiError.notFound('Worker not found');

    // Same-status is a no-op; anything else must be an allowed transition.
    if (body.status && body.status !== existing.status && !canTransition(existing.status, body.status)) {
      throw ApiError.conflict(`Cannot change worker status from ${existing.status} to ${body.status}`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const w = await tx.worker.update({
        where: { id: existing.id },
        data: body,
        include: activeContractInclude,
      });
      await audit(tx, {
        orgId: existing.orgId,
        actorUserId: req.auth!.sub,
        action: body.status && body.status !== existing.status ? 'worker.status_change' : 'worker.update',
        entity: 'Worker',
        entityId: existing.id,
        meta: { changes: body, previousStatus: existing.status },
      });
      return w;
    });
    res.json(toWorkerDto(updated, updated.contracts[0]?.id ?? null));
  } catch (err) {
    next(err);
  }
});
