import type { OrgDto } from '@strata/shared';
import { api } from '../../api/client';
import { Field, Select, useApiData } from '../ui';

/** Org select for platform ADMINs (who must send orgId on create). Only fetches when enabled. */
export function OrgPicker({
  enabled,
  value,
  onChange,
}: {
  enabled: boolean;
  value: string;
  onChange: (orgId: string) => void;
}) {
  const orgs = useApiData(enabled ? () => api.get<OrgDto[]>('/orgs') : null, [enabled]);
  if (!enabled) return null;
  return (
    <Field label="Organization" hint={orgs.error ? 'Could not load organizations' : undefined}>
      <Select required value={value} onChange={(e) => onChange(e.target.value)} disabled={orgs.loading}>
        <option value="">{orgs.loading ? 'Loading…' : 'Select an organization'}</option>
        {(orgs.data ?? []).map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </Select>
    </Field>
  );
}
