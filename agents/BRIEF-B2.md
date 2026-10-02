# Agent B2 — Quotes, Contracts & Payroll (backend)

Read `agents/BRIEF-COMMON.md` first. You own EXACTLY these files:

- `server/src/modules/quotes/router.ts` (+ optional `service.ts`)
- `server/src/modules/contracts/router.ts` (+ optional `service.ts`)
- `server/src/modules/payroll/router.ts` + `server/src/modules/payroll/service.ts`
- `server/tests/quotes.test.ts`, `server/tests/contracts.test.ts`, `server/tests/payroll.test.ts`

## quotes (`/api/quotes`)

- `POST /` — ADMIN/CLIENT_ADMIN: {countryCode, grossAnnualSalary} (gross > 0).
  Compute with Decimal:
  - employerBurden = gross * employerBurdenPct / 100
  - platformFeeAnnual = platformFeeMonthly * 12 (USD)
  - totalAnnualCost = gross + burden + (platformFeeAnnual / fxToUsd)  [all local currency]
  - totalAnnualCostUsd = (gross + burden) * fxToUsd + platformFeeAnnual
  Save with createdById = req.auth.sub; CLIENT_ADMIN pinned to own org, ADMIN passes orgId. Returns QuoteDto (201). Audit.
- `GET /` — org-scoped list, newest first.

## contracts (`/api/contracts`)

- `POST /` — ADMIN/CLIENT_ADMIN: {workerId, annualSalary, probationMonths, ptoDays, noticeDays, startDate}.
  Worker must be in scope (else 404) and have NO existing contract in DRAFT/SENT/SIGNED/ACTIVE (409 `active_contract_exists`).
  currency/countryCode come from the worker's country. Validate against country rules (422-style 400 `country_rule`):
  probationMonths ≤ probationMaxMonths, ptoDays ≥ minAnnualLeaveDays, noticeDays ≥ noticePeriodDays. Status DRAFT. Audit.
- `GET /` — org-scoped; filter `?status=`, `?workerId=`. WORKER: only own contracts.
- `GET /:id` — org-scoped / worker-self (else 404).
- `POST /:id/send` — ADMIN/CLIENT_ADMIN: DRAFT→SENT (else 409). Audit.
- `POST /:id/sign` — WORKER (own contract) or ADMIN: SENT→SIGNED, set signedAt. Audit.
- `POST /:id/activate` — ADMIN/CLIENT_ADMIN: SIGNED→ACTIVE; in the SAME transaction set the
  worker's status to ACTIVE (from ONBOARDING). Audit.
- `POST /:id/terminate` — ADMIN/CLIENT_ADMIN: {reason} ACTIVE→TERMINATED, set terminatedAt +
  endDate (today), and set worker status to OFFBOARDING. Audit.

## payroll (`/api/payroll/runs` + `/api/payslips/mine` — mounted at `/api`)

Put calculation logic in `service.ts` (pure, unit-testable).

- `POST /payroll/runs` — ADMIN/CLIENT_ADMIN: {countryCode, periodStart, periodEnd} (+orgId for ADMIN).
  409 `duplicate_period` if a run for (org, country, periodStart, periodEnd) exists (unique constraint).
  400 if no ACTIVE contracts for that org+country. Creates run (DRAFT) + one payslip per ACTIVE contract:
  - gross = annualSalary / 12
  - employerCost = gross * country.employerBurdenPct / 100
  - deductions = gross * 20% (flat income tax v1)
  - reimbursements = sum of APPROVED expense claims for that worker in [periodStart, periodEnd]
    (match on claim createdAt date); mark those claims REIMBURSED + reimbursedInPayslipId in the same transaction.
  - net = gross - deductions + reimbursements
  - lines: EARNING "Base salary", EMPLOYER_COST "Employer burden (X%)", DEDUCTION "Income tax (20%)",
    REIMBURSEMENT per expense ("Expense: <description>").
  Run totals = sums over payslips. All Decimal, rounded to 2dp per payslip component. Audit.
- `GET /payroll/runs` — org-scoped list (PayrollRunDto, payslipCount, no payslips array).
- `GET /payroll/runs/:id` — org-scoped; include payslips with workerName.
- `POST /payroll/runs/:id/submit` — CLIENT_ADMIN/ADMIN: DRAFT→PENDING_APPROVAL. Audit.
- `POST /payroll/runs/:id/approve` — CLIENT_ADMIN/ADMIN: PENDING_APPROVAL→APPROVED. Audit.
- `POST /payroll/runs/:id/reject` — CLIENT_ADMIN/ADMIN: {reason} PENDING_APPROVAL→REJECTED (rejectedReason). Audit.
- `POST /payroll/runs/:id/process` — ADMIN only: APPROVED→PROCESSED, set processedAt. Audit.
- `GET /payslips/mine` — WORKER: own payslips (include periodStart/periodEnd from the run), newest first.

## Tests

quotes: DEU math exact (e.g. 100000 EUR gross → burden 21500.00, fee 7788.00 USD, check both totals
against hand-computed values with fx 1.08); negative gross 400; org scoping.
contracts: full lifecycle DRAFT→SENT→SIGNED→ACTIVE (worker becomes ACTIVE); country-rule violations 400;
double-contract 409; worker signs own but cannot send; terminate sets worker OFFBOARDING; invalid transition 409.
payroll: run creation math (use a worker with known salary; assert gross/deductions/net strings);
approved expense gets reimbursed exactly once (claim flips to REIMBURSED, second run can't re-claim it);
duplicate period 409; lifecycle guards (process before approve = 409; process requires ADMIN);
payslips/mine returns only own.
