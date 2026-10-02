import { useState, type FormEvent } from 'react';
import type { AuditEventDto, OrgDto } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Badge,
  Button,
  ErrorNote,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
  useApiData,
  type Column,
} from '../../components/ui';
import { fmtDateTime } from '../../components/f3/format';

function MetaBlock({ meta }: { meta: Record<string, unknown> }) {
  const keys = Object.keys(meta);
  if (keys.length === 0) return <span className="text-slate-400">—</span>;
  return (
    <details className="max-w-md">
      <summary className="cursor-pointer select-none text-xs text-slate-500 hover:text-slate-800">
        {keys.length} field{keys.length === 1 ? '' : 's'}: {keys.slice(0, 3).join(', ')}
        {keys.length > 3 ? '…' : ''}
      </summary>
      <pre className="mt-1 overflow-x-auto rounded bg-slate-50 p-2 text-xs text-slate-700">
        <code>{JSON.stringify(meta, null, 2)}</code>
      </pre>
    </details>
  );
}

export default function AuditLog() {
  const user = useAuth((s) => s.user);
  const canView = user?.role === 'ADMIN' || user?.role === 'CLIENT_ADMIN';
  const isAdmin = user?.role === 'ADMIN';

  const [entityDraft, setEntityDraft] = useState('');
  const [entity, setEntity] = useState('');
  const [orgId, setOrgId] = useState('');

  const orgs = useApiData(isAdmin ? () => api.get<OrgDto[]>('/orgs') : null, [isAdmin]);
  const events = useApiData(
    canView
      ? () => {
          const qs = new URLSearchParams();
          if (entity) qs.set('entity', entity);
          if (isAdmin && orgId) qs.set('orgId', orgId);
          const q = qs.toString();
          return api.get<AuditEventDto[]>(`/audit${q ? `?${q}` : ''}`);
        }
      : null,
    [entity, orgId, canView, isAdmin],
  );

  if (!user) return null;
  if (!canView) return <ErrorNote error="The audit log is only available to organization admins." />;

  const orgName = (id: string | null) => (id ? (orgs.data?.find((o) => o.id === id)?.name ?? id) : 'Platform');

  function applyFilter(e: FormEvent) {
    e.preventDefault();
    setEntity(entityDraft.trim());
  }

  const columns: Column<AuditEventDto>[] = [
    { key: 'time', header: 'Time', className: 'whitespace-nowrap', render: (e) => fmtDateTime(e.createdAt) },
    {
      key: 'actor',
      header: 'Actor',
      render: (e) => e.actorName ?? (e.actorUserId ? e.actorUserId : <span className="text-slate-400">system</span>),
    },
    ...(isAdmin ? [{ key: 'org', header: 'Organization', render: (e: AuditEventDto) => orgName(e.orgId) }] : []),
    { key: 'action', header: 'Action', render: (e) => <code className="text-xs text-slate-800">{e.action}</code> },
    { key: 'entity', header: 'Entity', render: (e) => <Badge>{e.entity}</Badge> },
    {
      key: 'entityId',
      header: 'Entity ID',
      render: (e) => <code className="break-all text-xs text-slate-500">{e.entityId}</code>,
    },
    { key: 'meta', header: 'Details', render: (e) => <MetaBlock meta={e.meta} /> },
  ];

  return (
    <div>
      <PageHeader title="Audit log" subtitle="Every state change in the platform, newest first (latest 100 events)." />

      <form onSubmit={applyFilter} className="mb-4 flex flex-wrap items-center gap-3">
        <div className="w-60">
          <Input
            aria-label="Filter by entity"
            placeholder="Entity, e.g. Invoice"
            value={entityDraft}
            onChange={(e) => setEntityDraft(e.target.value)}
          />
        </div>
        {isAdmin && (
          <div className="w-56">
            <Select aria-label="Filter by organization" value={orgId} onChange={(e) => setOrgId(e.target.value)}>
              <option value="">All organizations</option>
              {(orgs.data ?? []).map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </Select>
          </div>
        )}
        <Button type="submit" variant="secondary">
          Apply
        </Button>
        {(entity || orgId) && (
          <Button
            variant="ghost"
            onClick={() => {
              setEntityDraft('');
              setEntity('');
              setOrgId('');
            }}
          >
            Clear filters
          </Button>
        )}
      </form>

      <ErrorNote error={orgs.error} />
      {events.loading ? (
        <Spinner />
      ) : events.error ? (
        <ErrorNote error={events.error} />
      ) : (
        <Table
          columns={columns}
          rows={events.data ?? []}
          rowKey={(e) => e.id}
          empty={entity || orgId ? 'No events match these filters.' : 'No audit events yet.'}
        />
      )}
    </div>
  );
}
