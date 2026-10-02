import { useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { ComplianceDocumentDto, CountryDto, DocumentKind, WorkerDto, WorkerStatus } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { ErrorNote } from '../../components/ui/ErrorNote';
import { Field } from '../../components/ui/Field';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { PageHeader } from '../../components/ui/PageHeader';
import { Select } from '../../components/ui/Select';
import { Spinner } from '../../components/ui/Spinner';
import { StatusPill } from '../../components/ui/StatusPill';
import { Table, type Column } from '../../components/ui/Table';
import { Textarea } from '../../components/ui/Textarea';
import { useApiData } from '../../components/ui/useApiData';

const DOC_KINDS: DocumentKind[] = ['PASSPORT', 'NATIONAL_ID', 'TAX_FORM', 'BANK_DETAILS', 'VISA'];
const kindLabel = (k: string) =>
  k
    .split('_')
    .map((p) => p.charAt(0) + p.slice(1).toLowerCase())
    .join(' ');

/** Next allowed status per current status (mirrors server TRANSITIONS). */
const NEXT_ACTION: Partial<Record<WorkerStatus, { to: WorkerStatus; label: string; variant: 'primary' | 'danger' }>> = {
  ONBOARDING: { to: 'ACTIVE', label: 'Activate', variant: 'primary' },
  ACTIVE: { to: 'OFFBOARDING', label: 'Start offboarding', variant: 'danger' },
  OFFBOARDING: { to: 'TERMINATED', label: 'Terminate', variant: 'danger' },
};

function SubmitDocModal({
  doc,
  onClose,
  onDone,
}: {
  doc: ComplianceDocumentDto | null;
  onClose: () => void;
  onDone: (d: ComplianceDocumentDto) => void;
}) {
  const [fileName, setFileName] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function close() {
    setFileName('');
    setExpiresOn('');
    setError(null);
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!doc) return;
    setBusy(true);
    setError(null);
    try {
      const body: { fileName: string; expiresOn?: string } = { fileName: fileName.trim() };
      if (expiresOn) body.expiresOn = expiresOn;
      const updated = await api.post<ComplianceDocumentDto>(`/documents/${doc.id}/submit`, body);
      setFileName('');
      setExpiresOn('');
      onDone(updated);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={doc !== null}
      title={doc ? `Submit ${kindLabel(doc.kind)}` : 'Submit document'}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="submit-doc-form" busy={busy}>
            Submit
          </Button>
        </>
      }
    >
      <form id="submit-doc-form" onSubmit={onSubmit} className="space-y-4">
        <ErrorNote error={error} />
        <Field label="File name" hint="Uploads are simulated — record the file name only.">
          <Input required value={fileName} placeholder="passport-scan.pdf" onChange={(e) => setFileName(e.target.value)} />
        </Field>
        <Field label="Expires on (optional)">
          <Input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

function RejectDocModal({
  doc,
  onClose,
  onDone,
}: {
  doc: ComplianceDocumentDto | null;
  onClose: () => void;
  onDone: (d: ComplianceDocumentDto) => void;
}) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function close() {
    setReason('');
    setError(null);
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!doc) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.post<ComplianceDocumentDto>(`/documents/${doc.id}/reject`, { reason: reason.trim() });
      setReason('');
      onDone(updated);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={doc !== null}
      title={doc ? `Reject ${kindLabel(doc.kind)}` : 'Reject document'}
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="reject-doc-form" variant="danger" busy={busy}>
            Reject
          </Button>
        </>
      }
    >
      <form id="reject-doc-form" onSubmit={onSubmit} className="space-y-4">
        <ErrorNote error={error} />
        <Field label="Reason">
          <Textarea required rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </form>
    </Modal>
  );
}

