import { Router, type Request } from 'express';
import { z } from 'zod';
import type { ComplianceDocument, Worker } from '@prisma/client';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { parseDateOnly } from '../../lib/serialize.js';
import { requireRole } from '../../middleware/auth.js';
import { canAccessWorker, loadAccessibleWorker, toDocumentDto } from '../workers/service.js';

// Mounted at /api (with requireAuth). Do NOT add router-level .use() middleware —
// this router shares the /api prefix with other modules.
export const documentsRouter = Router();

const documentKind = z.enum(['PASSPORT', 'NATIONAL_ID', 'TAX_FORM', 'BANK_DETAILS', 'VISA']);
const dateOnlyStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
  .refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), 'invalid date');

/** Load a document whose worker the caller may access, else 404. */
async function loadAccessibleDocument(
  req: Request,
  id: string,
): Promise<ComplianceDocument & { worker: Worker }> {
  const doc = await prisma.complianceDocument.findUnique({ where: { id }, include: { worker: true } });
  if (!doc || !canAccessWorker(req, doc.worker)) throw ApiError.notFound('Document not found');
  return doc;
}

documentsRouter.get('/workers/:workerId/documents', async (req, res, next) => {
  try {
    const worker = await loadAccessibleWorker(req, String(req.params.workerId));
    const docs = await prisma.complianceDocument.findMany({
      where: { workerId: worker.id },
      orderBy: [{ kind: 'asc' }, { id: 'asc' }],
    });
    res.json(docs.map(toDocumentDto));
  } catch (err) {
    next(err);
  }
});

const addDocumentSchema = z.object({
  kind: documentKind,
  expiresOn: dateOnlyStr.optional(),
});

documentsRouter.post(
  '/workers/:workerId/documents',
  requireRole('ADMIN', 'CLIENT_ADMIN'),
  async (req, res, next) => {
    try {
      const body = addDocumentSchema.parse(req.body);
      const worker = await loadAccessibleWorker(req, String(req.params.workerId));
      const doc = await prisma.$transaction(async (tx) => {
        const doc = await tx.complianceDocument.create({
          data: {
            workerId: worker.id,
            kind: body.kind,
            status: 'REQUIRED',
            expiresOn: body.expiresOn ? parseDateOnly(body.expiresOn) : null,
          },
        });
        await audit(tx, {
          orgId: worker.orgId,
          actorUserId: req.auth!.sub,
          action: 'document.require',
          entity: 'ComplianceDocument',
          entityId: doc.id,
          meta: { workerId: worker.id, kind: doc.kind },
        });
        return doc;
      });
      res.status(201).json(toDocumentDto(doc));
    } catch (err) {
      next(err);
    }
  },
);

const submitSchema = z.object({
  fileName: z.string().trim().min(1).max(255),
  expiresOn: dateOnlyStr.optional(),
});

documentsRouter.post('/documents/:id/submit', async (req, res, next) => {
  try {
    const body = submitSchema.parse(req.body);
    const doc = await loadAccessibleDocument(req, String(req.params.id));
    if (doc.status !== 'REQUIRED' && doc.status !== 'REJECTED') {
      throw ApiError.conflict(`Cannot submit a document in status ${doc.status}`);
    }
    const updated = await prisma.$transaction(async (tx) => {
      const d = await tx.complianceDocument.update({
        where: { id: doc.id },
        data: {
          status: 'SUBMITTED',
          fileName: body.fileName,
          expiresOn: body.expiresOn ? parseDateOnly(body.expiresOn) : doc.expiresOn,
          submittedAt: new Date(),
          verifiedAt: null,
          rejectedReason: null,
        },
      });
      await audit(tx, {
        orgId: doc.worker.orgId,
        actorUserId: req.auth!.sub,
        action: 'document.submit',
        entity: 'ComplianceDocument',
        entityId: doc.id,
        meta: { workerId: doc.workerId, kind: doc.kind, fileName: body.fileName, previousStatus: doc.status },
      });
      return d;
    });
    res.json(toDocumentDto(updated));
  } catch (err) {
    next(err);
  }
});

documentsRouter.post('/documents/:id/verify', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const doc = await loadAccessibleDocument(req, String(req.params.id));
    if (doc.status !== 'SUBMITTED') {
      throw ApiError.conflict(`Cannot verify a document in status ${doc.status}`);
    }
    const updated = await prisma.$transaction(async (tx) => {
      const d = await tx.complianceDocument.update({
        where: { id: doc.id },
        data: { status: 'VERIFIED', verifiedAt: new Date(), rejectedReason: null },
      });
      await audit(tx, {
        orgId: doc.worker.orgId,
        actorUserId: req.auth!.sub,
        action: 'document.verify',
        entity: 'ComplianceDocument',
        entityId: doc.id,
        meta: { workerId: doc.workerId, kind: doc.kind },
      });
      return d;
    });
    res.json(toDocumentDto(updated));
  } catch (err) {
    next(err);
  }
});

const rejectSchema = z.object({
  reason: z.string().trim().min(1).max(1000),
});

documentsRouter.post('/documents/:id/reject', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const body = rejectSchema.parse(req.body);
    const doc = await loadAccessibleDocument(req, String(req.params.id));
    if (doc.status !== 'SUBMITTED') {
      throw ApiError.conflict(`Cannot reject a document in status ${doc.status}`);
    }
    const updated = await prisma.$transaction(async (tx) => {
      const d = await tx.complianceDocument.update({
        where: { id: doc.id },
        data: { status: 'REJECTED', rejectedReason: body.reason, verifiedAt: null },
      });
      await audit(tx, {
        orgId: doc.worker.orgId,
        actorUserId: req.auth!.sub,
        action: 'document.reject',
        entity: 'ComplianceDocument',
        entityId: doc.id,
        meta: { workerId: doc.workerId, kind: doc.kind, reason: body.reason },
      });
      return d;
    });
    res.json(toDocumentDto(updated));
  } catch (err) {
    next(err);
  }
});
