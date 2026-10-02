import type { PayslipLine } from '@strata/shared';
import { Badge, type BadgeTone } from '../ui';
import { Money } from './Money';

const KIND_TONE: Record<PayslipLine['kind'], BadgeTone> = {
  EARNING: 'green',
  DEDUCTION: 'red',
  EMPLOYER_COST: 'violet',
  REIMBURSEMENT: 'blue',
};

/** Itemised payslip lines, grouped visually by kind. */
export function PayslipLines({ lines, currency }: { lines: PayslipLine[]; currency: string }) {
  if (lines.length === 0) return <p className="text-sm text-slate-500">No line items.</p>;
  return (
    <table className="w-full text-sm">
      <tbody className="divide-y divide-slate-100">
        {lines.map((l, i) => (
          <tr key={`${l.kind}-${i}`}>
            <td className="py-1.5 pr-3">
              <Badge tone={KIND_TONE[l.kind] ?? 'slate'}>{l.kind.replace(/_/g, ' ')}</Badge>
            </td>
            <td className="py-1.5 pr-3 text-slate-700">{l.label}</td>
            <td className="py-1.5 text-right">
              <Money amount={l.kind === 'DEDUCTION' ? `-${l.amount}` : l.amount} currency={currency} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
