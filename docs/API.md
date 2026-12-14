# SoloOps API reference

Base path `/api`. Every schema below is defined in `packages/shared/src` and
shared verbatim with the web client — that package, not this file, is the
source of truth; this is the orientation.

## Conventions

**Money** is an integer count of minor units plus an explicit currency:
`{ "minor": 640000, "currency": "USD" }` is $6,400.00. Fields ending
`...Minor` are bare integers whose currency is given by a sibling field or by
the name (`settledInrMinor`). No endpoint returns a float for money.

**Dates** are `YYYY-MM-DD` for calendar values (an invoice issue date) and
RFC 3339 with offset for instants (a timer start).

**Lists** return `{ items, total, limit, offset }` and accept `limit`
(1–200, default 50) and `offset`.

**Errors** always take this shape:

```json
{
  "error": {
    "code": "validation_failed",
    "message": "request failed validation",
    "details": [{ "path": "dueOn", "message": "expected YYYY-MM-DD" }],
    "requestId": "3a57f07f-aaf2-4b63-b88c-b0615197c2b6"
  }
}
```

| `code` | HTTP | Meaning |
| --- | --- | --- |
| `bad_request` | 400 | Malformed or semantically invalid request |
| `validation_failed` | 422 | Schema validation failed; `details` lists field paths |
| `unauthorized` | 401 | No acting user could be resolved |
| `not_found` | 404 | No such record **for this user** |
| `conflict` | 409 | Violates a uniqueness or state rule |
| `upstream_unavailable` | 503 | Database or an external provider is unreachable |
| `internal` | 500 | Unexpected; details are logged, not returned |

`requestId` is echoed in the `X-Request-Id` response header and matches the
server log line.

**Authentication** is governed by `AUTH_MODE`; see the README. In `dev` mode
every request resolves to `DEV_USER_ID`.

---

## Health

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | Liveness. Never touches the database. |
| GET | `/api/health/ready` | Readiness. 503 when Postgres is unreachable. |

Both are unauthenticated.

---

## `/api/jobs` — opportunity CRM

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/jobs` | List. Filters: `stage`, `source`, `remote`, `q`, `sort` |
| GET | `/api/jobs/funnel` | Stage aggregation for the dashboard cockpit |
| GET | `/api/jobs/:id` | One opportunity |
| POST | `/api/jobs` | Create |
| PATCH | `/api/jobs/:id` | Partial update |
| POST | `/api/jobs/:id/stage` | Move stage **and log the transition** |
| GET | `/api/jobs/:id/events` | Stage history |
| DELETE | `/api/jobs/:id` | Delete |

Stages, in funnel order: `sourced`, `applied`, `screening`, `interviewing`,
`offer`, `contracted`, plus the terminal `rejected` and `withdrawn`.

Stage changes go through `POST /:id/stage` rather than `PATCH`, so every
transition is written to `job_events` and funnel velocity is measurable rather
than inferred. The row is locked for the transaction, so two concurrent moves
cannot log contradictory events. Moving to `applied` stamps `appliedAt` if it
is not already set.

`q` searches company and role, backed by a trigram index.

### `GET /api/jobs/funnel`

```json
{
  "stages": [{ "stage": "applied", "count": 8,
               "valueUsdMinor": 48000000, "weightedValueUsdMinor": 12000000 }],
  "totalOpportunities": 24,
  "interviewRatePct": 18.5,
  "offerRatePct": 5.9,
  "weightedPipelineUsdMinor": 31200000,
  "addedThisWeek": 5,
  "displayCurrency": "USD"
}
```

Conversion rates are measured against **applications, not sourced leads** — a
lead nobody applied to says nothing about interview performance. Weighted
value multiplies each opportunity by its close probability.

---

## `/api/cv` — CV and JD studio

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/cv/profile` | Default profile with its blocks |
| GET | `/api/cv/profile/:id` | A specific profile |
| PATCH | `/api/cv/blocks/:id` | Toggle, reorder or edit one block |
| POST | `/api/cv/tailor` | **Score and tailor against a JD** |
| GET | `/api/cv/tailor/history` | Past runs |
| GET | `/api/cv/tailor/:id` | Replay a stored run verbatim |
| GET | `/api/cv/tailor/:id/pdf` | **Render that tailoring as a CV PDF** |

### `POST /api/cv/tailor`

```json
{
  "jobId": "uuid",
  "jdText": "...",
  "tone": "impact",
  "injectKeywords": ["terraform"],
  "pinnedBlockIds": [],
  "maxBullets": 12,
  "analysisOnly": false
}
```

