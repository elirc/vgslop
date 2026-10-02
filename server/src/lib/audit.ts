import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';

type Db = Prisma.TransactionClient | typeof prisma;

/** Append an audit event. Pass the transaction client when inside $transaction. */
export async function audit(
  db: Db,
  args: {
    orgId?: string | null;
    actorUserId?: string | null;
    action: string;
    entity: string;
    entityId: string;
    meta?: Record<string, unknown>;
  },
) {
  await db.auditEvent.create({
    data: {
      orgId: args.orgId ?? null,
      actorUserId: args.actorUserId ?? null,
      action: args.action,
      entity: args.entity,
      entityId: args.entityId,
      meta: (args.meta ?? {}) as Prisma.InputJsonValue,
    },
  });
}
