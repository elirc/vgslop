import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CountryDto, OrgDto, PayrollRunDto, PayrollRunStatus } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Button,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  StatusPill,
  Table,
  useApiData,
  type Column,
} from '../../components/ui';
import { Money } from '../../components/f2/Money';
import { OrgPicker } from '../../components/f2/OrgPicker';

const STATUSES: PayrollRunStatus[] = ['DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'PROCESSED', 'REJECTED'];

/** First and last day of the current month as YYYY-MM-DD (local calendar). */
function currentMonth(): { start: string; end: string } {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const pad = (n: number) => String(n).padStart(2, '0');
  const last = new Date(y, m + 1, 0).getDate();
  return { start: `${y}-${pad(m + 1)}-01`, end: `${y}-${pad(m + 1)}-${pad(last)}` };
}

interface NewRunModalProps {
  open: boolean;
  isAdmin: boolean;
  countries: CountryDto[];
  onClose: () => void;
  onCreated: (run: PayrollRunDto) => void;
}

function NewRunModal({ open, isAdmin, countries, onClose, onCreated }: NewRunModalProps) {
  const month = currentMonth();
  const empty = { orgId: '', countryCode: '', periodStart: month.start, periodEnd: month.end };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function close() {
    setForm(empty);
    setError(null);
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (form.periodEnd < form.periodStart) {
      setError('Period end must be on or after period start.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = {
        countryCode: form.countryCode,
        periodStart: form.periodStart,
        periodEnd: form.periodEnd,
      };
      if (isAdmin) body.orgId = form.orgId;
      const run = await api.post<PayrollRunDto>('/payroll/runs', body);
      setForm(empty);
      onCreated(run);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title="New payroll run"
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="new-run-form" busy={busy}>
            Create run
          </Button>
        </>
      }
    >
      <form id="new-run-form" className="space-y-4" onSubmit={onSubmit}>
        <OrgPicker enabled={isAdmin && open} value={form.orgId} onChange={(orgId) => setForm((f) => ({ ...f, orgId }))} />
        <Field label="Country" hint="One payslip is generated per ACTIVE contract in this country.">
          <Select
            required
            value={form.countryCode}
            onChange={(e) => setForm((f) => ({ ...f, countryCode: e.target.value }))}
          >
            <option value="">Select a country</option>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} ({c.currency})
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Period start">
            <Input
              required
              type="date"
              value={form.periodStart}
              onChange={(e) => setForm((f) => ({ ...f, periodStart: e.target.value }))}
            />
          </Field>
          <Field label="Period end">
            <Input
              required
              type="date"
              min={form.periodStart}
              value={form.periodEnd}
              onChange={(e) => setForm((f) => ({ ...f, periodEnd: e.target.value }))}
            />
          </Field>
        </div>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

export default function PayrollRuns() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === 'ADMIN';
  const isStaff = isAdmin || user?.role === 'CLIENT_ADMIN';
  const [status, setStatus] = useState('');
  const [showNew, setShowNew] = useState(false);

  const runs = useApiData(
    isStaff ? () => api.get<PayrollRunDto[]>(`/payroll/runs${status ? `?status=${status}` : ''}`) : null,
    [isStaff, status],
  );
  const countries = useApiData(isStaff ? () => api.get<CountryDto[]>('/countries') : null, [isStaff]);
  const orgs = useApiData(isAdmin ? () => api.get<OrgDto[]>('/orgs') : null, [isAdmin]);

  if (!isStaff) {
    return <EmptyState title="Payroll runs are managed by your employer." description="See My Payslips instead." />;
  }

  const countryName = new Map((countries.data ?? []).map((c) => [c.code, c.name]));
  const orgName = new Map((orgs.data ?? []).map((o) => [o.id, o.name]));

  const columns: Column<PayrollRunDto>[] = [
    {
      key: 'period',
      header: 'Period',
      render: (r) => (
        <span className="font-medium text-slate-900">
          {r.periodStart} → {r.periodEnd}
        </span>
      ),
    },
    ...(isAdmin ? [{ key: 'org', header: 'Organization', render: (r: PayrollRunDto) => orgName.get(r.orgId) ?? r.orgId }] : []),
    { key: 'country', header: 'Country', render: (r) => countryName.get(r.countryCode) ?? r.countryCode },
    { key: 'status', header: 'Status', render: (r) => <StatusPill status={r.status} /> },
    {
      key: 'gross',
      header: 'Total gross',
      className: 'text-right',
      render: (r) => <Money amount={r.totalGross} currency={r.currency} />,
    },
    {
      key: 'employer',
      header: 'Employer cost',
      className: 'text-right',
      render: (r) => <Money amount={r.totalEmployerCost} currency={r.currency} />,
    },
    {
      key: 'net',
      header: 'Total net',
      className: 'text-right',
      render: (r) => <Money amount={r.totalNet} currency={r.currency} strong />,
    },
    { key: 'count', header: 'Payslips', className: 'text-right', render: (r) => r.payslipCount },
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Payroll"
        subtitle="Monthly payroll runs per country. Draft → approval → processing."
        actions={<Button onClick={() => setShowNew(true)}>New run</Button>}
      />

      <div className="w-56">
        <Field label="Status">
          <Select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.replace(/_/g, ' ')}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      {runs.loading ? (
        <Spinner label="Loading payroll runs" />
      ) : runs.error ? (
        <ErrorNote error={runs.error} />
      ) : (
        <Table
          columns={columns}
          rows={runs.data ?? []}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(`/payroll/${r.id}`)}
          empty="No payroll runs yet."
        />
      )}

      <NewRunModal
        open={showNew}
        isAdmin={isAdmin}
        countries={countries.data ?? []}
        onClose={() => setShowNew(false)}
        onCreated={(run) => {
          setShowNew(false);
          navigate(`/payroll/${run.id}`);
        }}
      />
    </div>
  );
}
