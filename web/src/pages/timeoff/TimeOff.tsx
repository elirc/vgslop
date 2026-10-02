import { useState, type FormEvent } from 'react';
import type { TimeOffBalanceDto, TimeOffRequestDto, TimeOffStatus, TimeOffType } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Button,
  Card,
  ErrorNote,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  StatCard,
  StatusPill,
  Table,
  Textarea,
  useApiData,
  type Column,
} from '../../components/ui';
import { useRowAction } from '../../components/f3/useRowAction';
import { titleCase } from '../../components/f3/format';

const TYPES: TimeOffType[] = ['VACATION', 'SICK', 'PARENTAL', 'UNPAID'];
const STATUSES: TimeOffStatus[] = ['PENDING', 'APPROVED', 'DENIED', 'CANCELLED'];

const todayIso = () => new Date().toISOString().slice(0, 10);

function dateRange(r: TimeOffRequestDto) {
  return r.startDate === r.endDate ? r.startDate : `${r.startDate} → ${r.endDate}`;
}

// ---------------------------------------------------------------- request modal

interface RequestModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (r: TimeOffRequestDto) => void;
}

function RequestTimeOffModal({ open, onClose, onCreated }: RequestModalProps) {
  const empty = { type: 'VACATION' as TimeOffType, startDate: todayIso(), endDate: todayIso(), note: '' };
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
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = { type: form.type, startDate: form.startDate, endDate: form.endDate };
      if (form.note.trim()) body.note = form.note.trim();
      const created = await api.post<TimeOffRequestDto>('/timeoff', body);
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
      title="Request time off"
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="timeoff-request-form" busy={busy}>
            Submit request
          </Button>
        </>
      }
    >
      <form id="timeoff-request-form" onSubmit={onSubmit} className="space-y-4">
        <ErrorNote error={error} />
        <Field label="Type" hint="Only vacation days count against your PTO balance.">
          <Select value={form.type} onChange={(e) => setForm((f) => ({ ...f, type: e.target.value as TimeOffType }))}>
            {TYPES.map((t) => (
              <option key={t} value={t}>
                {titleCase(t)}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date">
            <Input
              type="date"
              required
              value={form.startDate}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  startDate: e.target.value,
                  endDate: f.endDate < e.target.value ? e.target.value : f.endDate,
                }))
              }
            />
          </Field>
          <Field label="End date" hint="Inclusive; weekends are not counted.">
            <Input
              type="date"
              required
              min={form.startDate}
              value={form.endDate}
              onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))}
            />
          </Field>
        </div>
        <Field label="Note (optional)">
          <Textarea
            rows={3}
            maxLength={1000}
            value={form.note}
            onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
          />
        </Field>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- worker view

