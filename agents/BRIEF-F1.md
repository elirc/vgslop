# Agent F1 — Auth, Dashboard, Workers (frontend)

Read `agents/BRIEF-COMMON.md` first, then skim the server routers you'll call:
`auth`, `workers`, `documents`, `dashboard`, `orgs`, `countries`. You own EXACTLY:

- `web/src/pages/Login.tsx`, `web/src/pages/Register.tsx`, `web/src/pages/Dashboard.tsx`
- `web/src/pages/workers/Workers.tsx`, `web/src/pages/workers/WorkerDetail.tsx`
- `web/src/pages/admin/AdminOrgs.tsx`, `web/src/pages/admin/AdminCountries.tsx`
- New shared UI components under `web/src/components/ui/` ONLY (e.g. Card, Table, Badge,
  Modal, Field, Button, StatusPill, EmptyState, ErrorNote, PageHeader). Keep them small and
  generic — other agents will reuse them. Do NOT edit Layout.tsx, App.tsx, api/client.ts, store/auth.ts.
- Optional tests: `web/tests/f1-*.test.tsx`

Use `api` from `../api/client` (or `../../api/client`), types from `@strata/shared`, `useAuth`
for role, react-router `Link`/`useNavigate`/`useParams`. Tailwind only, match Layout.tsx's
slate palette, keep forms controlled. Show ApiClientError messages inline (red note), loading
states, and empty states. Role-gate buttons with `user.role`.

## Pages

- **Login**: email/password → `login()` from useAuth, link to /register. Show demo logins hint
  (admin@strata.dev/admin123 etc.). Centered card on slate background, "Strata" brand header.
- **Register**: org name, legal name, country (select from GET /countries), your name, email,
  password → `registerOrg()`.
- **Dashboard**: GET /dashboard → stat cards (headcount, pending time off, pending expenses,
  runs awaiting approval, expiring docs, unpaid invoices USD) + headcount-by-country list +
  next payroll date. For WORKER role show a simple welcome card with links instead (dashboard
  endpoint 403s for workers — don't call it).
- **Workers**: table (name, title, country, status pill, start date, active contract?) with
  status/country filters; "Add worker" modal (fields incl. country select; ADMIN also picks
  org via GET /orgs). Row click → detail.
- **WorkerDetail**: profile info, status action buttons (Activate shown only when there's an
  ACTIVE contract hint — just call PATCH and surface errors), compliance documents section
  (list with status pills; submit modal {fileName, expiresOn}; ADMIN sees Verify/Reject buttons),
  link to the worker's contracts (`/contracts?workerId=...`).
- **AdminOrgs** (ADMIN): orgs table with workerCount + create-org modal + suspend/reactivate.
- **AdminCountries** (ADMIN): countries table, inline edit of burden %, fee, fx, leave/probation/notice.

Verify: `npx tsc --noEmit` from `web/` green for your files.
