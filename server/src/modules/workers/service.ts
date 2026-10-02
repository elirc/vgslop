import type { Request } from 'express';
import type { ComplianceDocument, Worker } from '@prisma/client';
import type { ComplianceDocumentDto, WorkerDto, WorkerStatus } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { dateOnly, iso } from '../../lib/serialize.js';

export function toWorkerDto(w: Worker, activeContractId: string | null = null): WorkerDto {
  return {
    id: w.id,
    orgId: w.orgId,
    countryCode: w.countryCode,
    firstName: w.firstName,
    lastName: w.lastName,
    email: w.email,
    title: w.title,
    status: w.status,
    startDate: dateOnly(w.startDate),
    createdAt: w.createdAt.toISOString(),
    activeContractId,
  };
}

export function toDocumentDto(d: ComplianceDocument): ComplianceDocumentDto {
  return {
    id: d.id,
    workerId: d.workerId,
    kind: d.kind,
    status: d.status,
    fileName: d.fileName,
    expiresOn: d.expiresOn ? dateOnly(d.expiresOn) : null,
    submittedAt: iso(d.submittedAt),
    verifiedAt: iso(d.verifiedAt),
    rejectedReason: d.rejectedReason,
  };
}

/**
 * Can the caller see this worker? ADMIN: any. CLIENT_ADMIN: same org.
 * WORKER: only their own record.
 */
export function canAccessWorker(req: Request, worker: Pick<Worker, 'id' | 'orgId'>): boolean {
  const auth = req.auth!;
  if (auth.role === 'ADMIN') return true;
  if (auth.role === 'CLIENT_ADMIN') return !!auth.orgId && auth.orgId === worker.orgId;
  return !!auth.workerId && auth.workerId === worker.id;
}

/** Load a worker the caller may access, else 404 (never leak existence). */
export async function loadAccessibleWorker(req: Request, id: string): Promise<Worker> {
  const worker = await prisma.worker.findUnique({ where: { id } });
  if (!worker || !canAccessWorker(req, worker)) throw ApiError.notFound('Worker not found');
  return worker;
}

/** Allowed worker status transitions (from -> to). */
const TRANSITIONS: Record<WorkerStatus, WorkerStatus[]> = {
  ONBOARDING: ['ACTIVE'],
  ACTIVE: ['OFFBOARDING'],
  OFFBOARDING: ['TERMINATED'],
  TERMINATED: [],
};

export function canTransition(from: WorkerStatus, to: WorkerStatus): boolean {
  return TRANSITIONS[from].includes(to);
}
