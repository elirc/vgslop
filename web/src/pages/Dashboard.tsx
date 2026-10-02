import { Link } from 'react-router-dom';
import type { DashboardDto } from '@strata/shared';
import { api } from '../api/client';
import { useAuth } from '../store/auth';
import { Card } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorNote } from '../components/ui/ErrorNote';
import { PageHeader } from '../components/ui/PageHeader';
import { Spinner } from '../components/ui/Spinner';
import { StatCard } from '../components/ui/StatCard';
import { StatusPill } from '../components/ui/StatusPill';
import { useApiData } from '../components/ui/useApiData';

function WorkerHome({ name }: { name: string }) {
  const links = [
    { to: '/payslips', label: 'My payslips', text: 'See your pay history and payslip breakdowns.' },
    { to: '/timeoff', label: 'Time off', text: 'Check your balance and request leave.' },
    { to: '/expenses', label: 'Expenses', text: 'Submit and track expense claims.' },
  ];
  return (
    <div>
      <PageHeader title={`Welcome, ${name.split(' ')[0]}`} subtitle="Everything about your employment in one place." />
      <div className="grid gap-4 sm:grid-cols-3">
        {links.map((l) => (
          <Link
            key={l.to}
            to={l.to}
            className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm transition-colors hover:border-slate-400"
          >
            <div className="font-semibold text-slate-900">{l.label}</div>
            <div className="mt-1 text-sm text-slate-500">{l.text}</div>
          </Link>
        ))}
      </div>
    </div>
  );
}

function OrgDashboard({ isAdmin }: { isAdmin: boolean }) {
  const { data, loading, error } = useApiData(() => api.get<DashboardDto>('/dashboard'));

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorNote error={error ?? 'Could not load dashboard'} />;

  const byCountry = Object.entries(data.headcount.byCountry).sort((a, b) => b[1] - a[1]);
  const byStatus = Object.entries(data.headcount.byStatus);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <StatCard label="Headcount" value={data.headcount.total} hint="Non-terminated workers" />
        <StatCard label="Pending time off" value={data.pendingTimeOff} hint={<Link className="underline" to="/timeoff">Review requests</Link>} />
        <StatCard label="Pending expenses" value={data.pendingExpenses} hint={<Link className="underline" to="/expenses">Review claims</Link>} />
        <StatCard
          label="Runs awaiting approval"
          value={data.payrollRunsAwaitingApproval}
          hint={<Link className="underline" to="/payroll">Open payroll</Link>}
        />
        <StatCard label="Expiring documents" value={data.expiringDocuments} hint="Verified docs expiring within 60 days" />
        <StatCard
          label="Unpaid invoices"
          value={`${data.unpaidInvoicesUsd} USD`}
          hint={<Link className="underline" to="/invoices">View invoices</Link>}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Headcount by country">
          {byCountry.length === 0 ? (
            <EmptyState
              title="No workers yet"
              description={isAdmin ? 'No organization has hired anyone yet.' : 'Add your first worker to get started.'}
              action={
                <Link to="/workers" className="text-sm font-medium text-slate-900 underline">
                  Go to workers
                </Link>
              }
            />
          ) : (
            <ul className="divide-y divide-slate-100">
              {byCountry.map(([code, count]) => (
                <li key={code} className="flex items-center justify-between py-2 text-sm">
                  <span className="font-medium text-slate-700">{code}</span>
                  <span className="text-slate-900">{count}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Workforce & payroll">
          <dl className="space-y-3 text-sm">
            <div className="flex items-center justify-between">
              <dt className="text-slate-500">Next payroll period end</dt>
              <dd className="font-medium text-slate-900">{data.nextPayrollPeriodEnd ?? 'No open runs'}</dd>
            </div>
            {byStatus.map(([status, count]) => (
              <div key={status} className="flex items-center justify-between">
                <dt>
                  <StatusPill status={status} />
                </dt>
                <dd className="font-medium text-slate-900">{count}</dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const user = useAuth((s) => s.user);
  if (!user) return null;
  if (user.role === 'WORKER') return <WorkerHome name={user.name} />;
  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle={user.role === 'ADMIN' ? 'Platform-wide overview' : 'Your organization at a glance'}
      />
      <OrgDashboard isAdmin={user.role === 'ADMIN'} />
    </div>
  );
}
