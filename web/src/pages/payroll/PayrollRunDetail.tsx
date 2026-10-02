import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { PayrollRunDto, PayslipDto } from '@strata/shared';
import { api, ApiClientError } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Field,
  Modal,
  PageHeader,
  Spinner,
  StatCard,
  StatusPill,
  Table,
  Textarea,
  useApiData,
  type Column,
} from '../../components/ui';
import { Money } from '../../components/f2/Money';
import { PayslipLines } from '../../components/f2/PayslipLines';

type RunAction = 'submit' | 'approve' | 'reject' | 'process';

export default function PayrollRunDetail() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const isStaff = isAdmin || user?.role === 'CLIENT_ADMIN';

  const run = useApiData(id && isStaff ? () => api.get<PayrollRunDto>(`/payroll/runs/${id}`) : null, [id, isStaff]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<RunAction | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [rejectError, setRejectError] = useState<unknown>(null);

  if (!isStaff) return <EmptyState title="Payroll runs are managed by your employer." />;
  if (run.loading) return <Spinner label="Loading payroll run" />;
  if (run.error) return <ErrorNote error={run.error} />;
  const r = run.data;
  if (!r) return null;

  const payslips = r.payslips ?? [];
  const selected = payslips.find((p) => p.id === selectedId) ?? null;

  async function act(action: RunAction, body?: unknown): Promise<boolean> {
    setBusy(action);
    setActionError(null);
    try {
      const updated = await api.post<PayrollRunDto>(`/payroll/runs/${r!.id}/${action}`, body);
      // Transition responses omit payslips (they don't change) — keep the ones we have.
      run.setData({ ...updated, payslips: updated.payslips ?? r!.payslips });
      return true;
    } catch (err) {
      if (action === 'reject') setRejectError(err);
      else setActionError(err);
      if (err instanceof ApiClientError && err.status === 409) run.reload();
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function onReject(e: FormEvent) {
    e.preventDefault();
    setRejectError(null);
    if (await act('reject', { reason: reason.trim() })) {
      setRejectOpen(false);
      setReason('');
    }
  }

  const disabled = busy !== null;
  const actions = (
    <>
      {r.status === 'DRAFT' && (
        <Button busy={busy === 'submit'} disabled={disabled} onClick={() => void act('submit')}>
          Submit for approval
        </Button>
      )}
      {r.status === 'PENDING_APPROVAL' && (
        <>
          <Button variant="danger" disabled={disabled} onClick={() => setRejectOpen(true)}>
            Reject…
          </Button>
          <Button busy={busy === 'approve'} disabled={disabled} onClick={() => void act('approve')}>
            Approve
          </Button>
        </>
      )}
      {r.status === 'APPROVED' &&
        (isAdmin ? (
          <Button busy={busy === 'process'} disabled={disabled} onClick={() => void act('process')}>
            Process payroll
          </Button>
        ) : (
          <span className="text-sm text-slate-500">Approved — awaiting processing by Strata.</span>
        ))}
      {r.status === 'PROCESSED' && (
        <Link
          to="/invoices"
          className="inline-flex items-center rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
        >
          Generate invoice →
        </Link>
      )}
    </>
  );

  const columns: Column<PayslipDto>[] = [
    {
      key: 'worker',
      header: 'Worker',
      render: (p) => (
        <span className="font-medium text-slate-900">
          <span className="mr-1 inline-block w-3 text-slate-400">{p.id === selectedId ? '▾' : '▸'}</span>
          {p.workerName ?? p.workerId}
        </span>
      ),
    },
    { key: 'gross', header: 'Gross', className: 'text-right', render: (p) => <Money amount={p.gross} currency={p.currency} /> },
    {
      key: 'employer',
      header: 'Employer cost',
      className: 'text-right',
      render: (p) => <Money amount={p.employerCost} currency={p.currency} />,
    },
    {
      key: 'deductions',
      header: 'Deductions',
      className: 'text-right',
      render: (p) => <Money amount={p.deductions} currency={p.currency} />,
    },
    {
      key: 'reimb',
      header: 'Reimbursements',
      className: 'text-right',
      render: (p) => <Money amount={p.reimbursements} currency={p.currency} />,
    },
    { key: 'net', header: 'Net', className: 'text-right', render: (p) => <Money amount={p.net} currency={p.currency} strong /> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            Payroll {r.periodStart} → {r.periodEnd} <StatusPill status={r.status} />
          </span>
        }
        subtitle={
          <>
            <Link to="/payroll" className="text-sky-700 hover:underline">
              ← All runs
            </Link>{' '}
            · {r.countryCode} · {r.currency}
            {r.processedAt && ` · processed ${new Date(r.processedAt).toLocaleString()}`}
          </>
        }
        actions={actions}
      />

      <ErrorNote error={actionError} />
      {r.status === 'REJECTED' && r.rejectedReason && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          Rejected: {r.rejectedReason}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Total gross" value={<Money amount={r.totalGross} currency={r.currency} />} />
        <StatCard label="Employer cost" value={<Money amount={r.totalEmployerCost} currency={r.currency} />} />
        <StatCard label="Total net" value={<Money amount={r.totalNet} currency={r.currency} />} />
        <StatCard label="Payslips" value={r.payslipCount} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Table
            columns={columns}
            rows={payslips}
            rowKey={(p) => p.id}
            onRowClick={(p) => setSelectedId((cur) => (cur === p.id ? null : p.id))}
            empty="This run has no payslips."
          />
        </div>
        <Card title={selected ? `Payslip — ${selected.workerName ?? selected.workerId}` : 'Payslip lines'}>
          {selected ? (
            <div className="space-y-3">
              <PayslipLines lines={selected.lines} currency={selected.currency} />
              <div className="flex justify-between border-t border-slate-200 pt-2 text-sm">
                <span className="font-semibold text-slate-900">Net pay</span>
                <Money amount={selected.net} currency={selected.currency} strong />
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">Select a payslip to see its line items.</p>
          )}
        </Card>
      </div>

      <Modal
        open={rejectOpen}
        title="Reject payroll run"
        onClose={() => {
          setRejectOpen(false);
          setRejectError(null);
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRejectOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="reject-run-form"
              variant="danger"
              busy={busy === 'reject'}
              disabled={reason.trim().length === 0}
            >
              Reject run
            </Button>
          </>
        }
      >
        <form id="reject-run-form" className="space-y-4" onSubmit={onReject}>
          <p className="text-sm text-slate-600">
            Rejected runs are final. Any expense reimbursements in this run are released for a future run.
          </p>
          <Field label="Reason">
            <Textarea required rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <ErrorNote error={rejectError} />
        </form>
      </Modal>
    </div>
  );
}
