import { useState } from 'react';
import type { CountryDto } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import { Button } from '../../components/ui/Button';
import { ErrorNote } from '../../components/ui/ErrorNote';
import { Input } from '../../components/ui/Input';
import { PageHeader } from '../../components/ui/PageHeader';
import { Spinner } from '../../components/ui/Spinner';
import { Table, type Column } from '../../components/ui/Table';
import { useApiData } from '../../components/ui/useApiData';

interface Draft {
  employerBurdenPct: string;
  platformFeeMonthly: string;
  fxToUsd: string;
  minAnnualLeaveDays: string;
  probationMaxMonths: string;
  noticePeriodDays: string;
}

const DECIMAL_RE = /^\d+(\.\d+)?$/;
const INT_RE = /^\d+$/;

function toDraft(c: CountryDto): Draft {
  return {
    employerBurdenPct: c.employerBurdenPct,
    platformFeeMonthly: c.platformFeeMonthly,
    fxToUsd: c.fxToUsd,
    minAnnualLeaveDays: String(c.minAnnualLeaveDays),
    probationMaxMonths: String(c.probationMaxMonths),
    noticePeriodDays: String(c.noticePeriodDays),
  };
}

/** Build a PATCH body with only changed fields; returns an error string on invalid input. */
function buildPatch(c: CountryDto, d: Draft): Record<string, string | number> | string {
  const body: Record<string, string | number> = {};
  const decimals: [keyof Draft, string][] = [
    ['employerBurdenPct', 'Burden %'],
    ['platformFeeMonthly', 'Platform fee'],
    ['fxToUsd', 'FX rate'],
  ];
  for (const [k, label] of decimals) {
    const v = d[k].trim();
    if (!DECIMAL_RE.test(v)) return `${label} must be a non-negative decimal`;
    if (Number(v) !== Number(c[k as keyof CountryDto])) body[k] = v;
  }
  if (body.employerBurdenPct !== undefined && Number(body.employerBurdenPct) > 100) return 'Burden % must be <= 100';
  if (body.fxToUsd !== undefined && Number(body.fxToUsd) <= 0) return 'FX rate must be positive';
  const ints: [keyof Draft, string][] = [
    ['minAnnualLeaveDays', 'Leave days'],
    ['probationMaxMonths', 'Probation months'],
    ['noticePeriodDays', 'Notice days'],
  ];
  for (const [k, label] of ints) {
    const v = d[k].trim();
    if (!INT_RE.test(v)) return `${label} must be a whole number`;
    if (Number(v) !== c[k as keyof CountryDto]) body[k] = Number(v);
  }
  return body;
}

export default function AdminCountries() {
  const user = useAuth((s) => s.user);
  const isAdmin = user?.role === 'ADMIN';
  const countries = useApiData(() => api.get<CountryDto[]>('/countries'));
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  if (!isAdmin) return <ErrorNote error="Platform administrators only." />;

  function startEdit(c: CountryDto) {
    setEditing(c.code);
    setDraft(toDraft(c));
    setError(null);
  }

  function cancel() {
    setEditing(null);
    setDraft(null);
    setError(null);
  }

  async function save(c: CountryDto) {
    if (!draft) return;
    const body = buildPatch(c, draft);
    if (typeof body === 'string') {
      setError(body);
      return;
    }
    if (Object.keys(body).length === 0) {
      cancel();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await api.patch<CountryDto>(`/countries/${c.code}`, body);
      countries.setData((countries.data ?? []).map((x) => (x.code === updated.code ? updated : x)));
      cancel();
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  }

  const editCell = (c: CountryDto, k: keyof Draft, display: string, width = 'w-24') =>
    editing === c.code && draft ? (
      <Input
        aria-label={`${c.code} ${k}`}
        inputMode="decimal"
        className={`${width} px-2 py-1`}
        value={draft[k]}
        onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
      />
    ) : (
      display
    );

  const columns: Column<CountryDto>[] = [
    {
      key: 'name',
      header: 'Country',
      render: (c) => (
        <div>
          <div className="font-medium text-slate-900">{c.name}</div>
          <div className="text-xs text-slate-500">
            {c.code} · {c.currency}
          </div>
        </div>
      ),
    },
    { key: 'burden', header: 'Burden %', render: (c) => editCell(c, 'employerBurdenPct', `${c.employerBurdenPct}%`, 'w-20') },
    {
      key: 'fee',
      header: 'Fee / month',
      render: (c) => editCell(c, 'platformFeeMonthly', `${c.platformFeeMonthly} USD`),
    },
    {
      key: 'fx',
      header: 'FX to USD',
      render: (c) => editCell(c, 'fxToUsd', `1 ${c.currency} = ${c.fxToUsd} USD`, 'w-28'),
    },
    { key: 'leave', header: 'Min leave (days)', render: (c) => editCell(c, 'minAnnualLeaveDays', String(c.minAnnualLeaveDays), 'w-16') },
    { key: 'probation', header: 'Probation (mo)', render: (c) => editCell(c, 'probationMaxMonths', String(c.probationMaxMonths), 'w-16') },
    { key: 'notice', header: 'Notice (days)', render: (c) => editCell(c, 'noticePeriodDays', String(c.noticePeriodDays), 'w-16') },
    {
      key: 'actions',
      header: '',
      className: 'text-right whitespace-nowrap',
      render: (c) =>
        editing === c.code ? (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" onClick={cancel} disabled={saving}>
              Cancel
            </Button>
            <Button size="sm" busy={saving} onClick={() => void save(c)}>
              Save
            </Button>
          </div>
        ) : (
          <Button size="sm" variant="secondary" disabled={editing !== null} onClick={() => startEdit(c)}>
            Edit
          </Button>
        ),
    },
  ];

  return (
    <div>
      <PageHeader title="Countries" subtitle="Employment rules and pricing per supported country." />
      <div className="space-y-3">
        <ErrorNote error={error} />
        {countries.loading ? (
          <Spinner />
        ) : countries.error ? (
          <ErrorNote error={countries.error} />
        ) : (
          <Table columns={columns} rows={countries.data ?? []} rowKey={(c) => c.code} empty="No countries configured." />
        )}
      </div>
    </div>
  );
}
