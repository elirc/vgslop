import { useState, type FormEvent } from 'react';
import type { ExpenseClaimDto, ExpenseStatus } from '@strata/shared';
import { api } from '../../api/client';
import { useAuth } from '../../store/auth';
import {
  Button,
  ErrorNote,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  Spinner,
  StatusPill,
  Table,
  Textarea,
  useApiData,
  type Column,
} from '../../components/ui';
import { useRowAction } from '../../components/f3/useRowAction';
import { fmtDate, fmtMoney, titleCase } from '../../components/f3/format';

const CATEGORIES = ['Travel', 'Equipment', 'Meals', 'Software', 'Other'] as const;
const STATUSES: ExpenseStatus[] = ['PENDING', 'APPROVED', 'REJECTED', 'REIMBURSED'];

/** REIMBURSED is the green terminal state: the claim was paid out through a processed payroll run. */
function ExpenseStatusCell({ claim }: { claim: ExpenseClaimDto }) {
  return (
    <div className="flex flex-col items-start gap-0.5">
      <StatusPill status={claim.status} />
      {claim.status === 'REIMBURSED' && <span className="text-xs text-emerald-700">paid via payroll</span>}
      {claim.status === 'APPROVED' && <span className="text-xs text-slate-500">next payroll run</span>}
    </div>
  );
}

// ---------------------------------------------------------------- submit modal

interface SubmitModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: (c: ExpenseClaimDto) => void;
}

function SubmitExpenseModal({ open, onClose, onCreated }: SubmitModalProps) {
  const empty = { category: 'Travel', description: '', amount: '', receiptName: '' };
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
      const body: Record<string, string> = {
        category: form.category,
        description: form.description.trim(),
        amount: form.amount.trim(),
      };
      if (form.receiptName.trim()) body.receiptName = form.receiptName.trim();
      const created = await api.post<ExpenseClaimDto>('/expenses', body);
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
      title="Submit expense"
      onClose={close}
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <Button type="submit" form="expense-submit-form" busy={busy}>
            Submit expense
          </Button>
        </>
      }
    >
      <form id="expense-submit-form" onSubmit={onSubmit} className="space-y-4">
        <ErrorNote error={error} />
        <Field label="Category">
          <Select value={form.category} onChange={(e) => set('category')(e.target.value)}>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Description">
          <Textarea
            rows={2}
            required
            maxLength={1000}
            value={form.description}
            onChange={(e) => set('description')(e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Amount" hint="In your local payroll currency.">
            <Input
              required
              inputMode="decimal"
              pattern="^\d+(\.\d{1,2})?$"
              title="A positive amount with at most 2 decimal places"
              placeholder="0.00"
              value={form.amount}
              onChange={(e) => set('amount')(e.target.value)}
            />
          </Field>
          <Field label="Receipt file name (optional)">
            <Input
              maxLength={255}
              placeholder="receipt.pdf"
              value={form.receiptName}
              onChange={(e) => set('receiptName')(e.target.value)}
            />
          </Field>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------- page

export default function Expenses() {
  const user = useAuth((s) => s.user);
  const isWorker = user?.role === 'WORKER';
  const [status, setStatus] = useState<string>(isWorker ? '' : 'PENDING');
  const [submitting, setSubmitting] = useState(false);
  const action = useRowAction();

  const claims = useApiData(
    user ? () => api.get<ExpenseClaimDto[]>(`/expenses${status ? `?status=${status}` : ''}`) : null,
    [status, user?.id],
  );

  if (!user) return null;
  if (isWorker && !user.workerId) return <ErrorNote error="No worker profile is linked to this account." />;

  async function decide(c: ExpenseClaimDto, decision: 'approve' | 'reject') {
    const updated = await action.run(`${c.id}:${decision}`, () =>
      api.post<ExpenseClaimDto>(`/expenses/${c.id}/${decision}`),
    );
    if (updated) {
      const rows = (claims.data ?? []).map((x) => (x.id === updated.id ? updated : x));
      claims.setData(status ? rows.filter((x) => x.status === status) : rows);
    }
  }

  const columns: Column<ExpenseClaimDto>[] = [
    ...(!isWorker
      ? [
          {
            key: 'worker',
            header: 'Worker',
            render: (c: ExpenseClaimDto) => (
              <span className="font-medium text-slate-900">{c.workerName ?? c.workerId}</span>
            ),
          },
        ]
      : []),
    { key: 'date', header: 'Submitted', render: (c) => fmtDate(c.createdAt) },
    { key: 'category', header: 'Category', render: (c) => c.category },
    {
      key: 'description',
      header: 'Description',
      render: (c) => (
        <div>
          <div>{c.description}</div>
          {c.receiptName && <div className="text-xs text-slate-500">Receipt: {c.receiptName}</div>}
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      className: 'text-right whitespace-nowrap',
      render: (c) => fmtMoney(c.amount, c.currency),
    },
    { key: 'status', header: 'Status', render: (c) => <ExpenseStatusCell claim={c} /> },
    ...(!isWorker
      ? [
          {
            key: 'actions',
            header: '',
            className: 'text-right',
            render: (c: ExpenseClaimDto) =>
              c.status === 'PENDING' ? (
                <div className="flex justify-end gap-2">
                  <Button
                    size="sm"
                    busy={action.busyKey === `${c.id}:approve`}
                    disabled={action.busyKey !== null}
                    onClick={() => decide(c, 'approve')}
                  >
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    busy={action.busyKey === `${c.id}:reject`}
                    disabled={action.busyKey !== null}
                    onClick={() => decide(c, 'reject')}
                  >
                    Reject
                  </Button>
                </div>
              ) : null,
          },
        ]
      : []),
  ];

  return (
    <div>
      <PageHeader
        title="Expenses"
        subtitle={
          isWorker
            ? 'Submit expense claims; approved claims are reimbursed in your next payroll run.'
            : 'Review expense claims from your workers. Approved claims are reimbursed via payroll.'
        }
        actions={isWorker ? <Button onClick={() => setSubmitting(true)}>Submit expense</Button> : undefined}
      />

      <div className="mb-4 w-48">
        <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {titleCase(s)}
            </option>
          ))}
        </Select>
      </div>

      <div className="mb-3">
        <ErrorNote error={action.error} />
      </div>
      {claims.loading ? (
        <Spinner />
      ) : claims.error ? (
        <ErrorNote error={claims.error} />
      ) : (
        <Table
          columns={columns}
          rows={claims.data ?? []}
          rowKey={(c) => c.id}
          empty={
            status
              ? `No ${status.toLowerCase()} claims.`
              : isWorker
                ? "You haven't submitted any expenses yet."
                : 'No expense claims yet.'
          }
        />
      )}

      {isWorker && (
        <SubmitExpenseModal
          open={submitting}
          onClose={() => setSubmitting(false)}
          onCreated={(c) => {
            setSubmitting(false);
            if (!status || status === c.status) claims.setData([c, ...(claims.data ?? [])]);
          }}
        />
      )}
    </div>
  );
}
