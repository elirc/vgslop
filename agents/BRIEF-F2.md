# Agent F2 — Quotes, Contracts, Payroll (frontend)

Read `agents/BRIEF-COMMON.md`, then the server routers `quotes`, `contracts`, `payroll`.
Reuse UI primitives from `web/src/components/ui/` (built by F1 — check what exists before
creating; if something is missing, create it under `web/src/components/f2/` instead to avoid
collisions). You own EXACTLY:

- `web/src/pages/quotes/Quotes.tsx`
- `web/src/pages/contracts/Contracts.tsx`, `web/src/pages/contracts/ContractDetail.tsx`
- `web/src/pages/payroll/PayrollRuns.tsx`, `web/src/pages/payroll/PayrollRunDetail.tsx`,
  `web/src/pages/payroll/MyPayslips.tsx`
- `web/src/components/f2/` (your own components)
- Optional tests: `web/tests/f2-*.test.tsx`

## Pages

- **Quotes**: the signature EOR cost calculator. Left: form (country select from GET /countries,
  gross annual salary). On submit POST /quotes → show a breakdown card (gross, employer burden
  with %, platform fee, total local + total USD, currency badges). Below: history table of past
  quotes. "Hire for this quote" link → /workers.
- **Contracts**: table (worker name — fetch workers list to map ids, salary + currency, status
  pill, start date) with ?workerId= filter from query string and status filter. "New contract"
  modal: worker select (workers without active contract), salary, probation months, PTO days,
  notice days, start date; surface country-rule 400s inline.
- **ContractDetail**: full terms + lifecycle action bar by status and role: Send (DRAFT),
  Sign (SENT — WORKER/ADMIN), Activate (SIGNED), Terminate (ACTIVE, with reason prompt modal).
  Status history hint via signedAt/terminatedAt timestamps.
- **PayrollRuns**: table (period, country, status pill, totals, payslip count) + "New run" modal
  (country, period start/end date inputs; ADMIN picks org). Row → detail.
- **PayrollRunDetail**: run header (status, totals), payslips table (worker, gross, employer cost,
  deductions, reimbursements, net), expandable row or side panel showing payslip lines. Action bar:
  Submit for approval (DRAFT), Approve / Reject-with-reason (PENDING_APPROVAL), Process (APPROVED,
  ADMIN only). After process, link "Generate invoice" → /invoices (just a Link).
- **MyPayslips** (WORKER): list own payslips (period, net prominent), click to expand lines.

Money values are strings — display as-is with currency code. Verify: `npx tsc --noEmit` from `web/`.
