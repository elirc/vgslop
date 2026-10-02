import { useState, type FormEvent } from 'react';
import type { CountryDto, OrgDto } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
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

function CreateOrgModal({
  open,
  countries,
  onClose,
  onCreated,
}: {
  open: boolean;
  countries: CountryDto[];
  onClose: () => void;
  onCreated: (o: OrgDto) => void;
}) {
  const empty = { name: '', legalName: '', countryCode: '' };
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
      const body: { name: string; countryCode: string; legalName?: string } = {
        name: form.name.trim(),
        countryCode: form.countryCode,
      };
      if (form.legalName.trim()) body.legalName = form.legalName.trim();
      const created = await api.post<OrgDto>('/orgs', body);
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
      title="Create organization"
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="create-org-form" busy={busy}>
            Create
          </Button>
        </>
      }
    >
      <form id="create-org-form" onSubmit={onSubmit} className="space-y-4">
        <ErrorNote error={error} />
        <Field label="Name">
          <Input required value={form.name} onChange={(e) => set('name')(e.target.value)} />
        </Field>
        <Field label="Legal name" hint="Defaults to the name if left blank.">
          <Input value={form.legalName} onChange={(e) => set('legalName')(e.target.value)} />
        </Field>
        <Field label="HQ country">
          <Select required value={form.countryCode} onChange={(e) => set('countryCode')(e.target.value)}>
            <option value="">Select…</option>
            {countries.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      </form>
    </Modal>
  );
}

export default function AdminOrgs() {
  const user = useAuth((s) => s.user);
  const isAdmin = user?.role === 'ADMIN';
  const orgs = useApiData(isAdmin ? () => api.get<OrgDto[]>('/orgs') : null, [isAdmin]);
  const countries = useApiData(() => api.get<CountryDto[]>('/countries'));
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  if (!isAdmin) return <ErrorNote error="Platform administrators only." />;

  async function toggle(o: OrgDto) {
    const to = o.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    if (to === 'SUSPENDED' && !window.confirm(`Suspend ${o.name}?`)) return;
    setBusyId(o.id);
    setActionError(null);
    try {
      const updated = await api.patch<OrgDto>(`/orgs/${o.id}`, { status: to });
      orgs.setData((orgs.data ?? []).map((x) => (x.id === updated.id ? updated : x)));
    } catch (err) {
      setActionError(err);
    } finally {
      setBusyId(null);
    }
  }

  const countryName = (code: string) => countries.data?.find((c) => c.code === code)?.name ?? code;

  const columns: Column<OrgDto>[] = [
    {
      key: 'name',
      header: 'Organization',
      render: (o) => (
        <div>
          <div className="font-medium text-slate-900">{o.name}</div>
          {o.legalName !== o.name && <div className="text-xs text-slate-500">{o.legalName}</div>}
        </div>
      ),
    },
    { key: 'country', header: 'HQ', render: (o) => countryName(o.countryCode) },
    { key: 'workers', header: 'Workers', className: 'text-right', render: (o) => o.workerCount ?? 0 },
    { key: 'status', header: 'Status', render: (o) => <StatusPill status={o.status} /> },
    { key: 'created', header: 'Created', render: (o) => new Date(o.createdAt).toLocaleDateString() },
    {
      key: 'actions',
      header: '',
      className: 'text-right',
      render: (o) => (
        <Button
          size="sm"
          variant={o.status === 'ACTIVE' ? 'danger' : 'secondary'}
          busy={busyId === o.id}
          onClick={() => void toggle(o)}
        >
          {o.status === 'ACTIVE' ? 'Suspend' : 'Reactivate'}
        </Button>
      ),
    },
  ];

  return (
    <div>
      <PageHeader
        title="Organizations"
        subtitle="Client companies on the platform."
        actions={<Button onClick={() => setCreating(true)}>Create organization</Button>}
      />
      <div className="space-y-3">
        <ErrorNote error={actionError} />
        {orgs.loading ? (
          <Spinner />
        ) : orgs.error ? (
          <ErrorNote error={orgs.error} />
        ) : (
          <Table columns={columns} rows={orgs.data ?? []} rowKey={(o) => o.id} empty="No organizations yet." />
        )}
      </div>
      <CreateOrgModal
        open={creating}
        countries={countries.data ?? []}
        onClose={() => setCreating(false)}
        onCreated={(o) => {
          orgs.setData([o, ...(orgs.data ?? [])]);
          setCreating(false);
        }}
      />
    </div>
  );
}
