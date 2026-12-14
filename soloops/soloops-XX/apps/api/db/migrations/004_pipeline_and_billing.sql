-- Schema gaps between the build and the design spec, found by auditing the UI
-- against the requirement document.
--
-- Four things the spec asks for that had nowhere to live:
--   1. A `CV Tailored` pipeline stage -- the column that connects the Studio
--      to the pipeline, and the only Kanban column with no stage behind it.
--   2. A remote region, so the `Global / US Overlap / EU / APAC` filter can
--      exist. `remote` was a bare boolean.
--   3. A compensation *range*, for the `$80-$100/hr` card label and the
--      compensation slider. There was a single rate.
--   4. Billing type on invoices (`Retainer / Hourly / Milestone`), a required
--      ledger column.

-- 1. -------------------------------------------------------------------------
-- Added AFTER 'sourced' so the enum's own order matches the funnel order, which
-- is what ORDER BY on the column and the Kanban column order both rely on.
-- Safe inside the migration runner's transaction on PostgreSQL 12+ because
-- nothing below uses the new label.
ALTER TYPE job_stage ADD VALUE IF NOT EXISTS 'cv_tailored' AFTER 'sourced';

-- 2. -------------------------------------------------------------------------
-- Timezone overlap is what actually matters to a remote consultant in IST, so
-- these are overlap windows rather than continents. Nullable: an existing row
-- genuinely does not know its region, and defaulting to 'global' would invent
-- data for 24 seeded opportunities.
CREATE TYPE remote_region AS ENUM ('global', 'us_overlap', 'eu', 'apac', 'other');
ALTER TABLE jobs ADD COLUMN remote_region remote_region;

-- 3. -------------------------------------------------------------------------
-- The existing rate_minor becomes the bottom of the range; this is the top.
-- Null means a single published rate rather than a range.
ALTER TABLE jobs ADD COLUMN rate_max_minor BIGINT
  CHECK (rate_max_minor IS NULL OR rate_max_minor >= 0);
ALTER TABLE jobs ADD CONSTRAINT jobs_rate_range_ordered CHECK (
  rate_max_minor IS NULL OR rate_minor IS NULL OR rate_max_minor >= rate_minor
);

-- The "Linked CV version" tag on a job card, e.g. v2.4-FinTech. Free text: it
-- names a tailoring the user recognises, not a row in this database.
ALTER TABLE jobs ADD COLUMN cv_version_tag TEXT
  CHECK (cv_version_tag IS NULL OR length(cv_version_tag) <= 40);

-- Supports the compensation slider and the region filter pills.
CREATE INDEX jobs_rate_idx ON jobs (user_id, rate_minor);
CREATE INDEX jobs_region_idx ON jobs (user_id, remote_region)
  WHERE remote_region IS NOT NULL;

-- 4. -------------------------------------------------------------------------
-- 'hourly' as the default because every seeded invoice is hourly line items;
-- NOT NULL so the ledger column is never blank.
CREATE TYPE billing_type AS ENUM ('retainer', 'hourly', 'milestone');
ALTER TABLE invoices ADD COLUMN billing_type billing_type NOT NULL DEFAULT 'hourly';

-- A retainer is the same amount every period, so it is the one billing type
-- where a single line item is the norm rather than a simplification. Recorded
-- as a comment rather than a constraint: the shape of a milestone invoice is a
-- business decision, not a data-integrity rule.
COMMENT ON COLUMN invoices.billing_type IS
  'Retainer / hourly / milestone. Drives the ledger Billing Type column.';
