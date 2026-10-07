# Strata — Global Employment (EOR) Platform

A Velocity Global / Pebl-style Employer-of-Record platform: clients hire workers in
countries where they have no entity; the platform handles onboarding, compliance,
payroll, time off, expenses, and client invoicing.

**Stack:** TypeScript end to end — Express 5 + Prisma + PostgreSQL on the server,
React 19 + Vite + Tailwind 4 on the web, shared DTO types in `shared/`.

## Prerequisites

- Node 22+, PostgreSQL running on `localhost:5432` with user/password `postgres/postgres`

## Setup

```bash
npm install
npm run prisma:generate -w server
npm run db:push -w server     # create schema in strata_dev
npm run db:seed -w server     # demo data + logins
```

`server/.env` is committed with development values (`DATABASE_URL` for `strata_dev`, a dev
`JWT_SECRET`, `PORT=4000`). `server/src/config.ts:1-5` falls back to the same values when a
variable is missing, so a production deploy without `JWT_SECRET` would sign tokens with the
public string `strata-dev-secret-not-for-prod`. Set real values outside development.

## Run

```bash
npm run dev:server   # API on http://localhost:4000
npm run dev:web      # UI on http://localhost:5173 (proxies /api)
```

Demo logins: `admin@strata.dev/admin123` (platform), `client@acme.dev/client123`
(client admin, Acme Robotics), `worker@acme.dev/worker123` (worker, linked to Lena Vogel in
Germany). The seed (`server/prisma/seed.ts`) also creates six countries (USA, DEU, GBR, PHL,
IND, CAN) and four Acme workers with salaries in local currency.

## Test

```bash
npm run test -w server   # 96 supertest/vitest cases against the strata_test database
```

The server suite (`server/tests/*.test.ts`, 13 files) pushes the schema into a separate
`strata_test` database and seeds countries before running (`server/tests/global-setup.ts:5-29`);
files run serially because they share that database (`server/vitest.config.ts`). The web
workspace has a test runner configured (`web/vite.config.ts`, jsdom + Testing Library setup) but
no test files yet, so `npm test` at the root, which runs the server suite and then the web
suite, ends with Vitest's "No test files found" failure on the web side unless you add a test or
`passWithNoTests`.

See `PLAN.md` for the architecture, domain flows, API surface, and module layout.

## How the code is organized

```
shared/src/index.ts           DTO types and enums shared by server and web
server/src/app.ts             Express app: JSON body (2 MB), /api/health, one router per module
server/src/lib/               auth (bcrypt + JWT), errors (ApiError + middleware), audit, serialize
server/src/middleware/auth.ts requireAuth, requireRole, orgScope
server/src/modules/<name>/    router.ts (+ service.ts for payroll, invoices, workers)
server/prisma/schema.prisma   data model; money is Decimal, dates are @db.Date where date-only
web/src/pages/<area>/         one page per feature; web/src/api/client.ts wraps fetch
```

### A request, end to end

`POST /api/payroll/runs` as a client admin:

1. `server/src/app.ts:35` mounts the payroll router under `/api` behind `requireAuth`, which
   reads `Authorization: Bearer <jwt>` and puts the verified payload on `req.auth`
   (`server/src/middleware/auth.ts:14-23`).
2. `requireRole('ADMIN', 'CLIENT_ADMIN')` checks the role from the token
   (`server/src/modules/payroll/router.ts:90`, `middleware/auth.ts:25-31`).
3. The body is parsed with Zod; a `ZodError` becomes a 400 `validation` error in
   `server/src/lib/errors.ts:35-38`. Dates must be `YYYY-MM-DD` and the period must not be
   inverted (`payroll/router.ts:61-73`).
4. A client admin is pinned to the organization in their token; a platform admin must name one
   (`payroll/router.ts:95-104`).
5. Inside one `prisma.$transaction` the handler loads `ACTIVE` contracts for that country,
   creates the `DRAFT` run, computes one payslip per contract with `computePayslip`, flips the
   worker's approved expense claims to `REIMBURSED` with a guarded `updateMany`, writes totals and
   an audit event (`payroll/router.ts:119-196`).
6. The response is a DTO with money as `"1234.56"` strings (`server/src/lib/serialize.ts:4-6`).

### Roles and tenancy

- The JWT carries `sub`, `role`, `orgId` and `workerId` and lives 7 days
  (`server/src/lib/auth.ts:6-23`). Role and organization are read from the token, not reloaded
  from the database, so a role change or a deleted user keeps working until the token expires.
- `orgScope(req)` (`middleware/auth.ts:37-45`) is the tenant rule for list and read routes: a
  platform admin may pass `?orgId=`, everyone else is pinned to their own organization.
  Cross-tenant reads return 404, not 403 (for example `loadScopedRun`, `payroll/router.ts:83-88`).
