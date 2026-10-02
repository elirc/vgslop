import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../store/auth';

const linkCls = ({ isActive }: { isActive: boolean }) =>
  `block rounded px-3 py-2 text-sm font-medium ${
    isActive ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
  }`;

export function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  if (!user) return null;
  const isAdmin = user.role === 'ADMIN';
  const isClient = user.role === 'CLIENT_ADMIN';
  const isWorker = user.role === 'WORKER';

  return (
    <div className="flex min-h-screen">
      <aside className="flex w-56 flex-col bg-slate-900 p-4">
        <div className="mb-6 px-2">
          <div className="text-lg font-bold text-white">Strata</div>
          <div className="text-xs text-slate-400">Global Employment</div>
        </div>
        <nav className="flex-1 space-y-1">
          <NavLink to="/" end className={linkCls}>Dashboard</NavLink>
          {(isAdmin || isClient) && (
            <>
              <NavLink to="/quotes" className={linkCls}>Quotes</NavLink>
              <NavLink to="/workers" className={linkCls}>Workers</NavLink>
              <NavLink to="/contracts" className={linkCls}>Contracts</NavLink>
              <NavLink to="/payroll" className={linkCls}>Payroll</NavLink>
              <NavLink to="/invoices" className={linkCls}>Invoices</NavLink>
            </>
          )}
          {(isAdmin || isClient) && (
            <>
              <NavLink to="/timeoff" className={linkCls}>Time Off</NavLink>
              <NavLink to="/expenses" className={linkCls}>Expenses</NavLink>
              <NavLink to="/audit" className={linkCls}>Audit Log</NavLink>
            </>
          )}
          {isWorker && (
            <>
              <NavLink to="/payslips" className={linkCls}>My Payslips</NavLink>
              <NavLink to="/timeoff" className={linkCls}>Time Off</NavLink>
              <NavLink to="/expenses" className={linkCls}>Expenses</NavLink>
            </>
          )}
          {isAdmin && (
            <>
              <NavLink to="/admin/orgs" className={linkCls}>Organizations</NavLink>
              <NavLink to="/admin/countries" className={linkCls}>Countries</NavLink>
            </>
          )}
        </nav>
        <div className="mt-4 border-t border-slate-700 pt-3 text-sm text-slate-300">
          <div className="truncate px-2 font-medium">{user.name}</div>
          <div className="truncate px-2 text-xs text-slate-500">{user.role}</div>
          <button
            onClick={logout}
            className="mt-2 w-full rounded px-3 py-1.5 text-left text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            Sign out
          </button>
        </div>
      </aside>
      <main className="flex-1 overflow-x-auto p-8">{children}</main>
    </div>
  );
}