Supply `jobId` (uses the opportunity's stored JD) **or** `jdText`; at least
one is required. `injectKeywords` are the terms the user queued by tapping a
missing-keyword chip. `analysisOnly: true` skips the model call entirely.

The response carries `atsScore` and `projectedAtsScore` (the score with the
queued injections applied), the per-term `keywords` array with
`matched`/`weak`/`missing` status and the CV blocks that evidence each term,
the rewritten `tailoredSummary` and `tailoredBlocks`, and `fitIndicators`.

`llmUsed` is `false` when the deterministic engine produced the result alone —
no key configured, or the API call failed or was declined. The endpoint does
not fail in that case. Scoring is deterministic, so the projected score the UI
shows agrees with the next real run.

Each call writes a `cv_tailor_runs` row and refreshes the opportunity's
`atsScore`.

Scoring bands follow DESIGN.md: `strong` ≥ 85, `moderate` 70–84, `weak` < 70.

---

## `/api/planner` — time blocking and the billable timer

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/planner` | **Whole screen in one payload** |
| POST / PATCH / DELETE | `/api/planner/blocks[/:id]` | Time blocks |
| POST / PATCH / DELETE | `/api/planner/tasks[/:id]` | Backlog tasks |
| GET | `/api/planner/timer` | The running session, or `null` |
| POST | `/api/planner/timer` | Start a session |
| POST | `/api/planner/timer/:id/action` | `pause` \| `resume` \| `stop` |

`GET /api/planner` takes `view` (`day`\|`week`\|`agenda`), `from`, `to` and
`category`, and returns blocks, backlog tasks, the active timer and
per-category minute totals per day. Day view defaults to today; a week view
without an explicit `to` spans six days forward.

Categories are `job_hunt`, `client_delivery`, `interview_prep`, `admin_tax` —
they drive the left accent border colour.

**Timer semantics.** A partial unique index enforces one running session per
user, so starting a second returns 409 rather than silently overwriting.
`elapsedSeconds` is banked on pause and stop; `startedAt` is reset on each
resume, so the client adds the live tail to display a moving clock without
polling. Stopping a `billable` session attached to a block marks that block
`done`, so the invoice helper can pick it up without a second step.

---

## `/api/invoices` — cross-border invoicing

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/invoices` | List. Filters: `status`, `clientId`, `fircStatus`, `from`, `to`, `q` |
| GET | `/api/invoices/summary` | The finance metric strip |
| GET | `/api/invoices/fx` | Rate behind the header currency pill |
| GET / POST | `/api/invoices/clients` | Clients |
| GET | `/api/invoices/:id` | One invoice with line items |
| GET | `/api/invoices/:id/pdf` | **Render the invoice as a PDF** |
| POST | `/api/invoices` | Create |
| PATCH | `/api/invoices/:id` | Partial update |
| POST | `/api/invoices/:id/payment` | **Record settlement** |
| DELETE | `/api/invoices/:id` | Drafts only; others must be voided |

### Creating from tracked time

Pass `fromTimeBlockIds` instead of `lineItems` to bill tracked billable
blocks. Those blocks are locked for the transaction, grouped by title into
hourly lines at the client's default rate, and stamped with the invoice id —
**the same hours cannot be billed twice**; a second attempt returns 409 naming
the blocks.

Invoice numbers are generated per year (`INV-2026-019`) when not supplied, and
are unique per user.

An export client (`isExport`) with a non-zero `taxRatePct` is rejected: those
supplies are zero-rated under an LUT, and silently accepting GST on them would
corrupt the tax module's figures.

### Settlement and FX

The FX rate is pinned at issue (`fxRateToInr`). `POST /:id/payment` records
what actually landed in INR, which is the figure `/api/tax` trusts for gross
receipts. Realised FX gain is therefore derived — settled INR minus the INR
expected at the rate captured at issue — not guessed. Payments accumulate, so
a part-payment leaves the invoice `partially_paid`.

`fircStatus` tracks inward-remittance compliance:
`not_applicable` → `pending_inward` → `inward_received` → `firc_issued`.

### PDF output

`GET /api/invoices/:id/pdf` and `GET /api/cv/tailor/:id/pdf` return
`application/pdf`. Both accept `?download=1`, which switches
`Content-Disposition` from `inline` to `attachment`.

Neither endpoint takes any content in the request: everything on the page
comes from stored data. On an invoice that means the GST/LUT declaration is
printed from the user's own LUT record — and when the client is marked
`isExport` but no active LUT is on file, the document says so rather than
printing an unbacked zero-rated claim. The INR block uses `fxRateToInr` as
pinned at issue, so reprinting a settled invoice reproduces the original
figures instead of re-converting at today's rate.

A `draft` invoice is stamped **DRAFT — NOT ISSUED**.

Money is rendered with an ISO currency code (`INR 1,23,456.78`), never a
symbol. The standard PDF fonts are WinAnsi-encoded and cannot represent `₹`
at all; all text is sanitised before drawing, so a client name in a
non-Latin script degrades to visible `?` characters instead of returning
500.

`GET /api/invoices/fx` serves a cached rate, refetching past the TTL. If the
provider is unreachable it returns the stale rate with `"stale": true` rather
than failing — an invoice must stay creatable when the rate feed is down. With
no cache and no provider it returns 503 rather than inventing a rate.

---

## `/api/documents` and `/api/drive` — document storage

Generated PDFs and uploaded evidence are filed in Google Drive; Postgres keeps
the pointer. Every document row reports `driveFileId` and `webViewLink`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/documents` | List. Filters: `kind`, `state`, `invoiceId`, `tailorRunId`, `deductionId` |
| GET | `/api/documents/:id` | One document record |
| POST | `/api/documents` | **Upload a receipt or FIRC** (base64 body) |
| POST | `/api/invoices/:id/drive` | Render the invoice and file it |
| POST | `/api/cv/tailor/:id/drive` | Render the tailoring and file it |
| GET | `/api/drive/status` | Connection state, resolved folder ids |
| GET | `/api/drive/auth/url` | Google consent URL |
| GET | `/api/drive/auth/callback` | OAuth redirect target |
| DELETE | `/api/drive` | Forget the credential (documents are kept) |

### Folder hierarchy

| `kind` | Folder |
| --- | --- |
| `tailored_cv` | `SoloOps/01_Tailored_CVs` |
| `invoice` | `SoloOps/02_Invoices` |
| `firc`, `tax_receipt`, `other` | `SoloOps/03_FIRC_and_Tax_Receipts` |

Created on demand, not by a setup step, and cached in `drive_folders`. A folder
deleted in Drive is detected on the next upload (404), the cache entry is
dropped, and the hierarchy is rebuilt.

### Authentication: the service-account trap

`DRIVE_AUTH_MODE` is `oauth` or `service_account`.

**A service account has no Drive storage quota and cannot own files.** It can
only write into a Google Workspace *shared drive*, which does not exist on a
consumer `@gmail.com` account. In that configuration every upload fails with
`403 storageQuotaExceeded`. So:

- `oauth` — files are owned by the user. Works on any account. The default,
  and the only option without Workspace.
- `service_account` — requires `DRIVE_SHARED_DRIVE_ID`, enforced by a schema
  CHECK and refused early by the status endpoint with an explanation rather
  than failing per upload.

The OAuth scope is `drive.file`, not `drive`: SoloOps can only touch files it
created, so connecting it does not grant access to the rest of your Drive.
The refresh token is sealed with AES-256-GCM (`DRIVE_TOKEN_KEY`) before it
reaches a column.

### Upload semantics

A document row is written **before** the upload is attempted, so a failure
leaves a `failed` row carrying the reason and an incremented `attempts`
rather than no record at all. `state` is `pending` → `stored` | `failed`.

Re-filing an artifact that already has a Drive file **updates that file in
place**, so a `webViewLink` already sent to a client keeps resolving to the
current document. If the rendered bytes are unchanged (`sha256` matches), the
upload is skipped entirely.

One current document per artifact per kind, enforced by partial unique
indexes — re-posting does not accumulate duplicates in Drive.

Uploading a receipt with a `deductionId` also sets that deduction's
`receipt_url` to the `webViewLink`, so the tax module keeps one source of
truth for where the evidence lives.

---

## `/api/tax` — statutory compliance vault

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/tax` | **Whole vault screen in one payload** |
| GET / POST / DELETE | `/api/tax/deductions[/:id]` | Expense ledger |
| POST | `/api/tax/advance-tax` | Record a paid challan |
| PUT | `/api/tax/settings` | LUT details, savings pot, cash-receipts share |

`GET /api/tax` takes `financialYear` (default: current, April–March) and an
optional `grossReceiptsInrMinor` override. Without the override, gross
receipts are the INR **actually settled** against invoices in the year —
presumptive taxation is receipts-based, so invoiced totals are the wrong
number.

The response covers:

- `presumptive` — Section 44ADA ceiling, which ceiling applies given the
  cash-receipts test, headroom, deemed profit, and whether logged expenses
  exceed the deemed figure (books may beat presumptive).
- `gst` — export turnover against the registration threshold, LUT status
  and validity, pending FIRC count.
- `advanceTax` — estimated liability, the four instalments with
  `paid`/`due_soon`/`overdue`/`upcoming` status and shortfalls, and the
  amount set aside.
- `regimeComparison` — new vs old regime on the deemed profit, with a
  recommendation and the saving.
- `deductions` — claimable total and a per-category breakdown.
- `alerts` — severity-tagged compliance warnings.
- `disclaimer` and `ruleSetFinancialYear`.

`PUT /api/tax/settings` is a partial upsert: omitted fields keep their stored
value rather than being cleared.

### The figures are unverified

Thresholds, slabs and instalment shares live in the `tax_rule_sets` table
(`db/migrations/002_tax_rules.sql`), versioned by financial year. **They are
unverified defaults — not checked against the current Finance Act and not
reviewed by a chartered accountant.** `GET /api/tax` returns a `disclaimer`
saying so while `verified_on` is NULL, and the client renders it. Correct the
row and set `verified_on` once someone qualified has signed it off; no
application code changes.

### Known limitation: deleting a record orphans its Drive file

`documents` rows cascade on delete from `invoices`, `cv_tailor_runs` and
`deductions`, but nothing trashes the file in Drive. Deleting an invoice
therefore leaves its PDF in `02_Invoices` with no record pointing at it.
Deliberate for now — silently deleting a user's files is worse than leaving
them — but it means Drive is not a mirror of the database.
