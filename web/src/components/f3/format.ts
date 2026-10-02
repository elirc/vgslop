/** Money strings are rendered as-is, suffixed with their currency code. */
export function fmtMoney(amount: string, currency: string): string {
  return `${amount} ${currency}`;
}

/** ISO timestamp → local date+time; null → em dash. */
export function fmtDateTime(isoTs: string | null | undefined): string {
  if (!isoTs) return '—';
  const d = new Date(isoTs);
  return Number.isNaN(d.getTime()) ? isoTs : d.toLocaleString();
}

/** Date-only string or ISO timestamp → YYYY-MM-DD; null → em dash. */
export function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  return value.slice(0, 10);
}

/** "VACATION" → "Vacation". */
export function titleCase(s: string): string {
  return s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
}
