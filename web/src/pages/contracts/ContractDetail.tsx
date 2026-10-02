import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ContractDto, ContractStatus, Role, WorkerDto } from '@strata/shared';
import { api, ApiClientError } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Button,
  Card,
  ErrorNote,
  Field,
  Modal,
  PageHeader,
  Spinner,
  StatusPill,
  Textarea,
  useApiData,
} from '../../components/ui';
import { Money } from '../../components/f2/Money';

type ActionKey = 'send' | 'sign' | 'activate' | 'terminate';

interface ActionDef {
  key: ActionKey;
  label: string;
  from: ContractStatus;
  roles: Role[];
  variant: 'primary' | 'danger';
}

/** Mirrors the server's requireRole + requireStatus guards for each transition. */
const ACTIONS: ActionDef[] = [
  { key: 'send', label: 'Send to worker', from: 'DRAFT', roles: ['ADMIN', 'CLIENT_ADMIN'], variant: 'primary' },
  { key: 'sign', label: 'Sign contract', from: 'SENT', roles: ['ADMIN', 'WORKER'], variant: 'primary' },
  { key: 'activate', label: 'Activate', from: 'SIGNED', roles: ['ADMIN', 'CLIENT_ADMIN'], variant: 'primary' },
  { key: 'terminate', label: 'Terminate…', from: 'ACTIVE', roles: ['ADMIN', 'CLIENT_ADMIN'], variant: 'danger' },
];

const LIFECYCLE: ContractStatus[] = ['DRAFT', 'SENT', 'SIGNED', 'ACTIVE', 'TERMINATED'];

function Term({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-0.5 text-sm text-slate-900">{children}</dd>
    </div>
  );
}

function Lifecycle({ status }: { status: ContractStatus }) {
  const idx = LIFECYCLE.indexOf(status);
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs">
      {LIFECYCLE.map((s, i) => (
        <li key={s} className="flex items-center gap-2">
          <span
            className={`rounded-full px-2 py-0.5 font-medium ${
              i === idx
                ? 'bg-slate-900 text-white'
                : i < idx
                  ? 'bg-slate-200 text-slate-700'
                  : 'bg-white text-slate-400 ring-1 ring-inset ring-slate-200'
            }`}
          >
            {s}
          </span>
          {i < LIFECYCLE.length - 1 && <span className="text-slate-300">→</span>}
        </li>
      ))}
    </ol>
  );
}

export default function ContractDetail() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const role = user?.role;

  const contract = useApiData(id ? () => api.get<ContractDto>(`/contracts/${id}`) : null, [id]);
  const workerId = contract.data?.workerId ?? null;
  const worker = useApiData(workerId ? () => api.get<WorkerDto>(`/workers/${workerId}`) : null, [workerId]);

  const [busy, setBusy] = useState<ActionKey | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [terminateOpen, setTerminateOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [terminateError, setTerminateError] = useState<unknown>(null);

  if (contract.loading) return <Spinner label="Loading contract" />;
  if (contract.error) return <ErrorNote error={contract.error} />;
  const c = contract.data;
  if (!c) return null;

  const available = ACTIONS.filter((a) => a.from === c.status && role && a.roles.includes(role));
  const name = worker.data ? `${worker.data.firstName} ${worker.data.lastName}` : 'Contract';

  async function run(action: ActionKey, body?: unknown) {
    setBusy(action);
    setActionError(null);
    try {
      const updated = await api.post<ContractDto>(`/contracts/${c!.id}/${action}`, body);
      contract.setData(updated);
      // Activate/terminate also change the worker's status — refresh it.
      if (action === 'activate' || action === 'terminate') worker.reload();
      return true;
    } catch (err) {
      if (action === 'terminate') setTerminateError(err);
      else setActionError(err);
      // A 409 means someone else moved it; pull fresh state so the action bar is honest.
      if (err instanceof ApiClientError && err.status === 409) contract.reload();
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function onTerminate(e: FormEvent) {
    e.preventDefault();
    setTerminateError(null);
    const ok = await run('terminate', { reason: reason.trim() });
    if (ok) {
      setTerminateOpen(false);
      setReason('');
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={
          <span className="flex items-center gap-3">
            {name} <StatusPill status={c.status} />
          </span>
        }
        subtitle={
          worker.data ? (
            <>
              {worker.data.title} · {c.countryCode} ·{' '}
              {role !== 'WORKER' ? (
                <Link to={`/workers/${c.workerId}`} className="text-sky-700 hover:underline">
                  View worker
                </Link>
              ) : (
                'Your employment contract'
              )}
            </>
          ) : (
            c.countryCode
          )
        }
        actions={
          <>
            {available.map((a) => (
              <Button
                key={a.key}
                variant={a.variant}
                busy={busy === a.key}
                disabled={busy !== null}
                onClick={() => (a.key === 'terminate' ? setTerminateOpen(true) : void run(a.key))}
              >
                {a.label}
              </Button>
            ))}
          </>
        }
      />

      <ErrorNote error={actionError} />

      <Card title="Lifecycle">
        <Lifecycle status={c.status} />
        <ul className="mt-4 space-y-1 text-sm text-slate-600">
          {c.signedAt && <li>Signed {new Date(c.signedAt).toLocaleString()}</li>}
          {c.status === 'ACTIVE' && <li>Active since {c.startDate} (start date)</li>}
          {c.terminatedAt && (
            <li>
              Terminated {new Date(c.terminatedAt).toLocaleString()}
              {c.endDate ? ` · end date ${c.endDate}` : ''}
            </li>
          )}
          {c.terminationReason && <li>Reason: {c.terminationReason}</li>}
          {!c.signedAt && !c.terminatedAt && c.status === 'DRAFT' && (
            <li>Draft — send it to the worker for signature.</li>
          )}
          {c.status === 'SENT' && <li>Awaiting signature.</li>}
          {c.status === 'SIGNED' && <li>Signed — ready to activate.</li>}
        </ul>
      </Card>

      <Card title="Terms">
        <dl className="grid grid-cols-2 gap-5 sm:grid-cols-3">
          <Term label="Annual salary">
            <Money amount={c.annualSalary} currency={c.currency} strong />
          </Term>
          <Term label="Country">{c.countryCode}</Term>
          <Term label="Currency">{c.currency}</Term>
          <Term label="Start date">{c.startDate}</Term>
          <Term label="End date">{c.endDate ?? '—'}</Term>
          <Term label="Probation">{c.probationMonths} months</Term>
          <Term label="Paid time off">{c.ptoDays} days / year</Term>
          <Term label="Notice period">{c.noticeDays} days</Term>
        </dl>
      </Card>

      <Modal
        open={terminateOpen}
        title="Terminate contract"
        onClose={() => {
          setTerminateOpen(false);
          setTerminateError(null);
        }}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTerminateOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="terminate-form"
              variant="danger"
              busy={busy === 'terminate'}
              disabled={reason.trim().length === 0}
            >
              Terminate
            </Button>
          </>
        }
      >
        <form id="terminate-form" className="space-y-4" onSubmit={onTerminate}>
          <p className="text-sm text-slate-600">
            The contract ends today and the worker moves to offboarding. Notice period: {c.noticeDays} days.
          </p>
          <Field label="Reason">
            <Textarea
              required
              rows={3}
              maxLength={2000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
          <ErrorNote error={terminateError} />
        </form>
      </Modal>
    </div>
  );
}