function WorkerTimeOff({ workerId }: { workerId: string }) {
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [requesting, setRequesting] = useState(false);
  const action = useRowAction();

  const balance = useApiData(
    () => api.get<TimeOffBalanceDto>(`/timeoff/balance/${encodeURIComponent(workerId)}?year=${year}`),
    [workerId, year],
  );
  const requests = useApiData(() => api.get<TimeOffRequestDto[]>('/timeoff'), [workerId]);

  async function cancel(r: TimeOffRequestDto) {
    if (!window.confirm('Cancel this time off request?')) return;
    const updated = await action.run(`${r.id}:cancel`, () => api.post<TimeOffRequestDto>(`/timeoff/${r.id}/cancel`));
    if (updated) {
      requests.setData((requests.data ?? []).map((x) => (x.id === updated.id ? updated : x)));
    }
  }

  const columns: Column<TimeOffRequestDto>[] = [
    { key: 'type', header: 'Type', render: (r) => titleCase(r.type) },
    { key: 'dates', header: 'Dates', render: (r) => dateRange(r) },
    { key: 'days', header: 'Days', render: (r) => r.days, className: 'text-right' },
    { key: 'status', header: 'Status', render: (r) => <StatusPill status={r.status} /> },
    { key: 'note', header: 'Note', render: (r) => r.note ?? <span className="text-slate-400">—</span> },
    {
      key: 'actions',
      header: '',
      className: 'text-right',
      render: (r) =>
        r.status === 'PENDING' ? (
          <Button size="sm" variant="secondary" busy={action.busyKey === `${r.id}:cancel`} onClick={() => cancel(r)}>
            Cancel
          </Button>
        ) : null,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Time off"
        subtitle="Request leave and track your PTO balance."
        actions={<Button onClick={() => setRequesting(true)}>Request time off</Button>}
      />

      <Card
        title="PTO balance"
        actions={
          <Select aria-label="Balance year" value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </Select>
        }
      >
        {balance.loading ? (
          <Spinner />
        ) : balance.error ? (
          <ErrorNote error={balance.error} />
        ) : balance.data ? (
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Annual allowance" value={`${balance.data.ptoDays} days`} hint="From your active contract" />
            <StatCard label="Used" value={`${balance.data.usedDays} days`} hint={`Approved vacation in ${year}`} />
            <StatCard label="Remaining" value={`${balance.data.remainingDays} days`} />
          </div>
        ) : null}
      </Card>

      <div>
        <h2 className="mb-3 text-sm font-semibold text-slate-800">My requests</h2>
        <ErrorNote error={action.error} />
        {requests.loading ? (
          <Spinner />
        ) : requests.error ? (
          <ErrorNote error={requests.error} />
        ) : (
          <Table
            columns={columns}
            rows={requests.data ?? []}
            rowKey={(r) => r.id}
            empty="You haven't requested any time off yet."
          />
        )}
      </div>

      <RequestTimeOffModal
        open={requesting}
        onClose={() => setRequesting(false)}
        onCreated={(r) => {
          setRequesting(false);
          requests.setData([r, ...(requests.data ?? [])]);
          balance.reload();
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------- admin view

function AdminTimeOff() {
  const [status, setStatus] = useState<string>('PENDING');
  const action = useRowAction();

  const requests = useApiData(
    () => api.get<TimeOffRequestDto[]>(`/timeoff${status ? `?status=${status}` : ''}`),
    [status],
  );

  async function decide(r: TimeOffRequestDto, decision: 'approve' | 'deny') {
    const updated = await action.run(`${r.id}:${decision}`, () =>
      api.post<TimeOffRequestDto>(`/timeoff/${r.id}/${decision}`),
    );
    if (updated) {
      const rows = (requests.data ?? []).map((x) => (x.id === updated.id ? updated : x));
      // Keep the list consistent with the active filter.
      requests.setData(status ? rows.filter((x) => x.status === status) : rows);
    }
  }

  const columns: Column<TimeOffRequestDto>[] = [
    {
      key: 'worker',
      header: 'Worker',
      render: (r) => <span className="font-medium text-slate-900">{r.workerName ?? r.workerId}</span>,
    },
    { key: 'type', header: 'Type', render: (r) => titleCase(r.type) },
    { key: 'dates', header: 'Dates', render: (r) => dateRange(r) },
    { key: 'days', header: 'Days', render: (r) => r.days, className: 'text-right' },
    { key: 'status', header: 'Status', render: (r) => <StatusPill status={r.status} /> },
    {
      key: 'note',
      header: 'Note',
      render: (r) => (r.note ? <span className="text-slate-600">{r.note}</span> : <span className="text-slate-400">—</span>),
    },
    {
      key: 'actions',
      header: '',
      className: 'text-right',
      render: (r) =>
        r.status === 'PENDING' ? (
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              busy={action.busyKey === `${r.id}:approve`}
              disabled={action.busyKey !== null}
              onClick={() => decide(r, 'approve')}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="danger"
              busy={action.busyKey === `${r.id}:deny`}
              disabled={action.busyKey !== null}
              onClick={() => decide(r, 'deny')}
            >
              Deny
            </Button>
          </div>
        ) : null,
    },
  ];

  return (
    <div>
      <PageHeader title="Time off" subtitle="Review and decide on leave requests from your workers." />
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
      {requests.loading ? (
        <Spinner />
      ) : requests.error ? (
        <ErrorNote error={requests.error} />
      ) : (
        <Table
          columns={columns}
          rows={requests.data ?? []}
          rowKey={(r) => r.id}
          empty={status ? `No ${status.toLowerCase()} requests.` : 'No time off requests yet.'}
        />
      )}
    </div>
  );
}

export default function TimeOff() {
  const user = useAuth((s) => s.user);
  if (!user) return null;
  if (user.role === 'WORKER') {
    if (!user.workerId) return <ErrorNote error="No worker profile is linked to this account." />;
    return <WorkerTimeOff workerId={user.workerId} />;
  }
  return <AdminTimeOff />;
}
