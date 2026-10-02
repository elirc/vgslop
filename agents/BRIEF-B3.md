# Agent B3 — Time Off, Expenses, Invoices, Dashboard, Audit (backend)

Read `agents/BRIEF-COMMON.md` first. You own EXACTLY these files:

- `server/src/modules/timeoff/router.ts`
- `server/src/modules/expenses/router.ts`
- `server/src/modules/invoices/router.ts` (+ optional `service.ts`)
- `server/src/modules/dashboard/router.ts`
- `server/src/modules/audit/router.ts`
- `server/tests/timeoff.test.ts`, `server/tests/expenses.test.ts`, `server/tests/invoices.test.ts`,
  `server/tests/dashboard.test.ts`, `server/tests/audit.test.ts`

NOTE: payroll/contracts modules are being built in parallel — do NOT import from them.
In tests, create payroll runs / contracts / payslips DIRECTLY via prisma (helpers export prisma).

## timeoff (`/api/timeoff`)

- `POST /` — WORKER (self): {type, startDate, endDate, note?}. days = inclusive weekday count
  (skip Sat/Sun). endDate ≥ startDate (400). For VACATION: remaining balance must cover it (409 `insufficient_balance`).
  Balance = ptoDays on the worker's ACTIVE contract (no active contract → 409 `no_active_contract` for VACATION;
  other types allowed) minus APPROVED VACATION days in the same calendar year as startDate. Status PENDING. Audit.
- `GET /` — CLIENT_ADMIN/ADMIN: org-scoped (include workerName, filter `?status=`); WORKER: own only.
- `POST /:id/approve` / `POST /:id/deny` — CLIENT_ADMIN/ADMIN, org-scoped: PENDING→APPROVED/DENIED,
  set decidedById/decidedAt. 409 otherwise. Audit.
- `POST /:id/cancel` — WORKER (own): PENDING→CANCELLED. Audit.
- `GET /balance/:workerId` — TimeOffBalanceDto. Org-scoped; WORKER self only.

## expenses (`/api/expenses`)

- `POST /` — WORKER (self): {category, description, amount>0, receiptName?}. Currency = worker's
  country currency. PENDING. Audit.
- `GET /` — CLIENT_ADMIN/ADMIN org-scoped (workerName, `?status=`); WORKER own.
- `POST /:id/approve` / `POST /:id/reject` — CLIENT_ADMIN/ADMIN, org-scoped: PENDING→APPROVED/REJECTED,
  decidedById/decidedAt. 409 otherwise. Audit. (REIMBURSED is set by payroll — treat as terminal here.)

## invoices (`/api/invoices`)

- `POST /generate` — ADMIN only: {payrollRunId}. Run must be PROCESSED (409) and not already
  invoiced (409 `already_invoiced`). Build in a transaction:
  - lines (all USD, converted via country.fxToUsd, 2dp):
    PAYROLL "Salaries (N workers)" = totalGross * fx
    EMPLOYER_COST "Statutory employer costs" = totalEmployerCost * fx
    EXPENSE "Reimbursed expenses" = sum(payslip.reimbursements) * fx (omit line if 0)
    PLATFORM_FEE "Platform fee (N workers × $M)" = N * country.platformFeeMonthly
  - subtotalUsd = payroll+employerCost+expense lines; feesUsd = fee line; totalUsd = sum.
  - number = `INV-<year>-<zero-padded seq>` (count existing invoices + 1, 4 digits).
  - status DRAFT; periodStart/periodEnd from the run. Audit.
- `GET /` — org-scoped list; `GET /:id` — with lines. WORKER: 403.
- `POST /:id/issue` — ADMIN: DRAFT→ISSUED, issuedAt now, dueDate +30 days. Audit.
- `POST /:id/pay` — ADMIN or CLIENT_ADMIN (own org): ISSUED→PAID, paidAt. Audit.

## dashboard (`/api/dashboard`)

`GET /` — DashboardDto for orgScope(req) (ADMIN with no ?orgId= → platform-wide):
headcount (non-TERMINATED workers; byStatus, byCountry), pendingTimeOff, pendingExpenses,
payrollRunsAwaitingApproval (PENDING_APPROVAL), expiringDocuments (VERIFIED with expiresOn within
60 days), unpaidInvoicesUsd (ISSUED+OVERDUE totals), nextPayrollPeriodEnd (max periodEnd of
non-PROCESSED runs, else null). WORKER gets 403.

## audit (`/api/audit`)

`GET /` — CLIENT_ADMIN: own org; ADMIN: all or ?orgId=. Latest 100, include actorName.
Optional `?entity=` filter. WORKER 403.

## Tests

timeoff: weekday-count math (Fri→Mon = 2 days); balance enforcement (contract ptoDays 5, request 10 → 409;
approve 3 then balance shows remaining); approve/deny guards; worker cancels own PENDING; cross-org 404.
expenses: worker files, client approves; reject flow; worker can't approve own (403); org scoping.
invoices: generate from a hand-built PROCESSED run (create via prisma in test) — assert line math + number
format; non-processed run 409; double-generate 409; issue/pay lifecycle; client sees own org invoices only.
dashboard: counts match hand-built fixtures; worker 403.
audit: actions recorded by other endpoints appear (use timeoff approve as the probe); org scoping.
