# Agent B1 — Identity & Workforce (backend)

Read `agents/BRIEF-COMMON.md` first. You own EXACTLY these files:

- `server/src/modules/countries/router.ts`
- `server/src/modules/orgs/router.ts`
- `server/src/modules/workers/router.ts`
- `server/src/modules/documents/router.ts`
- `server/tests/countries.test.ts`, `server/tests/orgs.test.ts`, `server/tests/workers.test.ts`, `server/tests/documents.test.ts`
- Optional `service.ts` inside those same module folders.

(Note: `auth` module is already done — use it as the style reference.)

## countries (`/api/countries` — router mounted WITHOUT requireAuth)

- `GET /` — public list of all countries as CountryDto, sorted by name.
- `PATCH /:code` — ADMIN only (apply requireAuth + requireRole inside the router since the
  mount is public): update any of fxToUsd, employerBurdenPct, probationMaxMonths,
  minAnnualLeaveDays, noticePeriodDays, platformFeeMonthly. 404 unknown code. Audit.

## orgs (`/api/orgs`)

- `GET /` — ADMIN: all orgs; CLIENT_ADMIN: only their own (array of one). Include `workerCount` (non-TERMINATED workers).
- `GET /:id` — ADMIN any; CLIENT_ADMIN own org only (else 404). WORKER: 403.
- `POST /` — ADMIN only: create org {name, legalName?, countryCode}. Audit.
- `PATCH /:id` — ADMIN only: {name?, legalName?, status?}. Audit.

## workers (`/api/workers`)

- `GET /` — org-scoped list (orgScope). Filters: `?status=`, `?countryCode=`. Each WorkerDto
  includes `activeContractId` (contract with status ACTIVE, else null). WORKER: 403.
- `POST /` — ADMIN or CLIENT_ADMIN: {firstName, lastName, email, title, countryCode, startDate}.
  countryCode must exist (400). CLIENT_ADMIN pinned to own org; ADMIN must pass orgId in body.
  Status starts ONBOARDING. In the same transaction create the required compliance documents:
  PASSPORT, NATIONAL_ID, TAX_FORM, BANK_DETAILS (all status REQUIRED) — plus VISA if the
  worker's countryCode differs from the org's countryCode. Audit.
- `GET /:id` — ADMIN any; CLIENT_ADMIN own org (else 404); WORKER only self (else 404).
- `PATCH /:id` — ADMIN/CLIENT_ADMIN (org-scoped): {firstName?, lastName?, title?, status?}.
  Status transitions allowed: ONBOARDING→ACTIVE, ACTIVE→OFFBOARDING, OFFBOARDING→TERMINATED
  (invalid = 409). Audit.

## documents (`/api/workers/:workerId/documents` + `/api/documents/:id/*` — mounted at `/api`)

- `GET /workers/:workerId/documents` — list ComplianceDocumentDto. Org-scoped; WORKER self only.
- `POST /workers/:workerId/documents` — add a doc requirement {kind, expiresOn?} (ADMIN/CLIENT_ADMIN, org-scoped). Audit.
- `POST /documents/:id/submit` — WORKER (self) or CLIENT_ADMIN/ADMIN: {fileName, expiresOn?} →
  status SUBMITTED (from REQUIRED or REJECTED; else 409), set submittedAt. Audit.
- `POST /documents/:id/verify` — ADMIN only: status SUBMITTED→VERIFIED, set verifiedAt. 409 otherwise. Audit.
- `POST /documents/:id/reject` — ADMIN only: {reason} SUBMITTED→REJECTED with rejectedReason. Audit.

## Tests (aim ~8-12 per file)

countries: public list works unauthenticated; PATCH requires ADMIN (403 for client), updates value.
orgs: client sees only own org; ADMIN sees all; cross-org GET = 404.
workers: create seeds required docs (+VISA when country differs from org country); org scoping
(two orgs can't see each other — 404); worker can GET self but not colleagues; status transition
guards; bad countryCode 400.
documents: submit→verify flow; reject with reason; worker submits own doc but cannot verify;
cross-org access 404.
