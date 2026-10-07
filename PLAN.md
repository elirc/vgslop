# Strata — Global Employment (EOR) Platform

A clone of a Velocity Global / Pebl-style Employer-of-Record platform. Clients hire
workers in countries where they have no legal entity; the platform acts as legal
employer: onboarding, compliance documents, payroll, time off, expenses, and
client invoicing.

## Stack

- **Monorepo**: npm workspaces — `shared/`, `server/`, `web/`
- **Server**: Node 22, Express 5, TypeScript, Prisma, PostgreSQL, zod, JWT (jsonwebtoken), bcryptjs
- **Web**: React 19, Vite, TypeScript, react-router v7, zustand, Tailwind CSS v4 (@tailwindcss/vite)
- **Tests**: vitest + supertest (server; 96 cases in 13 files as built), vitest + @testing-library/react (web; configured, no test files yet)
- **DBs**: `strata_dev` (runtime), `strata_test` (server integration tests) on `localhost:5432`, user `postgres`

## Roles / RBAC

- `ADMIN` — platform operator; sees all orgs, verifies documents, processes payroll, manages invoices.
- `CLIENT_ADMIN` — belongs to one organization; manages its workers, contracts, approvals, sees invoices.
- `WORKER` — linked to a Worker record; sees own contract/payslips, requests time off / expenses, uploads docs.

Rules: every org-scoped query MUST filter by `orgId` unless role is ADMIN. Workers only read/write own records.

## Domain flows (the product)

1. **Quote**: client picks country + gross salary → engine computes employer burden
   (country `employerBurdenPct`), platform fee (`platformFeeMonthly * 12`), total annual cost. Saved.
2. **Hire**: create Worker (status ONBOARDING) → create Contract (DRAFT) → send (SENT) → worker signs (SIGNED)
   → activate (ACTIVE; worker becomes ACTIVE). Validation against country rules: probation ≤ `probationMaxMonths`,
   PTO ≥ `minAnnualLeaveDays`, notice ≥ `noticePeriodDays`.
3. **Compliance**: required documents per worker (PASSPORT, ID, TAX_FORM, BANK_DETAILS, VISA if non-national).
   Worker submits → ADMIN verifies. Expiring docs surface on dashboards. *As built:* contract activation does not
   check document status (`server/src/modules/contracts/router.ts:247-270`), so compliance is informational, not a gate.
4. **Payroll**: ADMIN (or CLIENT_ADMIN draft) creates a payroll run for org+country+period → payslips generated
   from ACTIVE contracts (monthly gross = salary/12, employer burden, flat 20% tax, net). *As built:* no country-specific
   deductions exist; the flat 20% in `server/src/modules/payroll/service.ts:8` is the only deduction.
   DRAFT → PENDING_APPROVAL (client approves) → APPROVED → PROCESSED (admin). Approved expense claims in period
   get reimbursed on the payslip.
5. **Time off / Expenses**: worker requests, CLIENT_ADMIN approves/denies. Approved time off counts against contract PTO.
6. **Invoicing**: from a PROCESSED payroll run, generate client invoice: payroll cost + employer burden + platform fees
   + reimbursed expenses, in USD (simple FX: store source totals, 1:1 for v1 with per-country fx rate on Country).
7. **Audit**: every mutating action appends an AuditEvent (who, action, entity, meta).
8. **Dashboard**: org metrics — headcount by country/status, pending approvals, upcoming payroll, expiring docs, invoice totals.

## API surface (all under /api; JSON; Authorization: Bearer <jwt>)

- `POST /auth/register-org` {orgName, legalName?, countryCode, name, email, password} → creates org + CLIENT_ADMIN, returns {token, user}
- `POST /auth/login` {email, password} → {token, user}; `GET /auth/me`
- `GET /countries` (public); ADMIN `PATCH /countries/:code` (no POST was built; countries come from the seed)
- `GET /orgs` (ADMIN: all; CLIENT_ADMIN: own), `POST /orgs` and `PATCH /orgs/:id` (ADMIN), `GET /orgs/:id`
- `POST /quotes` {countryCode, grossAnnualSalary} → computed quote (saved); `GET /quotes`
- `GET/POST /workers`, `GET/PATCH /workers/:id`; `GET/POST /workers/:id/documents`, `POST /documents/:id/submit`, `POST /documents/:id/verify` (ADMIN)
- `GET/POST /contracts`, `GET /contracts/:id`, `POST /contracts/:id/send|sign|activate|terminate`
- `GET/POST /payroll/runs`, `GET /payroll/runs/:id` (with payslips), `POST /payroll/runs/:id/submit|approve|reject|process`, `GET /payslips/mine`
- `GET/POST /timeoff`, `POST /timeoff/:id/approve|deny|cancel`, `GET /timeoff/balance/:workerId`
- `GET/POST /expenses`, `POST /expenses/:id/approve|reject`
- `GET /invoices`, `POST /invoices/generate` {payrollRunId} (ADMIN), `GET /invoices/:id`, `POST /invoices/:id/issue` (ADMIN), `POST /invoices/:id/pay` (ADMIN or CLIENT_ADMIN)
- `GET /dashboard`, `GET /audit`

Conventions: zod-validate all bodies (400 on fail); 401 unauthenticated; 403 wrong role/org; 404 not found
(cross-org reads are 404, never 403 — don't leak existence); 409 bad state transition.
Errors: `{ error: { code, message } }` via ApiError + error middleware (already written in `server/src/lib/errors.ts`).

## Module ownership (agents: touch ONLY your files)

- `server/src/modules/<name>/` — one folder per domain: `auth`, `orgs`, `countries`, `quotes`, `workers`,
  `documents`, `contracts`, `payroll`, `timeoff`, `expenses`, `invoices`, `dashboard`, `audit`.
  Each module: `router.ts` (+ `service.ts` if logic is meaty). Registered in `src/app.ts` (pre-written — edit only your line).
- `server/tests/<name>.test.ts` — one file per module, supertest against the app with `strata_test` DB.
- `web/src/pages/<area>/` + `web/src/components/` as assigned per agent brief.

## Non-negotiables

- Do NOT run `npm install`, add dependencies, or touch package.json files — deps are already installed.
- Do NOT edit prisma/schema.prisma (schema is final), db.ts, lib/, middleware/, or another agent's modules.
- Money: Prisma Decimal; serialize with `.toFixed(2)` (strings in DTOs). Dates: ISO strings, date-only `YYYY-MM-DD`.
- Every mutation: append audit event via `audit()` helper; wrap multi-write ops in `prisma.$transaction`.
- Tests must create their own fixtures (unique emails via suffix) and not truncate shared tables mid-suite.

## Status against this plan (as built)

The plan above was written before the build and is kept as the design record. Where the code differs, the
inline *As built* notes say so. The other differences a reader will notice:

- Payroll runs pay one month per `ACTIVE` contract regardless of the run period or contract `startDate`
  (`server/src/modules/payroll/router.ts:120-149`).
- `GET /payslips/mine` returns payslips from runs in any status (`payroll/router.ts:358-362`).
- Invoice status `OVERDUE` is in the schema and accepted by `/pay`, but nothing ever sets it
  (`server/src/modules/invoices/router.ts:127-129`).
- Country reference data is duplicated between `server/prisma/seed.ts` and `server/tests/global-setup.ts`.

See the README's "Review notes" for the full list with fixes, and "Exercises" for checks you can run.

