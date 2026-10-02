import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { CountryDto } from '@strata/shared';
import { api } from '../api/client';
import { useAuth } from '../store/auth';
import { Button } from '../components/ui/Button';
import { ErrorNote } from '../components/ui/ErrorNote';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { Select } from '../components/ui/Select';
import { useApiData } from '../components/ui/useApiData';

export default function Register() {
  const registerOrg = useAuth((s) => s.registerOrg);
  const navigate = useNavigate();
  const countries = useApiData(() => api.get<CountryDto[]>('/countries'));
  const [form, setForm] = useState({
    orgName: '',
    legalName: '',
    countryCode: '',
    name: '',
    email: '',
    password: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.countryCode) {
      setError('Please choose a headquarters country');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await registerOrg({
        orgName: form.orgName.trim(),
        legalName: form.legalName.trim() || form.orgName.trim(),
        countryCode: form.countryCode,
        name: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
      });
      navigate('/', { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="text-3xl font-bold text-slate-900">Strata</div>
          <div className="text-sm text-slate-500">Hire anyone, anywhere</div>
        </div>
        <form onSubmit={onSubmit} className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
          <h1 className="text-lg font-semibold text-slate-900">Create your company account</h1>
          <ErrorNote error={error} />
          <ErrorNote error={countries.error} />
          <Field label="Company name">
            <Input required value={form.orgName} onChange={(e) => set('orgName')(e.target.value)} />
          </Field>
          <Field label="Legal name" hint="Defaults to the company name if left blank.">
            <Input value={form.legalName} onChange={(e) => set('legalName')(e.target.value)} />
          </Field>
          <Field label="Headquarters country">
            <Select
              required
              value={form.countryCode}
              disabled={countries.loading}
              onChange={(e) => set('countryCode')(e.target.value)}
            >
              <option value="">{countries.loading ? 'Loading countries…' : 'Select a country'}</option>
              {(countries.data ?? []).map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code})
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Your name">
            <Input required value={form.name} onChange={(e) => set('name')(e.target.value)} />
          </Field>
          <Field label="Work email">
            <Input
              type="email"
              autoComplete="email"
              required
              value={form.email}
              onChange={(e) => set('email')(e.target.value)}
            />
          </Field>
          <Field label="Password" hint="At least 8 characters.">
            <Input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={form.password}
              onChange={(e) => set('password')(e.target.value)}
            />
          </Field>
          <Button type="submit" busy={busy} className="w-full">
            Create account
          </Button>
          <p className="text-center text-sm text-slate-500">
            Already have an account?{' '}
            <Link to="/login" className="font-medium text-slate-900 underline">
              Sign in
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}
