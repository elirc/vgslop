import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { CountryDto, OrgDto, WorkerDto, WorkerStatus } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ErrorNote } from '../../components/ui/ErrorNote';
import { Field } from '../../components/ui/Field';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Spinner } from '../../components/ui/Spinner';
import { StatusPill } from '../../components/ui/StatusPill';
import { Table, type Column } from '../../components/ui/Table';
import { useApiData } from '../../components/ui/useApiData';

const STATUSES: WorkerStatus[] = ['ONBOARDING', 'ACTIVE', 'OFFBOARDING', 'TERMINATED'];

const todayIso = () => new Date().toISOString().slice(0, 10);

interface AddWorkerModalProps {
  open: boolean;
  isAdmin: boolean;
  countries: CountryDto[];
  onClose: () => void;
  onCreated: (w: WorkerDto) => void;
}

function AddWorkerModal({ open, isAdmin, countries, onClose, onCreated }: AddWorkerModalProps) {
  const orgs = useApiData(isAdmin && open ? () => api.get<OrgDto[]>('/orgs') : null, [isAdmin, open]);
  const empty = { orgId: '', firstName: '', lastName: '', email: '', title: '', countryCode: '', startDate: todayIso() };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  function close() {
    setForm(empty);
    setError(null);
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = {
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
        email: form.email.trim(),
        title: form.title.trim(),
        countryCode: form.countryCode,
        startDate: form.startDate,
      };
      if (isAdmin) body.orgId = form.orgId;
      const created = await api.post<WorkerDto>('/workers', body);
      setForm(empty);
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
      title="Add worker"
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="add-worker-form" busy={busy}>
            Add worker
          </Button>
        </>
      }
    >
      <form id="add-worker-form" onSubmit={onSubmit} className="space-y-4">
        <ErrorNote error={error} />
        {isAdmin && (
          <Field label="Organization">
            <Select required value={form.orgId} onChange={(e) => set('orgId')(e.target.value)} disabled={orgs.loading}>
              <option value="">{orgs.loading ? 'Loading…' : 'Select an organization'}</option>
              {(orgs.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
            <ErrorNote error={orgs.error} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="First name">
            <Input required value={form.firstName} onChange={(e) => set('firstName')(e.target.value)} />
          </Field>
          <Field label="Last name">
            <Input required value={form.lastName} onChange={(e) => set('lastName')(e.target.value)} />
          </Field>
        </div>
        <Field label="Email">
          <Input type="email" required value={form.email} onChange={(e) => set('email')(e.target.value)} />
        </Field>
        <Field label="Job title">
          <Input required value={form.title} onChange={(e) => set('title')(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Country of employment">
            <Select required value={form.countryCode} onChange={(e) => set('countryCode')(e.target.value)}>
              <option value="">Select…</option>
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Start date">
            <Input type="date" required value={form.startDate} onChange={(e) => set('startDate')(e.target.value)} />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

export default function Workers() {
  const user = useAuth((s) => s.user);
  const navigate = useNavigate();
  const [status, setStatus] = useState('');
  const [countryCode, setCountryCode] = useState('');
  const [adding, setAdding] = useState(false);

  const canManage = user?.role === 'ADMIN' || user?.role === 'CLIENT_ADMIN';
  const isAdmin = user?.role === 'ADMIN';

  const countries = useApiData(() => api.get<CountryDto[]>('/countries'));
  const workers = useApiData(
    canManage
      ? () => {
          const qs = new URLSearchParams();
          if (status) qs.set('status', status);
          if (countryCode) qs.set('countryCode', countryCode);
          const q = qs.toString();
          return api.get<WorkerDto[]>(`/workers${q ? `?${q}` : ''}`);
        }
      : null,
    [status, countryCode, canManage],
  );

  if (!canManage) {
    return <ErrorNote error="Only organization admins can view the worker directory." />;
  }

  const countryName = (code: string) => countries.data?.find((c) => c.code === code)?.name ?? code;

  const columns: Column<WorkerDto>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (w) => (
        <div>
          <div className="font-medium text-slate-900">
            {w.firstName} {w.lastName}
          </div>
          <div className="text-xs text-slate-500">{w.email}</div>
        </div>
      ),
    },
    { key: 'title', header: 'Title', render: (w) => w.title },
    { key: 'country', header: 'Country', render: (w) => countryName(w.countryCode) },
    { key: 'status', header: 'Status', render: (w) => <StatusPill status={w.status} /> },
    { key: 'start', header: 'Start date', render: (w) => w.startDate },
    {
      key: 'contract',
      header: 'Active contract',
      render: (w) => (w.activeContractId ? <Badge tone="green">Yes</Badge> : <Badge>No</Badge>),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Workers"
        subtitle="Everyone employed through Strata on your behalf."
        actions={<Button onClick={() => setAdding(true)}>Add worker</Button>}
      />

      <div className="mb-4 flex flex-wrap gap-3">
        <div className="w-48">
          <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {s.charAt(0) + s.slice(1).toLowerCase()}
              </option>
            ))}
          </Select>
        </div>
        <div className="w-56">
          <Select aria-label="Filter by country" value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
            <option value="">All countries</option>
            {(countries.data ?? []).map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        {(status || countryCode) && (
          <Button
            variant="ghost"
            onClick={() => {
              setStatus('');
              setCountryCode('');
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      <ErrorNote error={countries.error} />
      {workers.loading ? (
        <Spinner />
      ) : workers.error ? (
        <ErrorNote error={workers.error} />
      ) : (
        <Table
          columns={columns}
          rows={workers.data ?? []}
          rowKey={(w) => w.id}
          onRowClick={(w) => navigate(`/workers/${w.id}`)}
          empty={status || countryCode ? 'No workers match these filters.' : 'No workers yet — add your first hire.'}
        />
      )}

      <AddWorkerModal
        open={adding}
        isAdmin={isAdmin}
        countries={countries.data ?? []}
        onClose={() => setAdding(false)}
        onCreated={(w) => {
          setAdding(false);
          navigate(`/workers/${w.id}`);
        }}
      />
    </div>
  );
}
