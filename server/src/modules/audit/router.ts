import { Router } from 'express';
import { z } from 'zod';
import type { AuditEventDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { requireRole, orgScope } from '../../middleware/auth.js';

export const auditRouter = Router();

const AUDIT_LIMIT = 100;

const entityFilter = z.string().trim().min(1).max(100).optional();

auditRouter.get('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const orgId = orgScope(req); // CLIENT_ADMIN pinned to own org; ADMIN all or ?orgId=
    const entity = entityFilter.parse(req.query.entity);
    const rows = await prisma.auditEvent.findMany({
      where: { orgId, entity },
      include: { actor: { select: { name: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: AUDIT_LIMIT,
    });
    const dtos: AuditEventDto[] = rows.map((e) => ({
      id: e.id,
      orgId: e.orgId,
      actorUserId: e.actorUserId,
      actorName: e.actor?.name ?? null,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId,
      meta:
        e.meta && typeof e.meta === 'object' && !Array.isArray(e.meta) ? (e.meta as Record<string, unknown>) : {},
      createdAt: e.createdAt.toISOString(),
    }));
    res.json(dtos);
  } catch (err) {
    next(err);
  }
});
