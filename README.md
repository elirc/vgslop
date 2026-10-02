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

## Run

```bash
npm run dev:server   # API on http://localhost:4000
npm run dev:web      # UI on http://localhost:5173 (proxies /api)
```

Demo logins: `admin@strata.dev/admin123` (platform), `client@acme.dev/client123`
(client admin, Acme Robotics), `worker@acme.dev/worker123` (worker).

## Test

```bash
npm test             # server (supertest vs strata_test DB) + web suites
```

See `PLAN.md` for the architecture, domain flows, API surface, and module layout.

## Known limitations (v1)

- A REJECTED payroll run permanently occupies its (org, country, period) slot — the unique
  constraint blocks re-creating that exact period. Workaround: adjust the period by one day.
- Expense reimbursement matches claims by `createdAt` within the payroll period and ignores
  claim currency (assumed to match the worker's country currency).
- FX rates are static per country (`Country.fxToUsd`); invoices are always billed in USD.
