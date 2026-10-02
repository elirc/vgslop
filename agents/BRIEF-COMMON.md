# Common brief — all build agents

You are building one slice of **Strata**, an Employer-of-Record platform. Read these first:

1. `PLAN.md` — product, API surface, conventions, non-negotiables
2. `shared/src/index.ts` — the DTO contract (your responses MUST match these shapes)
3. `server/prisma/schema.prisma` — the data model (FINAL — do not edit)
4. `server/src/lib/` + `server/src/middleware/auth.ts` — ApiError, audit(), serialize helpers (money/dateOnly/parseDateOnly/iso), requireAuth/requireRole/orgScope
5. `server/src/modules/auth/router.ts` — reference implementation style
6. `server/tests/helpers.ts` + `server/tests/auth.test.ts` — test style and fixtures

## Hard rules

- Touch ONLY the files listed in your brief. Never edit package.json, schema.prisma,
  app.ts, db.ts, lib/, middleware/, tests/helpers.ts, or another agent's modules/pages.
- NEVER run `npm install` or add dependencies. Everything you need is installed.
  If something seems missing, STOP and report it instead of installing.
- Router pattern: wrap every handler body in try/catch with `next(err)` (Express 5 + async).
  Validate bodies with zod schemas (`schema.parse` — ZodError auto-maps to 400).
- Org scoping: use `orgScope(req)` for list/read; cross-org access = 404 (never 403).
  WORKER role: may only see/act on records where `workerId === req.auth.workerId`.
- Money: Prisma.Decimal math only (`new Prisma.Decimal(x).mul(...)`), serialize with `money()`.
  Dates: `dateOnly()` / `parseDateOnly()` for @db.Date columns; `iso()` for timestamps.
- Audit every mutation via `audit(tx, {...})` inside the same `prisma.$transaction`.
- State transitions: invalid transition = `ApiError.conflict(...)` (409).

## Verification (server agents)

This machine is memory-starved and the test DB is shared, so do NOT run vitest — the
orchestrator runs all suites serially after you finish. Your gate is:
`npx tsc --noEmit` from `server/` (ignore pre-existing errors in files you don't own, but report them).
Write your tests carefully enough to pass on first run: unique fixtures via `uniq()`, no
truncation, exact status codes per PLAN.md. Report the exact commands you ran and their output.

## Verification (web agents)

From `web/`: `npx tsc --noEmit` must pass for your files. If you write component tests:
`npx vitest run tests/<yourarea>.test.tsx`. Do NOT start dev servers.
