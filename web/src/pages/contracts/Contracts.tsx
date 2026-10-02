import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import type { ContractDto, ContractStatus, CountryDto, WorkerDto } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Button,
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

const STATUSES: ContractStatus[] = ['DRAFT', 'SENT', 'SIGNED', 'ACTIVE', 'TERMINATED'];
const OPEN_STATUSES: ContractStatus[] = ['DRAFT', 'SENT', 'SIGNED', 'ACTIVE'];

const todayIso = () => new Date().toISOString().slice(0, 10);
const workerName = (w: WorkerDto) => `${w.firstName} ${w.lastName}`;

interface NewContractModalProps {
  open: boolean;
  workers: WorkerDto[];
  countries: CountryDto[];
  presetWorkerId: string;
  onClose: () => void;
  onCreated: (c: ContractDto) => void;
}

function NewContractModal({ open, workers, countries, presetWorkerId, onClose, onCreated }: NewContractModalProps) {
  // Unfiltered list so "has an open contract" is accurate regardless of the page's filters.
  const allContracts = useApiData(open ? () => api.get<ContractDto[]>('/contracts') : null, [open]);
  const blocked = new Set(
    (allContracts.data ?? []).filter((c) => OPEN_STATUSES.includes(c.status)).map((c) => c.workerId),
  );
  const eligible = workers.filter((w) => w.status !== 'TERMINATED' && !w.activeContractId && !blocked.has(w.id));

  const empty = {
    workerId: '',
    annualSalary: '',
    probationMonths: '',
    ptoDays: '',
    noticeDays: '',
    startDate: todayIso(),
  };
  const [form, setForm] = useState(empty);
  const [touchedPreset, setTouchedPreset] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Pre-select the worker from ?workerId= once, if eligible.
  const workerId = form.workerId || (!touchedPreset && eligible.some((w) => w.id === presetWorkerId) ? presetWorkerId : '');
  const worker = workers.find((w) => w.id === workerId);
  const country = countries.find((c) => c.code === worker?.countryCode);

  function pickWorker(id: string) {
    setTouchedPreset(true);
    const w = workers.find((x) => x.id === id);
    const c = countries.find((x) => x.code === w?.countryCode);
    // Seed terms with the country's statutory minimums; the user can adjust.
    setForm((f) => ({
      ...f,
      workerId: id,
      probationMonths: f.probationMonths || (c ? String(Math.min(3, c.probationMaxMonths)) : ''),
      ptoDays: f.ptoDays || (c ? String(c.minAnnualLeaveDays) : ''),
      noticeDays: f.noticeDays || (c ? String(c.noticePeriodDays) : ''),
      startDate: w && w.startDate > f.startDate ? w.startDate : f.startDate,
    }));
  }

  function close() {
    setForm(empty);
    setTouchedPreset(false);
    setError(null);
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const created = await api.post<ContractDto>('/contracts', {
        workerId,
        annualSalary: form.annualSalary.trim(),
        probationMonths: Number(form.probationMonths),
        ptoDays: Number(form.ptoDays),
        noticeDays: Number(form.noticeDays),
        startDate: form.startDate,
      });
      setForm(empty);
      setTouchedPreset(false);
      onCreated(created);
    } catch (err) {
      // Country-rule violations come back as a 400 with a readable "; "-joined message.
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title="New contract"
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="new-contract-form" busy={busy} disabled={!workerId}>
            Create draft
          </Button>
        </>
      }
    >
      <form id="new-contract-form" className="space-y-4" onSubmit={onSubmit}>
        <Field
          label="Worker"
          hint={
            allContracts.loading
              ? 'Checking existing contracts…'
              : eligible.length === 0
                ? 'Every worker already has an open contract.'
                : 'Only workers without an open contract are listed.'
          }
        >
          <Select required value={workerId} onChange={(e) => pickWorker(e.target.value)}>
            <option value="">Select a worker</option>
            {eligible.map((w) => (
              <option key={w.id} value={w.id}>
                {workerName(w)} — {w.title} ({w.countryCode})
              </option>
            ))}
          </Select>
        </Field>
        {country && (
          <div className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {country.name} rules: probation ≤ {country.probationMaxMonths} months · PTO ≥ {country.minAnnualLeaveDays}{' '}
            days · notice ≥ {country.noticePeriodDays} days · salary in {country.currency}
          </div>
        )}
        <Field label={`Annual salary${country ? ` (${country.currency})` : ''}`}>
          <Input
            required
            inputMode="decimal"
            pattern="\d+(\.\d{1,2})?"
            placeholder="e.g. 72000"
            value={form.annualSalary}
            onChange={(e) => set('annualSalary')(e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Probation (months)">
            <Input
              required
              type="number"
              min={0}
              step={1}
              value={form.probationMonths}
              onChange={(e) => set('probationMonths')(e.target.value)}
            />
          </Field>
          <Field label="PTO days">
            <Input
              required
              type="number"
              min={0}
              step={1}
              value={form.ptoDays}
              onChange={(e) => set('ptoDays')(e.target.value)}
            />
          </Field>
          <Field label="Notice days">
            <Input
              required
              type="number"
              min={0}
              step={1}
              value={form.noticeDays}
              onChange={(e) => set('noticeDays')(e.target.value)}
            />
          </Field>
        </div>
        <Field label="Start date">
          <Input required type="date" value={form.startDate} onChange={(e) => set('startDate')(e.target.value)} />
        </Field>
        <ErrorNote error={error} />
      </form>
    </Modal>
  );
}

export default function Contracts() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const workerIdFilter = params.get('workerId') ?? '';
  const statusFilter = params.get('status') ?? '';
  const isStaff = user?.role === 'ADMIN' || user?.role === 'CLIENT_ADMIN';
  const ownWorkerId = user?.workerId ?? null;

  const contracts = useApiData(() => {
    const qs = new URLSearchParams();
    if (workerIdFilter) qs.set('workerId', workerIdFilter);
    if (statusFilter) qs.set('status', statusFilter);
    const s = qs.toString();
    return api.get<ContractDto[]>(`/contracts${s ? `?${s}` : ''}`);
  }, [workerIdFilter, statusFilter]);

  // GET /workers is staff-only; a WORKER can only resolve their own record.
  const workers = useApiData<WorkerDto[]>(
    isStaff
      ? () => api.get<WorkerDto[]>('/workers')
      : ownWorkerId
        ? () => api.get<WorkerDto>(`/workers/${ownWorkerId}`).then((w) => [w])
        : null,
    [isStaff, ownWorkerId],
  );
  const countries = useApiData(isStaff ? () => api.get<CountryDto[]>('/countries') : null, [isStaff]);
  const [showNew, setShowNew] = useState(false);

  const nameById = useMemo(
    () => new Map((workers.data ?? []).map((w) => [w.id, workerName(w)])),
    [workers.data],
  );

  function setFilter(key: 'status' | 'workerId', value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  const columns: Column<ContractDto>[] = [
    {
      key: 'worker',
      header: 'Worker',
      render: (c) => <span className="font-medium text-slate-900">{nameById.get(c.workerId) ?? c.workerId}</span>,
    },
    { key: 'country', header: 'Country', render: (c) => c.countryCode },
    {
      key: 'salary',
      header: 'Annual salary',
      className: 'text-right',
      render: (c) => <Money amount={c.annualSalary} currency={c.currency} />,
    },
    { key: 'status', header: 'Status', render: (c) => <StatusPill status={c.status} /> },
    { key: 'start', header: 'Start date', render: (c) => c.startDate },
  ];

  const filteredWorkerName = workerIdFilter ? nameById.get(workerIdFilter) : undefined;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Contracts"
        subtitle={
          workerIdFilter
            ? `Showing contracts for ${filteredWorkerName ?? 'one worker'}`
            : 'Employment contracts across your workforce.'
        }
        actions={isStaff ? <Button onClick={() => setShowNew(true)}>New contract</Button> : undefined}
      />

      <div className="flex flex-wrap items-end gap-3">
        <div className="w-48">
          <Field label="Status">
            <Select value={statusFilter} onChange={(e) => setFilter('status', e.target.value)}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {isStaff && (
          <div className="w-64">
            <Field label="Worker">
              <Select value={workerIdFilter} onChange={(e) => setFilter('workerId', e.target.value)}>
                <option value="">All workers</option>
                {(workers.data ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {workerName(w)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
        )}
      </div>

      {contracts.loading ? (
        <Spinner label="Loading contracts" />
      ) : contracts.error ? (
        <ErrorNote error={contracts.error} />
      ) : (
        <Table
          columns={columns}
          rows={contracts.data ?? []}
          rowKey={(c) => c.id}
          onRowClick={(c) => navigate(`/contracts/${c.id}`)}
          empty="No contracts match these filters."
        />
      )}

      {isStaff && (
        <NewContractModal
          open={showNew}
          workers={workers.data ?? []}
          countries={countries.data ?? []}
          presetWorkerId={workerIdFilter}
          onClose={() => setShowNew(false)}
          onCreated={(c) => {
            setShowNew(false);
            navigate(`/contracts/${c.id}`);
          }}
        />
      )}
    </div>
  );
}
