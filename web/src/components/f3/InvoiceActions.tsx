import type { InvoiceDto, Role } from '@strata/shared';
import { api } from '../../api/client';
import { Button } from '../ui';
import type { RowAction } from './useRowAction';

/** Pay is allowed on ISSUED and OVERDUE (an overdue invoice is still an unpaid issued one). */
export function isPayable(inv: InvoiceDto): boolean {
  return inv.status === 'ISSUED' || inv.status === 'OVERDUE';
}

export interface InvoiceActionsProps {
  invoice: InvoiceDto;
  role: Role;
  action: RowAction;
  onUpdated: (inv: InvoiceDto) => void;
  size?: 'sm' | 'md';
}

/** Role-gated Issue (ADMIN, DRAFT) and Pay (ADMIN/CLIENT_ADMIN, ISSUED|OVERDUE) buttons. */
export function InvoiceActions({ invoice, role, action, onUpdated, size = 'sm' }: InvoiceActionsProps) {
  const canIssue = role === 'ADMIN' && invoice.status === 'DRAFT';
  const canPay = (role === 'ADMIN' || role === 'CLIENT_ADMIN') && isPayable(invoice);
  if (!canIssue && !canPay) return null;

  async function issue() {
    const updated = await action.run(`${invoice.id}:issue`, () => api.post<InvoiceDto>(`/invoices/${invoice.id}/issue`));
    if (updated) onUpdated(updated);
  }

  async function pay() {
    if (!window.confirm(`Mark ${invoice.number} (${invoice.totalUsd} USD) as paid?`)) return;
    const updated = await action.run(`${invoice.id}:pay`, () => api.post<InvoiceDto>(`/invoices/${invoice.id}/pay`));
    if (updated) onUpdated(updated);
  }

  return (
    <div className="flex justify-end gap-2" onClick={(e) => e.stopPropagation()}>
      {canIssue && (
        <Button
          size={size}
          busy={action.busyKey === `${invoice.id}:issue`}
          disabled={action.busyKey !== null}
          onClick={issue}
        >
          Issue
        </Button>
      )}
      {canPay && (
        <Button size={size} busy={action.busyKey === `${invoice.id}:pay`} disabled={action.busyKey !== null} onClick={pay}>
          Pay
        </Button>
      )}
    </div>
  );
}
