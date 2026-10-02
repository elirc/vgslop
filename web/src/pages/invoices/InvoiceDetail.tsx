import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { InvoiceDto, InvoiceLineDto, OrgDto } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Badge,
  Card,
  ErrorNote,
  PageHeader,
  Spinner,
  StatusPill,
  Table,
  useApiData,
  type BadgeTone,
  type Column,
} from '../../components/ui';
import { useRowAction } from '../../components/f3/useRowAction';
import { InvoiceActions } from '../../components/f3/InvoiceActions';
import { fmtDate, fmtDateTime, fmtMoney } from '../../components/f3/format';

const KIND_LABEL: Record<InvoiceLineDto['kind'], string> = {
  PAYROLL: 'Payroll',
  EMPLOYER_COST: 'Employer cost',
  EXPENSE: 'Expense',
  PLATFORM_FEE: 'Platform fee',
};

const KIND_TONE: Record<InvoiceLineDto['kind'], BadgeTone> = {
  PAYROLL: 'blue',
  EMPLOYER_COST: 'violet',
  EXPENSE: 'amber',
  PLATFORM_FEE: 'slate',
};

function Meta({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

export default function InvoiceDetail() {
  const { id = '' } = useParams();
  const user = useAuth((s) => s.user);
  const role = user?.role;
  const canView = role === 'ADMIN' || role === 'CLIENT_ADMIN';
  const action = useRowAction();

  const invoice = useApiData(
    canView && id ? () => api.get<InvoiceDto>(`/invoices/${encodeURIComponent(id)}`) : null,
    [id, canView],
  );
  const orgId = invoice.data?.orgId ?? null;
  const org = useApiData(orgId ? () => api.get<OrgDto>(`/orgs/${encodeURIComponent(orgId)}`) : null, [orgId]);

  if (!user || !role) return null;
  if (!canView) return <ErrorNote error="Invoices are only available to organization admins." />;
  if (invoice.loading) return <Spinner />;
  if (invoice.error) {
    return (
      <div className="space-y-3">
        <ErrorNote error={invoice.error} />
        <Link to="/invoices" className="text-sm text-slate-600 hover:underline">
          ← Back to invoices
        </Link>
      </div>
    );
  }
  const inv = invoice.data;
  if (!inv) return null;

  const lines = inv.lines ?? [];
  const columns: Column<InvoiceLineDto>[] = [
    {
      key: 'kind',
      header: 'Kind',
      render: (l) => <Badge tone={KIND_TONE[l.kind]}>{KIND_LABEL[l.kind]}</Badge>,
    },
    { key: 'description', header: 'Description', render: (l) => l.description },
    {
      key: 'amount',
      header: 'Amount',
      className: 'text-right whitespace-nowrap',
      render: (l) => fmtMoney(l.amountUsd, 'USD'),
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <Link to="/invoices" className="text-sm text-slate-600 hover:underline">
          ← Invoices
        </Link>
      </div>
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {inv.number} <StatusPill status={inv.status} />
          </span>
        }
        subtitle={org.data?.name ?? (org.loading ? 'Loading organization…' : inv.orgId)}
        actions={
          <InvoiceActions invoice={inv} role={role} action={action} onUpdated={(u) => invoice.setData(u)} size="md" />
        }
      />
      <ErrorNote error={action.error} />

      <Card title="Invoice details">
        <dl className="grid gap-4 sm:grid-cols-3">
          <Meta label="Organization">{org.data?.name ?? inv.orgId}</Meta>
          <Meta label="Period">
            {inv.periodStart} → {inv.periodEnd}
          </Meta>
          <Meta label="Status">
            <StatusPill status={inv.status} />
          </Meta>
          <Meta label="Created">{fmtDateTime(inv.createdAt)}</Meta>
          <Meta label="Issued">{fmtDateTime(inv.issuedAt)}</Meta>
          <Meta label="Due date">{fmtDate(inv.dueDate)}</Meta>
          <Meta label="Paid">{fmtDateTime(inv.paidAt)}</Meta>
          <Meta label="Payroll run">
            {inv.payrollRunId ? (
              <Link to={`/payroll/${inv.payrollRunId}`} className="text-sky-700 hover:underline">
                View run
              </Link>
            ) : (
              '—'
            )}
          </Meta>
        </dl>
      </Card>

      <div>
        <h2 className="mb-3 text-sm font-semibold text-slate-800">Line items</h2>
        <Table columns={columns} rows={lines} rowKey={(l) => l.id} empty="This invoice has no lines." />
        <div className="mt-3 flex justify-end">
          <dl className="w-full max-w-xs space-y-1 rounded-lg border border-slate-200 bg-white p-4 text-sm shadow-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">Subtotal</dt>
              <dd className="text-slate-900">{fmtMoney(inv.subtotalUsd, 'USD')}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-slate-500">Fees</dt>
              <dd className="text-slate-900">{fmtMoney(inv.feesUsd, 'USD')}</dd>
            </div>
            <div className="flex justify-between border-t border-slate-200 pt-2 font-semibold">
              <dt className="text-slate-900">Total</dt>
              <dd className="text-slate-900">{fmtMoney(inv.totalUsd, 'USD')}</dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  );
}