function RequireDocModal({
  open,
  workerId,
  onClose,
  onDone,
}: {
  open: boolean;
  workerId: string;
  onClose: () => void;
  onDone: (d: ComplianceDocumentDto) => void;
}) {
  const [kind, setKind] = useState<DocumentKind>('PASSPORT');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  function close() {
    setError(null);
    onClose();
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(await api.post<ComplianceDocumentDto>(`/workers/${workerId}/documents`, { kind }));
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title="Request a document"
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="require-doc-form" busy={busy}>
            Request
          </Button>
        </>
      }
    >
      <form id="require-doc-form" onSubmit={onSubmit} className="space-y-4">
        <ErrorNote error={error} />
        <Field label="Document type">
          <Select value={kind} onChange={(e) => setKind(e.target.value as DocumentKind)}>
            {DOC_KINDS.map((k) => (
              <option key={k} value={k}>
                {kindLabel(k)}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Modal>
  );
}

export default function WorkerDetail() {
  const { id = '' } = useParams();
  const user = useAuth((s) => s.user);
  const role = user?.role;
  const canManage = role === 'ADMIN' || role === 'CLIENT_ADMIN';
  const isAdmin = role === 'ADMIN';

  const worker = useApiData(() => api.get<WorkerDto>(`/workers/${id}`), [id]);
  const docs = useApiData(() => api.get<ComplianceDocumentDto[]>(`/workers/${id}/documents`), [id]);
  const countries = useApiData(() => api.get<CountryDto[]>('/countries'));

  const [statusBusy, setStatusBusy] = useState(false);
  const [statusError, setStatusError] = useState<unknown>(null);
  const [docError, setDocError] = useState<unknown>(null);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<ComplianceDocumentDto | null>(null);
  const [rejecting, setRejecting] = useState<ComplianceDocumentDto | null>(null);
  const [requiring, setRequiring] = useState(false);

  if (worker.loading) return <Spinner />;
  if (worker.error || !worker.data) return <ErrorNote error={worker.error ?? 'Worker not found'} />;
  const w = worker.data;
  const country = countries.data?.find((c) => c.code === w.countryCode);
  // Activate only makes sense once a contract is ACTIVE (activating a contract also activates
  // the worker server-side); other transitions are always offered and errors are surfaced.
  const nextRaw = NEXT_ACTION[w.status];
  const next = nextRaw && nextRaw.to === 'ACTIVE' && !w.activeContractId ? undefined : nextRaw;

  async function changeStatus(to: WorkerStatus) {
    if (to === 'TERMINATED' && !window.confirm('Terminate this worker? This cannot be undone.')) return;
    setStatusBusy(true);
    setStatusError(null);
    try {
      worker.setData(await api.patch<WorkerDto>(`/workers/${w.id}`, { status: to }));
    } catch (err) {
      setStatusError(err);
    } finally {
      setStatusBusy(false);
    }
  }

  function replaceDoc(d: ComplianceDocumentDto) {
    docs.setData((docs.data ?? []).map((x) => (x.id === d.id ? d : x)));
  }

  async function verify(d: ComplianceDocumentDto) {
    setVerifyingId(d.id);
    setDocError(null);
    try {
      replaceDoc(await api.post<ComplianceDocumentDto>(`/documents/${d.id}/verify`));
    } catch (err) {
      setDocError(err);
    } finally {
      setVerifyingId(null);
    }
  }

  const docColumns: Column<ComplianceDocumentDto>[] = [
    { key: 'kind', header: 'Document', render: (d) => <span className="font-medium text-slate-900">{kindLabel(d.kind)}</span> },
    {
      key: 'status',
      header: 'Status',
      render: (d) => (
        <div>
          <StatusPill status={d.status} />
          {d.status === 'REJECTED' && d.rejectedReason && (
            <div className="mt-1 text-xs text-red-600">{d.rejectedReason}</div>
          )}
        </div>
      ),
    },
    { key: 'file', header: 'File', render: (d) => d.fileName ?? <span className="text-slate-400">—</span> },
    { key: 'expires', header: 'Expires', render: (d) => d.expiresOn ?? <span className="text-slate-400">—</span> },
    {
      key: 'actions',
      header: '',
      className: 'text-right',
      render: (d) => (
        <div className="flex justify-end gap-2">
          {(d.status === 'REQUIRED' || d.status === 'REJECTED') && (
            <Button size="sm" variant="secondary" onClick={() => setSubmitting(d)}>
              Submit
            </Button>
          )}
          {isAdmin && d.status === 'SUBMITTED' && (
            <>
              <Button size="sm" busy={verifyingId === d.id} onClick={() => void verify(d)}>
                Verify
              </Button>
              <Button size="sm" variant="danger" onClick={() => setRejecting(d)}>
                Reject
              </Button>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${w.firstName} ${w.lastName}`}
        subtitle={
          <span className="flex items-center gap-2">
            {w.title} <StatusPill status={w.status} />
          </span>
        }
        actions={
          <>
            {canManage && (
              <Link
                to="/workers"
                className="rounded-md px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
              >
                ← All workers
              </Link>
            )}
            {canManage && next && (
              <Button variant={next.variant} busy={statusBusy} onClick={() => void changeStatus(next.to)}>
                {next.label}
              </Button>
            )}
          </>
        }
      />

      <ErrorNote error={statusError} />
      {canManage && w.status === 'ONBOARDING' && !w.activeContractId && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          This worker has no active contract yet. Activating their contract will also activate the worker —{' '}
          <Link to={`/contracts?workerId=${w.id}`} className="font-medium underline">
            go to contracts
          </Link>
          .
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Profile">
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
            <dt className="text-slate-500">Email</dt>
            <dd className="text-slate-900">{w.email}</dd>
            <dt className="text-slate-500">Country</dt>
            <dd className="text-slate-900">
              {country ? `${country.name} (${country.currency})` : w.countryCode}
            </dd>
            <dt className="text-slate-500">Start date</dt>
            <dd className="text-slate-900">{w.startDate}</dd>
            <dt className="text-slate-500">Added</dt>
            <dd className="text-slate-900">{new Date(w.createdAt).toLocaleDateString()}</dd>
          </dl>
        </Card>
        <Card title="Contracts">
          <div className="space-y-3 text-sm">
            <div className="flex items-center gap-2">
              <span className="text-slate-500">Active contract:</span>
              {w.activeContractId ? <Badge tone="green">Yes</Badge> : <Badge>None</Badge>}
            </div>
            <div className="flex flex-wrap gap-3">
              {w.activeContractId && (
                <Link to={`/contracts/${w.activeContractId}`} className="font-medium text-slate-900 underline">
                  Open active contract
                </Link>
              )}
              {canManage && (
                <Link to={`/contracts?workerId=${w.id}`} className="font-medium text-slate-900 underline">
                  View all contracts
                </Link>
              )}
            </div>
          </div>
        </Card>
      </div>

      <Card
        title="Compliance documents"
        actions={
          canManage ? (
            <Button size="sm" variant="secondary" onClick={() => setRequiring(true)}>
              Request document
            </Button>
          ) : undefined
        }
      >
        <div className="space-y-3">
          <ErrorNote error={docError} />
          {docs.loading ? (
            <Spinner />
          ) : docs.error ? (
            <ErrorNote error={docs.error} />
          ) : (
            <Table
              columns={docColumns}
              rows={docs.data ?? []}
              rowKey={(d) => d.id}
              empty="No compliance documents required."
            />
          )}
        </div>
      </Card>

      <SubmitDocModal
        doc={submitting}
        onClose={() => setSubmitting(null)}
        onDone={(d) => {
          replaceDoc(d);
          setSubmitting(null);
        }}
      />
      <RejectDocModal
        doc={rejecting}
        onClose={() => setRejecting(null)}
        onDone={(d) => {
          replaceDoc(d);
          setRejecting(null);
        }}
      />
      <RequireDocModal
        open={requiring}
        workerId={w.id}
        onClose={() => setRequiring(false)}
        onDone={(d) => {
          docs.setData([...(docs.data ?? []), d]);
          setRequiring(false);
        }}
      />
    </div>
  );
}
