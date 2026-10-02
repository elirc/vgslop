/**
 * Money is a decimal string from the API ("1234.56"). We render it as-is — never
 * parse to a float — with the currency code alongside.
 */
export function Money({ amount, currency, strong = false }: { amount: string; currency: string; strong?: boolean }) {
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className={strong ? 'font-semibold text-slate-900' : undefined}>{amount}</span>{' '}
      <span className="text-xs text-slate-500">{currency}</span>
    </span>
  );
}
