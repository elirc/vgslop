import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { InvoiceDto, InvoiceStatus, OrgDto, PayrollRunDto } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Button,
  ErrorNote,
  Field,
  Modal,
  PageHeader,
  Select,
  Spinner,
  StatusPill,
  Table,
  useApiData,
  type Column,
} from '../../components/ui';
import { useRowAction } from '../../components/f3/useRowAction';
import { InvoiceActions } from '../../components/f3/InvoiceActions';
import { fmtDate, fmtMoney, titleCase } from '../../components/f3/format';

const STATUSES: InvoiceStatus[] = ['DRAFT', 'ISSUED', 'PAID', 'OVERDUE'];

// ---------------------------------------------------------------- generate modal

interface GenerateModalProps {
  open: boolean;
  /** Payroll run ids that already have an invoice (one invoice per run). */
  invoicedRunIds: Set<string>;
  orgName: (id: string) => string;
  onClose: () => void;
  onCreated: (inv: InvoiceDto) => void;
}

function GenerateInvoiceModal({ open, invoicedRunIds, orgName, onClose, onCreated }: GenerateModalProps) {
  const runs = useApiData(open ? () => api.get<PayrollRunDto[]>('/payroll/runs') : null, [open]);
  const [runId, setRunId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const processed = (runs.data ?? []).filter((r) => r.status === 'PROCESSED' && !invoicedRunIds.has(r.id));

  function close() {
    setRunId('');
    setError(null);
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.post<InvoiceDto>('/invoices/generate', { payrollRunId: runId });
      setRunId('');
      onCreated(created);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Generate invoice from payroll run"
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="invoice-generate-form" busy={busy} disabled={!runId}>
            Generate draft
          </Button>
        </>
      }
    >
      <form id="invoice-generate-form" onSubmit={onSubmit} className="space-y-4">
        <ErrorNote error={error} />
        <ErrorNote error={runs.error} />
        {runs.loading ? (
          <Spinner label="Loading payroll runs…" />
        ) : processed.length === 0 ? (
          <p className="text-sm text-slate-500">
            No processed payroll runs are waiting to be invoiced. Process a payroll run first.
          </p>
        ) : (
          <Field label="Processed payroll run" hint="The invoice is created as a DRAFT; issue it to set a due date.">
            <Select required value={runId} onChange={(e) => setRunId(e.target.value)}>
              <option value="">Select a run…</option>
              {processed.map((r) => (
                <option key={r.id} value={r.id}>
                  {orgName(r.orgId)} · {r.countryCode} · {r.periodStart} → {r.periodEnd} ({r.payslipCount} payslips)
                </option>
              ))}
            </Select>
          </Field>
        )}
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- page

export default function Invoices() {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [generating, setGenerating] = useState(false);
  const action = useRowAction();

  const role = user?.role;
  const canView = role === 'ADMIN' || role === 'CLIENT_ADMIN';
  const isAdmin = role === 'ADMIN';

  const invoices = useApiData(
    canView ? () => api.get<InvoiceDto[]>(`/invoices${status ? `?status=${status}` : ''}`) : null,
    [status, canView],
  );
  const orgs = useApiData(isAdmin ? () => api.get<OrgDto[]>('/orgs') : null, [isAdmin]);
  // Unfiltered list so the generate modal can hide runs already invoiced.
  const allInvoices = useApiData(isAdmin && generating ? () => api.get<InvoiceDto[]>('/invoices') : null, [
    isAdmin,
    generating,
  ]);

  if (!user || !role) return null;
  if (!canView) return <ErrorNote error="Invoices are only available to organization admins." />;

  const orgName = (id: string) => orgs.data?.find((o) => o.id === id)?.name ?? id;

  function replace(updated: InvoiceDto) {
    const rows = (invoices.data ?? []).map((x) => (x.id === updated.id ? updated : x));
    invoices.setData(status ? rows.filter((x) => x.status === status) : rows);
  }

  const columns: Column<InvoiceDto>[] = [
    { key: 'number', header: 'Number', render: (i) => <span className="font-medium text-slate-900">{i.number}</span> },
    ...(isAdmin ? [{ key: 'org', header: 'Organization', render: (i: InvoiceDto) => orgName(i.orgId) }] : []),
    { key: 'period', header: 'Period', render: (i) => `${i.periodStart} → ${i.periodEnd}` },
    { key: 'status', header: 'Status', render: (i) => <StatusPill status={i.status} /> },
    {
      key: 'total',
      header: 'Total',
      className: 'text-right whitespace-nowrap',
      render: (i) => fmtMoney(i.totalUsd, 'USD'),
    },
    { key: 'due', header: 'Due date', render: (i) => fmtDate(i.dueDate) },
    {
      key: 'actions',
      header: '',
      className: 'text-right',
      render: (i) => <InvoiceActions invoice={i} role={role} action={action} onUpdated={replace} />,
    },
  ];

  return (
    <div>
      <PageHeader
        title="Invoices"
        subtitle="Strata bills each processed payroll run in USD: salaries, employer costs, reimbursed expenses and platform fees."
        actions={isAdmin ? <Button onClick={() => setGenerating(true)}>Generate from payroll run</Button> : undefined}
      />

      <div className="mb-4 w-48">
        <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
        </Select>
      </div>

      <div className="mb-3">
        <ErrorNote error={action.error} />
      </div>
      {invoices.loading ? (
        <Spinner />
      ) : invoices.error ? (
        <ErrorNote error={invoices.error} />
      ) : (
        <Table
          columns={columns}
          rows={invoices.data ?? []}
          rowKey={(i) => i.id}
          onRowClick={(i) => navigate(`/invoices/${i.id}`)}
          empty={status ? `No ${status.toLowerCase()} invoices.` : 'No invoices yet.'}
        />
      )}

      {isAdmin && (
        <GenerateInvoiceModal
          open={generating}
          invoicedRunIds={
            new Set((allInvoices.data ?? []).map((i) => i.payrollRunId).filter((id): id is string => id !== null))
          }
          orgName={orgName}
          onClose={() => setGenerating(false)}
          onCreated={(inv) => {
            setGenerating(false);
            navigate(`/invoices/${inv.id}`);
          }}
        />
      )}
    </div>
  );
}
