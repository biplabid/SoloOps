# SoloOps

> **View-only copy. All rights reserved.** You may read the code and files here, but you may not
> copy, modify, distribute or use them without written permission (see [LICENSE](LICENSE)).
> This repository is archived (read-only).

Freelance and job-hunt command center for independent tech consultants: an
opportunity CRM, a CV/JD tailoring studio, time blocking with a billable
timer, cross-border invoicing, and an Indian statutory-compliance vault.

React + TypeScript frontend built from the Stitch design system, with a REST
API on Node + Express backed by Cloud SQL for PostgreSQL.

---

## Layout

```
packages/tokens     Design tokens pulled from the Stitch MCP server
                    (stitch-theme.json) plus the Tailwind preset built from them
packages/shared     Zod schemas + TypeScript types shared by the API and the web
                    client - the single definition of every endpoint's contract
apps/api            Express REST API, Postgres schema, migration runner
apps/web            Vite + React + Tailwind client, one screen per workflow
docs/API.md         Endpoint reference
```

The token names in the Tailwind preset are deliberately the Material-3 names
Stitch emits (`surface-container-lowest`, `on-surface-variant`, ...), so markup
lifted from an exported screen converts into a React component without a class
rename pass. The DESIGN.md status ramp (`success`/`warning`/`danger`/`info`) is
layered on top, because Stitch has no slot for it.

---

## Getting started

Requires Node 20.11+ (developed on 22.17).

```bash
npm install
```

### 1. Point at a database

The Cloud SQL instance already exists:

```
vivid-brand-182819:us-east1:soloops-project-db   POSTGRES_18, us-east1
```

It currently holds only the default `postgres` database, so the application
database and user still need creating (once, by someone with admin rights):

```bash
gcloud sql databases create soloops --instance=soloops-project-db
gcloud sql users create soloops_app --instance=soloops-project-db \
  --password='<generate a strong one and store it in Secret Manager>'
```

Then run the Auth Proxy locally and copy the env template:

```bash
cloud-sql-proxy vivid-brand-182819:us-east1:soloops-project-db --port 5432
cp .env.example apps/api/.env   # set PGPASSWORD
```

### 2. Create the schema

```bash
npm run db:migrate     # applies apps/api/db/migrations/*.sql
npm run db:seed        # development fixtures; refuses to run in production
```

Migrations are forward-only and checksummed: editing a file that has already
been applied fails loudly instead of letting the deployed schema drift. Add a
new numbered file instead.

### 3. Run it

```bash
npm run dev            # API on :8080, web on :5173
```

The Vite dev server proxies `/api` to the API, so the browser stays on one
origin and the same relative paths work in production.

---

## Scripts

| Command | Effect |
| --- | --- |
| `npm run dev` | API and web together, both watching |
| `npm run build` | Typecheck, bundle the API, build the web client |
| `npm run typecheck` | `tsc --noEmit` across every workspace |
| `npm test --workspace @soloops/api` | Unit tests for the ATS and tax engines |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Load development fixtures |
| `npm run tokens:sync` | Re-pull the design theme from the Stitch MCP server |

---

## The API

Five endpoint groups, defined in `packages/shared` and documented in
[docs/API.md](docs/API.md).

| Route | Purpose |
| --- | --- |
| `/api/jobs` | Opportunity CRM, stage transitions, funnel aggregation |
| `/api/cv/tailor` | ATS scoring and CV tailoring against a job description |
| `/api/planner` | Time blocks, backlog tasks, billable/Pomodoro timer |
| `/api/invoices` | Cross-border invoicing, settlement, FX realisation, FIRC, invoice PDFs |
| `/api/tax` | Section 44ADA headroom, GST LUT, advance tax, deductions |

Conventions that hold everywhere:

- **Money is integer minor units** (cents, paise) with an explicit currency.
  No float or `NUMERIC` money column anywhere, so FX arithmetic stays exact.
  The web client divides by 100 in exactly one place (`src/lib/format.ts`).
- **One error envelope** — `{ error: { code, message, details?, requestId } }`
  with a stable `code` the client branches on, and a `requestId` that matches
  the server log line.
- **Every row is user-scoped** and indexed on `user_id`, so moving to Postgres
  row-level security later needs no column changes.

### Authentication is not finished

`AUTH_MODE` selects how the acting user is resolved:

- `dev` — every request resolves to `DEV_USER_ID`. **Local only.** The server
  logs a warning if it sees this in production.
- `header` — trusts `X-SoloOps-User`. Only safe behind IAP or a gateway that
  sets the header and strips any client-supplied value.
- `jwt` — **not implemented.** Returns a 500 by design rather than failing
  open. Wire JWKS verification in `apps/api/src/middleware/index.ts` and map
  the `sub` claim onto `users.external_sub`.

Do not expose this service publicly until `jwt` is implemented.

### CV tailoring degrades rather than failing

`POST /api/cv/tailor` always runs the deterministic keyword engine in
`apps/api/src/lib/ats.ts`: term extraction, evidence matching against enabled
CV blocks, the ATS score, block relevance ranking and the fit indicators. That
half has no external dependency and is unit-tested.

The LLM step only rewrites prose (the summary and the bullets) through the
Messages API. With no `ANTHROPIC_API_KEY`, or on any API failure, the endpoint
returns the original bullets and reports `llmUsed: false` — the Studio screen
shows a "Heuristics" badge instead of erroring. The model is instructed to use
only facts present in the supplied blocks, so it cannot invent an employer or
a metric.

### PDF rendering

