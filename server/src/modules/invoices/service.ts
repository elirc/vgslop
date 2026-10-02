import { Prisma } from '@prisma/client';
import { prisma } from '../../db.js';
import { ApiError } from '../../lib/errors.js';
import { audit } from '../../lib/audit.js';

type Tx = Prisma.TransactionClient;

export type InvoiceWithLines = Prisma.InvoiceGetPayload<{ include: { lines: true } }>;

const ZERO = new Prisma.Decimal(0);

/** Round to cents, half-up (commercial rounding). */
function cents(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

/**
 * Next invoice number: `INV-<year>-<seq>` where seq = (count of all invoices) + 1,
 * zero-padded to 4 digits. If that number is somehow taken (e.g. after a delete),
 * keep incrementing until a free one is found.
 */
async function nextInvoiceNumber(tx: Tx, year: number): Promise<string> {
  let seq = (await tx.invoice.count()) + 1;
  for (;;) {
    const number = `INV-${year}-${String(seq).padStart(4, '0')}`;
    const taken = await tx.invoice.findUnique({ where: { number }, select: { id: true } });
    if (!taken) return number;
    seq++;
  }
}

export interface InvoiceLineDraft {
  kind: 'PAYROLL' | 'EMPLOYER_COST' | 'EXPENSE' | 'PLATFORM_FEE';
  description: string;
  amountUsd: Prisma.Decimal;
}

/** Pure line-building math, exported for reuse/testing. All outputs in USD, 2dp. */
export function buildInvoiceLines(input: {
  totalGross: Prisma.Decimal;
  totalEmployerCost: Prisma.Decimal;
  totalReimbursements: Prisma.Decimal;
  workerCount: number;
  fxToUsd: Prisma.Decimal;
  platformFeeMonthly: Prisma.Decimal;
}) {
  const fx = new Prisma.Decimal(input.fxToUsd);
  const n = input.workerCount;
  const lines: InvoiceLineDraft[] = [
    { kind: 'PAYROLL', description: `Salaries (${n} workers)`, amountUsd: cents(new Prisma.Decimal(input.totalGross).mul(fx)) },
    {
      kind: 'EMPLOYER_COST',
      description: 'Statutory employer costs',
      amountUsd: cents(new Prisma.Decimal(input.totalEmployerCost).mul(fx)),
    },
  ];
  const expenseUsd = cents(new Prisma.Decimal(input.totalReimbursements).mul(fx));
  if (!expenseUsd.isZero()) {
    lines.push({ kind: 'EXPENSE', description: 'Reimbursed expenses', amountUsd: expenseUsd });
  }
  const fee = new Prisma.Decimal(input.platformFeeMonthly);
  const feeUsd = cents(fee.mul(n));
  lines.push({
    kind: 'PLATFORM_FEE',
    description: `Platform fee (${n} workers × $${fee.toFixed(2)})`,
    amountUsd: feeUsd,
  });

  const subtotalUsd = lines.filter((l) => l.kind !== 'PLATFORM_FEE').reduce((acc, l) => acc.add(l.amountUsd), ZERO);
  const feesUsd = feeUsd;
  const totalUsd = subtotalUsd.add(feesUsd);
  return { lines, subtotalUsd, feesUsd, totalUsd };
}

/** Generate a DRAFT invoice from a PROCESSED payroll run (one invoice per run). */
export async function generateInvoice(payrollRunId: string, actorUserId: string): Promise<InvoiceWithLines> {
  return prisma.$transaction(async (tx) => {
    const run = await tx.payrollRun.findUnique({
      where: { id: payrollRunId },
      include: { country: true, payslips: { select: { reimbursements: true } } },
    });
    if (!run) throw ApiError.notFound('Payroll run not found');
    if (run.status !== 'PROCESSED') {
      throw ApiError.conflict(`Payroll run must be PROCESSED to invoice (is ${run.status})`);
    }
    const existing = await tx.invoice.findFirst({ where: { payrollRunId: run.id }, select: { id: true } });
    if (existing) throw ApiError.conflict('Payroll run has already been invoiced', 'already_invoiced');

    const totalReimbursements = run.payslips.reduce((acc, p) => acc.add(p.reimbursements), ZERO);
    const { lines, subtotalUsd, feesUsd, totalUsd } = buildInvoiceLines({
      totalGross: run.totalGross,
      totalEmployerCost: run.totalEmployerCost,
      totalReimbursements,
      workerCount: run.payslips.length,
      fxToUsd: run.country.fxToUsd,
      platformFeeMonthly: run.country.platformFeeMonthly,
    });

    const number = await nextInvoiceNumber(tx, new Date().getUTCFullYear());
    const invoice = await tx.invoice.create({
      data: {
        orgId: run.orgId,
        number,
        payrollRunId: run.id,
        periodStart: run.periodStart,
        periodEnd: run.periodEnd,
        status: 'DRAFT',
        subtotalUsd,
        feesUsd,
        totalUsd,
        lines: { create: lines.map((l) => ({ kind: l.kind, description: l.description, amountUsd: l.amountUsd })) },
      },
      include: { lines: true },
    });

    await audit(tx, {
      orgId: run.orgId,
      actorUserId,
      action: 'invoice.generate',
      entity: 'Invoice',
      entityId: invoice.id,
      meta: { number, payrollRunId: run.id, totalUsd: totalUsd.toFixed(2) },
    });

    return invoice;
  });
}
