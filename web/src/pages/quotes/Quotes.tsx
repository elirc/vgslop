import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { CountryDto, QuoteDto } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  PageHeader,
  Select,
  Spinner,
  Table,
  useApiData,
  type Column,
} from '../../components/ui';
import { Money } from '../../components/f2/Money';
import { OrgPicker } from '../../components/f2/OrgPicker';

function Row({ label, children, emphasis = false }: { label: string; children: ReactNode; emphasis?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-4 py-2 ${emphasis ? 'border-t border-slate-200 pt-3' : ''}`}>
      <dt className={emphasis ? 'font-semibold text-slate-900' : 'text-slate-600'}>{label}</dt>
      <dd className={emphasis ? 'text-lg' : undefined}>{children}</dd>
    </div>
  );
}

function Breakdown({ quote, country }: { quote: QuoteDto; country: CountryDto | undefined }) {
  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          Cost breakdown — {country?.name ?? quote.countryCode}
          <Badge tone="blue">{quote.currency}</Badge>
          <Badge tone="green">USD</Badge>
        </span>
      }
      actions={
        <Link to="/workers" className="text-sm font-medium text-sky-700 hover:underline">
          Hire for this quote →
        </Link>
      }
    >
      <dl className="text-sm">
        <Row label="Gross annual salary">
          <Money amount={quote.grossAnnualSalary} currency={quote.currency} />
        </Row>
        <Row label={`Employer burden${country ? ` (${country.employerBurdenPct}%)` : ''}`}>
          <Money amount={quote.employerBurden} currency={quote.currency} />
        </Row>
        <Row label="Platform fee (annual)">
          <Money amount={quote.platformFeeAnnual} currency="USD" />
        </Row>
        <Row label="Total annual cost (local)" emphasis>
          <Money amount={quote.totalAnnualCost} currency={quote.currency} strong />
        </Row>
        <Row label="Total annual cost (USD)" emphasis>
          <Money amount={quote.totalAnnualCostUsd} currency="USD" strong />
        </Row>
      </dl>
      {country && (
        <p className="mt-3 text-xs text-slate-500">
          FX: 1 {country.currency} = {country.fxToUsd} USD · Platform fee {country.platformFeeMonthly} USD/month
        </p>
      )}
    </Card>
  );
}

export default function Quotes() {
  const { user } = useAuth();
  const role = user?.role;
  const canQuote = role === 'ADMIN' || role === 'CLIENT_ADMIN';
  const isAdmin = role === 'ADMIN';

  const countries = useApiData(() => api.get<CountryDto[]>('/countries'));
  const history = useApiData(canQuote ? () => api.get<QuoteDto[]>('/quotes') : null, [canQuote]);

  const [orgId, setOrgId] = useState('');
  const [countryCode, setCountryCode] = useState('');
  const [gross, setGross] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [result, setResult] = useState<QuoteDto | null>(null);

  if (!canQuote) {
    return <EmptyState title="Quotes are available to employers only." />;
  }

  const countryByCode = new Map((countries.data ?? []).map((c) => [c.code, c]));
  const selected = countryByCode.get(countryCode);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body: Record<string, string> = { countryCode, grossAnnualSalary: gross.trim() };
      if (isAdmin) body.orgId = orgId;
      const q = await api.post<QuoteDto>('/quotes', body);
      setResult(q);
      history.setData([q, ...(history.data ?? [])]);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const columns: Column<QuoteDto>[] = [
    { key: 'date', header: 'Created', render: (q) => new Date(q.createdAt).toLocaleString() },
    { key: 'country', header: 'Country', render: (q) => countryByCode.get(q.countryCode)?.name ?? q.countryCode },
    {
      key: 'gross',
      header: 'Gross salary',
      className: 'text-right',
      render: (q) => <Money amount={q.grossAnnualSalary} currency={q.currency} />,
    },
    {
      key: 'total',
      header: 'Total (local)',
      className: 'text-right',
      render: (q) => <Money amount={q.totalAnnualCost} currency={q.currency} />,
    },
    {
      key: 'usd',
      header: 'Total (USD)',
      className: 'text-right',
      render: (q) => <Money amount={q.totalAnnualCostUsd} currency="USD" strong />,
    },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title="Cost calculator" subtitle="Estimate the fully-loaded annual cost of employing someone abroad." />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="New quote">
          <form className="space-y-4" onSubmit={onSubmit}>
            <OrgPicker enabled={isAdmin} value={orgId} onChange={setOrgId} />
            <Field
              label="Country"
              hint={
                selected
                  ? `Currency ${selected.currency} · employer burden ${selected.employerBurdenPct}%`
                  : countries.error
                    ? 'Could not load countries'
                    : undefined
              }
            >
              <Select required value={countryCode} onChange={(e) => setCountryCode(e.target.value)}>
                <option value="">{countries.loading ? 'Loading…' : 'Select a country'}</option>
                {(countries.data ?? []).map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.name} ({c.currency})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={`Gross annual salary${selected ? ` (${selected.currency})` : ''}`}>
              <Input
                required
                inputMode="decimal"
                pattern="\d+(\.\d{1,2})?"
                placeholder="e.g. 85000"
                value={gross}
                onChange={(e) => setGross(e.target.value)}
              />
            </Field>
            <ErrorNote error={error} />
            <Button type="submit" busy={busy}>
              Calculate
            </Button>
          </form>
        </Card>

        {result ? (
          <Breakdown quote={result} country={countryByCode.get(result.countryCode)} />
        ) : (
          <EmptyState
            title="No quote yet"
            description="Pick a country and salary to see employer burden, platform fee and total cost."
          />
        )}
      </div>

      <Card title="Quote history">
        {history.loading ? (
          <Spinner label="Loading quotes" />
        ) : history.error ? (
          <ErrorNote error={history.error} />
        ) : (
          <Table
            columns={columns}
            rows={history.data ?? []}
            rowKey={(q) => q.id}
            onRowClick={(q) => setResult(q)}
            empty="No quotes yet."
          />
        )}
      </Card>
    </div>
  );
}
