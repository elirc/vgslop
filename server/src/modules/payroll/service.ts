import { Prisma } from '@prisma/client';
import type { PayslipLine } from '@strata/shared';
import { money } from '../../lib/serialize.js';

const D = Prisma.Decimal;

/** Flat v1 income-tax rate, in percent. */
export const INCOME_TAX_PCT = new D(20);

export function round2(d: Prisma.Decimal): Prisma.Decimal {
  return d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
}

export interface ReimbursableClaim {
  id: string;
  description: string;
  amount: Prisma.Decimal | string | number;
}

export interface PayslipCalc {
  gross: Prisma.Decimal;
  employerCost: Prisma.Decimal;
  deductions: Prisma.Decimal;
  reimbursements: Prisma.Decimal;
  net: Prisma.Decimal;
  lines: PayslipLine[];
}

/**
 * Pure monthly payslip calculation. Every component is rounded to 2dp, and the
 * derived components (burden, tax, net) are computed from the ROUNDED gross so
 * the lines on the payslip always add up exactly.
 */
export function computePayslip(args: {
  annualSalary: Prisma.Decimal | string | number;
  employerBurdenPct: Prisma.Decimal | string | number;
  claims?: ReimbursableClaim[];
}): PayslipCalc {
  const pct = new D(args.employerBurdenPct);
  const gross = round2(new D(args.annualSalary).div(12));
  const employerCost = round2(gross.mul(pct).div(100));
  const deductions = round2(gross.mul(INCOME_TAX_PCT).div(100));

  const claims = args.claims ?? [];
  let reimbursements = new D(0);
  const reimbursementLines: PayslipLine[] = [];
  for (const c of claims) {
    const amt = round2(new D(c.amount));
    reimbursements = reimbursements.plus(amt);
    reimbursementLines.push({ kind: 'REIMBURSEMENT', label: `Expense: ${c.description}`, amount: money(amt) });
  }
  reimbursements = round2(reimbursements);

  const net = round2(gross.minus(deductions).plus(reimbursements));

  const lines: PayslipLine[] = [
    { kind: 'EARNING', label: 'Base salary', amount: money(gross) },
    { kind: 'EMPLOYER_COST', label: `Employer burden (${pct.toString()}%)`, amount: money(employerCost) },
    { kind: 'DEDUCTION', label: `Income tax (${INCOME_TAX_PCT.toString()}%)`, amount: money(deductions) },
    ...reimbursementLines,
  ];

  return { gross, employerCost, deductions, reimbursements, net, lines };
}

/** Sum run totals over computed payslips. */
export function sumRunTotals(payslips: Pick<PayslipCalc, 'gross' | 'employerCost' | 'net'>[]) {
  let totalGross = new D(0);
  let totalEmployerCost = new D(0);
  let totalNet = new D(0);
  for (const p of payslips) {
    totalGross = totalGross.plus(p.gross);
    totalEmployerCost = totalEmployerCost.plus(p.employerCost);
    totalNet = totalNet.plus(p.net);
  }
  return { totalGross: round2(totalGross), totalEmployerCost: round2(totalEmployerCost), totalNet: round2(totalNet) };
}

/** Exclusive upper bound for "createdAt date within [periodStart, periodEnd]" (UTC). */
export function dayAfter(d: Date): Date {
  return new Date(d.getTime() + 24 * 60 * 60 * 1000);
}
