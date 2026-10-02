import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../store/auth';
import { Button } from '../components/ui/Button';
import { ErrorNote } from '../components/ui/ErrorNote';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';

const DEMO_LOGINS = [
  { role: 'Platform admin', email: 'admin@strata.dev', password: 'admin123' },
  { role: 'Client admin', email: 'client@acme.dev', password: 'client123' },
  { role: 'Worker', email: 'worker@acme.dev', password: 'worker123' },
];

export default function Login() {
  const login = useAuth((s) => s.login);
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="text-3xl font-bold text-slate-900">Strata</div>
          <div className="text-sm text-slate-500">Global Employment</div>
        </div>
        <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">Sign in</h1>
          <ErrorNote error={error} />
          <Field label="Email">
            <Input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Button type="submit" busy={busy} className="w-full">
            Sign in
          </Button>
          <p className="text-center text-sm text-slate-500">
            New company?{' '}
            <Link to="/register" className="font-medium text-slate-900 underline">
              Create an account
            </Link>
          </p>
        </form>
        <div className="mt-4 rounded-lg border border-slate-200 bg-white/70 p-4 text-xs text-slate-600">
          <div className="mb-2 font-semibold text-slate-700">Demo logins</div>
          <ul className="space-y-1">
            {DEMO_LOGINS.map((d) => (
              <li key={d.email} className="flex items-center justify-between gap-2">
                <span>
                  {d.role}: <code>{d.email}</code> / <code>{d.password}</code>
                </span>
                <button
                  type="button"
                  className="text-slate-900 underline"
                  onClick={() => {
                    setEmail(d.email);
                    setPassword(d.password);
                  }}
                >
                  Use
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
