import { useState } from 'react';
import type { PayslipDto } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import { EmptyState, ErrorNote, PageHeader, Spinner, useApiData } from '../../components/ui';
import { Money } from '../../components/f2/Money';
import { PayslipLines } from '../../components/f2/PayslipLines';

function PayslipCard({ p, open, onToggle }: { p: PayslipDto; open: boolean; onToggle: () => void }) {
  return (
    <li className="rounded-lg border border-slate-200 bg-white shadow-sm">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center justify-between gap-4 px-5 py-4 text-left hover:bg-slate-50"
      >
        <div>
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Pay period</div>
          <div className="text-sm font-medium text-slate-900">
            {p.periodStart && p.periodEnd ? `${p.periodStart} → ${p.periodEnd}` : 'Unknown period'}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Gross <Money amount={p.gross} currency={p.currency} /> · Deductions{' '}
            <Money amount={p.deductions} currency={p.currency} />
            {p.reimbursements !== '0.00' && (
              <>
                {' '}
                · Reimbursed <Money amount={p.reimbursements} currency={p.currency} />
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="text-right">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Net pay</div>
            <div className="text-2xl">
              <Money amount={p.net} currency={p.currency} strong />
            </div>
          </div>
          <span className="text-slate-400">{open ? '▾' : '▸'}</span>
        </div>
      </button>
      {open && (
        <div className="border-t border-slate-200 px-5 py-4">
          <PayslipLines lines={p.lines} currency={p.currency} />
        </div>
      )}
    </li>
  );
}

export default function MyPayslips() {
  const { user } = useAuth();
  const isWorker = user?.role === 'WORKER';
  const payslips = useApiData(isWorker ? () => api.get<PayslipDto[]>('/payslips/mine') : null, [isWorker]);
  const [openId, setOpenId] = useState<string | null>(null);

  if (!isWorker) return <EmptyState title="Payslips are available to workers only." />;

  return (
    <div className="space-y-4">
      <PageHeader title="My payslips" subtitle="Your pay history, newest first. Click a payslip for the line items." />
      {payslips.loading ? (
        <Spinner label="Loading payslips" />
      ) : payslips.error ? (
        <ErrorNote error={payslips.error} />
      ) : (payslips.data ?? []).length === 0 ? (
        <EmptyState title="No payslips yet" description="Payslips appear here once your employer runs payroll." />
      ) : (
        <ul className="space-y-3">
          {(payslips.data ?? []).map((p) => (
            <PayslipCard
              key={p.id}
              p={p}
              open={openId === p.id}
              onToggle={() => setOpenId((cur) => (cur === p.id ? null : p.id))}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
