import { Router } from 'express';
import { z } from 'zod';
import type { Organization } from '@prisma/client';
import type { OrgDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { requireRole } from '../../middleware/auth.js';

export const orgsRouter = Router();

function toOrgDto(o: Organization, workerCount?: number): OrgDto {
  const dto: OrgDto = {
    id: o.id,
    name: o.name,
    legalName: o.legalName,
    countryCode: o.countryCode,
    status: o.status,
    createdAt: o.createdAt.toISOString(),
  };
  if (workerCount !== undefined) dto.workerCount = workerCount;
  return dto;
}

/** Prisma include that counts non-terminated workers. */
const withWorkerCount = {
  _count: { select: { workers: { where: { status: { not: 'TERMINATED' as const } } } } },
};

orgsRouter.get('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const auth = req.auth!;
    if (auth.role !== 'ADMIN' && !auth.orgId) throw ApiError.forbidden('No organization');
    const orgs = await prisma.organization.findMany({
      where: auth.role === 'ADMIN' ? {} : { id: auth.orgId! },
      include: withWorkerCount,
      orderBy: { createdAt: 'desc' },
    });
    res.json(orgs.map((o) => toOrgDto(o, o._count.workers)));
  } catch (err) {
    next(err);
  }
});

orgsRouter.get('/:id', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const auth = req.auth!;
    const id = String(req.params.id);
    if (auth.role !== 'ADMIN' && auth.orgId !== id) throw ApiError.notFound('Organization not found');
    const org = await prisma.organization.findUnique({ where: { id }, include: withWorkerCount });
    if (!org) throw ApiError.notFound('Organization not found');
    res.json(toOrgDto(org, org._count.workers));
  } catch (err) {
    next(err);
  }
});

const createOrgSchema = z.object({
  name: z.string().trim().min(1).max(200),
  legalName: z.string().trim().min(1).max(200).optional(),
  countryCode: z.string().length(3).toUpperCase(),
});

orgsRouter.post('/', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const body = createOrgSchema.parse(req.body);
    const country = await prisma.country.findUnique({ where: { code: body.countryCode } });
    if (!country) throw ApiError.badRequest(`Unsupported country: ${body.countryCode}`, 'unsupported_country');

    const org = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.create({
        data: { name: body.name, legalName: body.legalName ?? body.name, countryCode: body.countryCode },
      });
      await audit(tx, {
        orgId: org.id,
        actorUserId: req.auth!.sub,
        action: 'org.create',
        entity: 'Organization',
        entityId: org.id,
        meta: { name: org.name, countryCode: org.countryCode },
      });
      return org;
    });
    res.status(201).json(toOrgDto(org, 0));
  } catch (err) {
    next(err);
  }
});

const patchOrgSchema = z
  .object({
    name: z.string().trim().min(1).max(200).optional(),
    legalName: z.string().trim().min(1).max(200).optional(),
    status: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), 'At least one field is required');

orgsRouter.patch('/:id', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const body = patchOrgSchema.parse(req.body);
    const id = String(req.params.id);
    const existing = await prisma.organization.findUnique({ where: { id } });
    if (!existing) throw ApiError.notFound('Organization not found');

    const org = await prisma.$transaction(async (tx) => {
      const org = await tx.organization.update({ where: { id }, data: body, include: withWorkerCount });
      await audit(tx, {
        orgId: id,
        actorUserId: req.auth!.sub,
        action: 'org.update',
        entity: 'Organization',
        entityId: id,
        meta: { changes: body, previousStatus: existing.status },
      });
      return org;
    });
    res.json(toOrgDto(org, org._count.workers));
  } catch (err) {
    next(err);
  }
});
