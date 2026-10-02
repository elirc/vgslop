import { Router } from 'express';
import { z } from 'zod';
import type { Invoice, InvoiceLine } from '@prisma/client';
import type { InvoiceDto, InvoiceLineDto } from '@strata/shared';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';
import { dateOnly, iso, money, parseDateOnly } from '../../lib/serialize.js';
import { requireRole, orgScope } from '../../middleware/auth.js';
import { generateInvoice } from './service.js';

export const invoicesRouter = Router();

type InvoiceRow = Invoice;
type InvoiceLineRow = InvoiceLine;

const LINE_ORDER: Record<InvoiceLineDto['kind'], number> = {
  PAYROLL: 0,
  EMPLOYER_COST: 1,
  EXPENSE: 2,
  PLATFORM_FEE: 3,
};

function toInvoiceDto(inv: InvoiceRow & { lines?: InvoiceLineRow[] }): InvoiceDto {
  const dto: InvoiceDto = {
    id: inv.id,
    orgId: inv.orgId,
    number: inv.number,
    payrollRunId: inv.payrollRunId,
    periodStart: dateOnly(inv.periodStart),
    periodEnd: dateOnly(inv.periodEnd),
    status: inv.status,
    subtotalUsd: money(inv.subtotalUsd),
    feesUsd: money(inv.feesUsd),
    totalUsd: money(inv.totalUsd),
    issuedAt: iso(inv.issuedAt),
    dueDate: inv.dueDate ? dateOnly(inv.dueDate) : null,
    paidAt: iso(inv.paidAt),
    createdAt: inv.createdAt.toISOString(),
  };
  if (inv.lines) {
    dto.lines = [...inv.lines]
      .sort((a, b) => LINE_ORDER[a.kind] - LINE_ORDER[b.kind])
      .map((l) => ({ id: l.id, kind: l.kind, description: l.description, amountUsd: money(l.amountUsd) }));
  }
  return dto;
}

const generateSchema = z.object({ payrollRunId: z.string().min(1) });
const statusFilter = z.enum(['DRAFT', 'ISSUED', 'PAID', 'OVERDUE']).optional();

invoicesRouter.post('/generate', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const body = generateSchema.parse(req.body);
    const invoice = await generateInvoice(body.payrollRunId, req.auth!.sub);
    res.status(201).json(toInvoiceDto(invoice));
  } catch (err) {
    next(err);
  }
});

invoicesRouter.get('/', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const status = statusFilter.parse(req.query.status);
    const rows = await prisma.invoice.findMany({
      where: { orgId: orgScope(req), status },
      orderBy: { createdAt: 'desc' },
    });
    res.json(rows.map((r) => toInvoiceDto(r)));
  } catch (err) {
    next(err);
  }
});

invoicesRouter.get('/:id', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const inv = await prisma.invoice.findFirst({
      where: { id: String(req.params.id), orgId: orgScope(req) },
      include: { lines: true },
    });
    if (!inv) throw ApiError.notFound('Invoice not found');
    res.json(toInvoiceDto(inv));
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/:id/issue', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.invoice.findFirst({ where: { id, orgId: orgScope(req) } });
    if (!existing) throw ApiError.notFound('Invoice not found');
    if (existing.status !== 'DRAFT') throw ApiError.conflict(`Cannot issue a ${existing.status} invoice`);

    const issuedAt = new Date();
    const dueDate = parseDateOnly(dateOnly(issuedAt));
    dueDate.setUTCDate(dueDate.getUTCDate() + 30);

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.invoice.updateMany({
        where: { id, status: 'DRAFT' },
        data: { status: 'ISSUED', issuedAt, dueDate },
      });
      if (result.count === 0) throw ApiError.conflict('Invoice is no longer a draft');
      await audit(tx, {
        orgId: existing.orgId,
        actorUserId: req.auth!.sub,
        action: 'invoice.issue',
        entity: 'Invoice',
        entityId: id,
        meta: { number: existing.number, dueDate: dateOnly(dueDate), totalUsd: money(existing.totalUsd) },
      });
      return tx.invoice.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    });

    res.json(toInvoiceDto(updated));
  } catch (err) {
    next(err);
  }
});

invoicesRouter.post('/:id/pay', requireRole('ADMIN', 'CLIENT_ADMIN'), async (req, res, next) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.invoice.findFirst({ where: { id, orgId: orgScope(req) } });
    if (!existing) throw ApiError.notFound('Invoice not found');
    // OVERDUE is an ISSUED invoice past its due date — still payable.
    if (existing.status !== 'ISSUED' && existing.status !== 'OVERDUE') {
      throw ApiError.conflict(`Cannot pay a ${existing.status} invoice`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.invoice.updateMany({
        where: { id, status: { in: ['ISSUED', 'OVERDUE'] } },
        data: { status: 'PAID', paidAt: new Date() },
      });
      if (result.count === 0) throw ApiError.conflict('Invoice is no longer payable');
      await audit(tx, {
        orgId: existing.orgId,
        actorUserId: req.auth!.sub,
        action: 'invoice.pay',
        entity: 'Invoice',
        entityId: id,
        meta: { number: existing.number, totalUsd: money(existing.totalUsd) },
      });
      return tx.invoice.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    });

    res.json(toInvoiceDto(updated));
  } catch (err) {
    next(err);
  }
});
