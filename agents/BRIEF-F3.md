# Agent F3 — Time Off, Expenses, Invoices, Audit (frontend)

Read `agents/BRIEF-COMMON.md`, then the server routers `timeoff`, `expenses`, `invoices`, `audit`.
Reuse UI primitives from `web/src/components/ui/` (built by F1 — check what exists; if missing,
create under `web/src/components/f3/`). You own EXACTLY:

- `web/src/pages/timeoff/TimeOff.tsx`
- `web/src/pages/expenses/Expenses.tsx`
- `web/src/pages/invoices/Invoices.tsx`, `web/src/pages/invoices/InvoiceDetail.tsx`
- `web/src/pages/audit/AuditLog.tsx`
- `web/src/components/f3/` (your own components)
- Optional tests: `web/tests/f3-*.test.tsx`

All pages are role-aware via `useAuth`:

- **TimeOff**: WORKER view — balance card (GET /timeoff/balance/:workerId using user.workerId),
  "Request time off" form (type select, start/end dates, note), own requests table with Cancel
  on PENDING. CLIENT_ADMIN/ADMIN view — org requests table (worker name, type, dates, days,
  status pill) with Approve/Deny buttons on PENDING and a status filter.
- **Expenses**: WORKER view — "Submit expense" form (category select: Travel/Equipment/Meals/
  Software/Other, description, amount, receipt file name), own claims table. CLIENT_ADMIN/ADMIN —
  org claims table with Approve/Reject on PENDING, status filter. Show REIMBURSED as a green
  terminal state ("paid via payroll").
- **Invoices**: table (number, period, status pill, total USD, due date). ADMIN: "Generate from
  payroll run" modal (select from GET /payroll/runs filtered client-side to PROCESSED), Issue
  button on DRAFT. CLIENT_ADMIN/ADMIN: Pay button on ISSUED. Row → detail.
- **InvoiceDetail**: invoice header (number, org, period, status, dates) + lines table
  (kind badge, description, amount USD) + totals footer (subtotal, fees, total). Buttons as above.
- **AuditLog**: table (time, actor, action, entity, entity id) with entity filter input,
  meta shown as a collapsed <code> block per row.

Verify: `npx tsc --noEmit` from `web/`.