`GET /api/invoices/:id/pdf` and `GET /api/cv/tailor/:id/pdf` render invoices
and tailored CVs. Both share one layout engine in `apps/api/src/pdf/`.

The library is **pdf-lib**, chosen for a specific reason: it reads nothing
from disk at runtime. `pdfkit` renders correctly from source but dies inside
the esbuild bundle with `ENOENT: data.trie` (fontkit's Unicode tables,
resolved relative to the bundle), and `@react-pdf/renderer` ships a
WebAssembly layout engine with the same class of problem. The trade-off is
that pdf-lib has no text layout, so measurement, wrapping, flow, page breaks
and columns are `src/pdf/layout.ts` — which is also what lets both templates
share one renderer.

Two consequences worth knowing:

- **Currency is written as an ISO code, never a symbol.** The standard PDF
  fonts are WinAnsi-encoded and cannot represent `₹`. Embedding a Unicode
  font would reintroduce the runtime-file dependency we just avoided, and
  ISO codes are the better convention on cross-border invoices anyway.
- **All text is sanitised before drawing.** Anything the fonts cannot encode
  becomes a visible `?` rather than throwing, so a client named in Devanagari
  produces a slightly mangled invoice instead of a 500.

### Document storage (Google Drive)

Generated PDFs and uploaded evidence are filed in Drive under
`SoloOps/01_Tailored_CVs`, `02_Invoices` and `03_FIRC_and_Tax_Receipts`, and
the resulting `drive_file_id` and `webViewLink` are recorded in the
`documents` table. Code is in `apps/api/src/drive/`.

**A service account cannot do this on a consumer Gmail account.** Service
accounts have no Drive storage quota and cannot own files — they can only
write into a Google Workspace *shared drive*, which a `@gmail.com` account
does not have. Every upload would fail with `403 storageQuotaExceeded`. So
`DRIVE_AUTH_MODE=oauth` is the default and the working path; the
`service_account` mode exists for Workspace users and requires
`DRIVE_SHARED_DRIVE_ID`, enforced by both a schema CHECK and an early refusal
with an explanation.

There is no `googleapis` dependency: the layer is two HTTP calls and an RS256
signature over `fetch` and `node:crypto`. That keeps the bundle small and, more
to the point, avoids another dependency that resolves a file path at runtime.

The OAuth scope is `drive.file`, so SoloOps can only see files it created.
The refresh token is sealed with AES-256-GCM before storage — `DRIVE_TOKEN_KEY`,
32 bytes base64, from `openssl rand -base64 32`.

`src/pdf/extract-text.ts` reads text back out of a rendered PDF. It exists so
the tests can assert that the SWIFT code and the LUT declaration are actually
on the page — asserting that a renderer returned a valid PDF of about the
right size does not catch a template that quietly stopped drawing them.

---

## Tax figures are unverified

`apps/api/db/migrations/002_tax_rules.sql` encodes the Section 44ADA / GST-LUT
/ Sections 208-211 model that the Tax Vault presents: slab tables, the
presumptive ceilings, the GST threshold and the advance-tax instalment shares.

**Those numbers were entered from general knowledge of the regime. They have
not been checked against the current Finance Act and no chartered accountant
has reviewed them.** `verified_by` and `verified_on` are deliberately NULL,
`GET /api/tax` reports the rule set as unverified, and the screen renders that
disclaimer. Correct the figures in that table — they are data, not code, so a
Finance Act change is a row insert, not a redeploy — and set `verified_on`
once someone qualified has signed them off.

The computation itself (`apps/api/src/lib/tax.ts`) is band-by-band slab
arithmetic in integer paise and is unit-tested, including the rebate, the
surcharge thresholds and the April financial-year boundary.

---

## Deploying

```bash
# Build from the repository root so the workspace packages resolve.
docker build -f apps/api/Dockerfile -t soloops-api .
```

The image has two entry points: `node dist/index.js` (server) and
`node dist/migrate.js` (migrator, so schema changes can run as a Cloud Run job
from the same image).

On Cloud Run, attach the Cloud SQL instance and set
`INSTANCE_CONNECTION_NAME` instead of `PGHOST` — `pg` then connects over the
`/cloudsql` unix socket the runtime mounts, with no public IP and no proxy
sidecar. Put `PGPASSWORD` in Secret Manager.

`/api/health` is the liveness probe and deliberately never touches the
database; `/api/health/ready` is the readiness probe and does.

---

## Field Manual (user guide)

The user guide lives at `apps/web/public/manual/` (`index.html` + `manual.js`)
and ships with the web build. The app shows it on `/guide` (header `?` button
and the **Field Manual** link in the rail); it is also served standalone at
`/manual/index.html`. It is the single source for the published Claude
artifact too.

Treat it as a running manual: in the same change as any user-visible feature,
update the affected workflow or screen section, add a dated entry under
**What's new**, and bump the edition date in the hero and footer. The page is
static, so it must keep its script in `manual.js` (the CSP is
`script-src 'self'`; inline scripts are blocked).

---

## Re-syncing from Stitch

`npm run tokens:sync` calls the Stitch MCP server over HTTP and rewrites
`packages/tokens/src/stitch-theme.json` from the project's live `designTheme`.
It needs `STITCH_API_KEY` (the key in `.mcp.json`). The Tailwind preset is
generated from that file, so a theme change in Stitch propagates to every
component by rebuilding.

Screen layouts are not regenerated automatically — the exported HTML in
`stitch_soloops_freelance_command_center/` is the reference, and the React
components in `apps/web/src/components` are the maintained implementation.
