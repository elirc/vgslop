import { Prisma } from '@prisma/client';

/** Decimal -> "1234.56" */
export function money(d: Prisma.Decimal | number | string): string {
  return new Prisma.Decimal(d).toFixed(2);
}

/** Date -> "YYYY-MM-DD" (for @db.Date columns, read as UTC) */
export function dateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" -> Date at UTC midnight (for writing @db.Date columns) */
export function parseDateOnly(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

export function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}
