import { useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './store/auth';
import { Layout } from './components/Layout';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import Workers from './pages/workers/Workers';
import WorkerDetail from './pages/workers/WorkerDetail';
import Contracts from './pages/contracts/Contracts';
import ContractDetail from './pages/contracts/ContractDetail';
import Quotes from './pages/quotes/Quotes';
import PayrollRuns from './pages/payroll/PayrollRuns';
import PayrollRunDetail from './pages/payroll/PayrollRunDetail';
import MyPayslips from './pages/payroll/MyPayslips';
import TimeOff from './pages/timeoff/TimeOff';
import Expenses from './pages/expenses/Expenses';
import Invoices from './pages/invoices/Invoices';
import InvoiceDetail from './pages/invoices/InvoiceDetail';
import AuditLog from './pages/audit/AuditLog';
import AdminOrgs from './pages/admin/AdminOrgs';
import AdminCountries from './pages/admin/AdminCountries';

export default function App() {
  const { user, loading, loadMe } = useAuth();

  useEffect(() => {
    void loadMe();
  }, [loadMe]);

  if (loading) {
    return <div className="flex h-screen items-center justify-center text-slate-500">Loading…</div>;
  }

  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Dashboard />} />
        <Route path="/workers" element={<Workers />} />
        <Route path="/workers/:id" element={<WorkerDetail />} />
        <Route path="/contracts" element={<Contracts />} />
        <Route path="/contracts/:id" element={<ContractDetail />} />
        <Route path="/quotes" element={<Quotes />} />
        <Route path="/payroll" element={<PayrollRuns />} />
        <Route path="/payroll/:id" element={<PayrollRunDetail />} />
        <Route path="/payslips" element={<MyPayslips />} />
        <Route path="/timeoff" element={<TimeOff />} />
        <Route path="/expenses" element={<Expenses />} />
        <Route path="/invoices" element={<Invoices />} />
        <Route path="/invoices/:id" element={<InvoiceDetail />} />
        <Route path="/audit" element={<AuditLog />} />
        <Route path="/admin/orgs" element={<AdminOrgs />} />
        <Route path="/admin/countries" element={<AdminCountries />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