- Workers see only their own records (`server/src/modules/workers/service.ts:42-47`).

### State machines

Every transition is a conditional `updateMany` on the expected old status inside a transaction,
followed by an audit event; a lost race returns 409. Examples: payroll
`DRAFT -> PENDING_APPROVAL -> APPROVED -> PROCESSED` or `-> REJECTED`
(`payroll/router.ts:251-349`), contracts `DRAFT -> SENT -> SIGNED -> ACTIVE -> TERMINATED`
(`server/src/modules/contracts/router.ts:196-301`), invoices `DRAFT -> ISSUED -> PAID`
(`server/src/modules/invoices/router.ts:88-153`). This is the strongest pattern in the codebase.

### Money

- Payslip (`server/src/modules/payroll/service.ts:34-64`): monthly gross = annual salary / 12,
  employer burden = gross x the country's `employerBurdenPct`, a flat 20% income tax, plus
  reimbursed expenses; every component rounded half-up to 2 decimals from the rounded gross, so
  the lines add up.
- Invoice (`server/src/modules/invoices/service.ts:39-73`): salaries and employer costs converted
  with the country's static `fxToUsd`, reimbursed expenses, and the platform fee
  (`platformFeeMonthly` x worker count) in USD. One invoice per `PROCESSED` run.

## Known limitations (v1)

- A REJECTED payroll run permanently occupies its (org, country, period) slot — the unique
  constraint blocks re-creating that exact period. Workaround: adjust the period by one day.
- Expense reimbursement matches claims by `createdAt` within the payroll period and ignores
  claim currency (assumed to match the worker's country currency).
- FX rates are static per country (`Country.fxToUsd`); invoices are always billed in USD.

## Review notes (found by reading the code; not yet covered by tests)

- **Payroll ignores contract dates and period length.** Every `ACTIVE` contract in the country is
  paid one full month (`annualSalary / 12`) per run, whatever the run's period and whatever the
  contract's `startDate` (`payroll/router.ts:120-149`, `payroll/service.ts:40`).
- **Workers can see unapproved payslips.** `GET /api/payslips/mine` returns payslips from runs in
  any status, including `DRAFT` and `REJECTED` (`payroll/router.ts:358-362`).
- **Any unique violation in payroll creation is reported as a duplicate period.** The catch at
  `payroll/router.ts:197-200` maps every Prisma `P2002`, including the per-run
  `@@unique([payrollRunId, workerId])` on payslips (`server/prisma/schema.prisma:269`), to
  `duplicate_period`. The "one open contract per worker" rule is checked in application code
  only (`contracts/router.ts:113-118`), so two concurrent contract creations can leave a worker
  with two contracts and the next run fails with a misleading message.
- **Activation does not check compliance.** `POST /contracts/:id/activate` sets the worker
  `ACTIVE` without looking at their compliance documents or their current status
  (`contracts/router.ts:247-270`); `canTransition` in `workers/service.ts:57-66` is not used there.
- **Clients can mark their own invoices paid.** `POST /api/invoices/:id/pay` allows
  `CLIENT_ADMIN` (`invoices/router.ts:122`); nothing records a payment.
- **`OVERDUE` is never assigned.** It is accepted as a filter and as a payable status
  (`invoices/router.ts:50`, `:127-129`), but no code sets it.
- **Invoice numbers come from a global count.** `INV-<year>-<count+1>` (`invoices/service.ts:22-30`)
  does not restart per year, and two concurrent generations compute the same number; the loser
  hits the `@unique` on `number` and gets a 500. `Invoice.payrollRunId` is not unique in the
  schema (`schema.prisma:313-334`), so "one invoice per run" also rests on application code.
- **Country reference data is defined twice**, in `server/prisma/seed.ts:9-16` and
  `server/tests/global-setup.ts:17-24`.

## Exercises

1. **Goal:** follow one hire end to end. Create a worker, contract, send, sign, activate, run
   payroll, submit, approve, process, generate the invoice. **Check:** `GET /api/audit` lists
   each step as an event, in order, with your user as the actor.
2. **Goal:** pin the payslip math. **Check:** a unit test of `computePayslip({ annualSalary:
   95000, employerBurdenPct: 21.5 })` expects gross `7916.67`, employer cost `1702.08`, tax
   `1583.33`, net `6333.34`.
3. **Goal:** fix the unapproved-payslip leak. **Check:** a new test in
   `server/tests/payroll.test.ts` shows a worker's `/api/payslips/mine` is empty while the run is
   `DRAFT` and has one row after `PROCESSED`.
4. **Goal:** make "one open contract per worker" a database guarantee. **Check:** a partial
   unique index (raw SQL migration) makes a second concurrent `POST /api/contracts` fail with a
   409 rather than create a row.
