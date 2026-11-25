-- SoloOps initial schema.
--
-- Conventions
--   * Money is BIGINT minor units (cents / paise) plus an explicit currency
--     column. No FLOAT or NUMERIC for money anywhere.
--   * Every user-owned row carries user_id and is indexed on it, so a future
--     move to Postgres row-level security needs no column changes.
--   * Timestamps are TIMESTAMPTZ; calendar-only fields are DATE.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "pg_trgm";    -- trigram search on company/role

-- ---------------------------------------------------------------- enums ----
CREATE TYPE job_stage AS ENUM (
  'sourced','applied','screening','interviewing','offer','contracted','rejected','withdrawn');
CREATE TYPE engagement_type AS ENUM ('full_time','contract','retainer','project');
CREATE TYPE job_source AS ENUM ('linkedin','upwork','referral','inbound','job_board','other');
CREATE TYPE rate_period AS ENUM ('hour','day','month','year','fixed');
CREATE TYPE cv_block_kind AS ENUM
  ('experience','project','education','certification','skill_group');
CREATE TYPE summary_tone AS ENUM ('executive','technical','concise','impact');
CREATE TYPE planner_category AS ENUM
  ('job_hunt','client_delivery','interview_prep','admin_tax');
CREATE TYPE block_status AS ENUM ('planned','in_progress','done','skipped');
CREATE TYPE task_priority AS ENUM ('low','normal','high','urgent');
CREATE TYPE timer_mode AS ENUM ('pomodoro','billable','break');
CREATE TYPE invoice_status AS ENUM
  ('draft','sent','viewed','partially_paid','paid','overdue','void');
CREATE TYPE firc_status AS ENUM
  ('not_applicable','pending_inward','inward_received','firc_issued');
CREATE TYPE invoice_unit AS ENUM ('hour','day','month','item');
CREATE TYPE deduction_category AS ENUM (
  'cloud_ai_subscriptions','hardware','coworking_internet','professional_fees',
  'travel','training','software_licenses','other');
CREATE TYPE fy_quarter AS ENUM ('Q1','Q2','Q3','Q4');
CREATE TYPE tax_regime AS ENUM ('new','old');

-- ------------------------------------------------------------- helpers ----
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- --------------------------------------------------------------- users ----
CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  -- Identity-provider subject, once AUTH_MODE=jwt is in use.
  external_sub  TEXT UNIQUE,
  home_currency CHAR(3) NOT NULL DEFAULT 'INR',
  billing_currency CHAR(3) NOT NULL DEFAULT 'USD',
  country_code  CHAR(2) NOT NULL DEFAULT 'IN',
  timezone      TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER users_updated BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------- clients ----
CREATE TABLE clients (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  legal_name    TEXT,
  country_code  CHAR(2) NOT NULL,
  -- Zero-rated export of services when true and an LUT is on file.
  is_export     BOOLEAN NOT NULL DEFAULT TRUE,
  currency      CHAR(3) NOT NULL DEFAULT 'USD',
  email         TEXT,
  address_lines TEXT[] NOT NULL DEFAULT '{}',
  tax_id        TEXT,
  default_rate_minor BIGINT,
  default_rate_currency CHAR(3),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT clients_rate_pair CHECK (
    (default_rate_minor IS NULL) = (default_rate_currency IS NULL))
);
CREATE INDEX clients_user_idx ON clients (user_id, name);
CREATE TRIGGER clients_updated BEFORE UPDATE ON clients
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- jobs ----
CREATE TABLE jobs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  company       TEXT NOT NULL,
  role          TEXT NOT NULL,
  stage         job_stage NOT NULL DEFAULT 'sourced',
  engagement_type engagement_type NOT NULL DEFAULT 'contract',
  source        job_source NOT NULL DEFAULT 'other',
  location      TEXT,
  remote        BOOLEAN NOT NULL DEFAULT TRUE,
  rate_minor    BIGINT,
  rate_currency CHAR(3),
  rate_period   rate_period,
  -- Normalised for cross-currency forecasting in the funnel endpoint.
  expected_value_usd_minor BIGINT,
  probability   SMALLINT NOT NULL DEFAULT 10
                  CHECK (probability BETWEEN 0 AND 100),
  ats_score     SMALLINT CHECK (ats_score BETWEEN 0 AND 100),
  jd_url        TEXT,
  jd_text       TEXT,
  contact_name  TEXT,
  contact_email TEXT,
  next_action_at   TIMESTAMPTZ,
  next_action_note TEXT,
  applied_at    DATE,
  tags          TEXT[] NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT jobs_rate_pair CHECK ((rate_minor IS NULL) = (rate_currency IS NULL))
);
CREATE INDEX jobs_user_stage_idx   ON jobs (user_id, stage);
CREATE INDEX jobs_user_updated_idx ON jobs (user_id, updated_at DESC);
CREATE INDEX jobs_next_action_idx  ON jobs (user_id, next_action_at)
  WHERE next_action_at IS NOT NULL;
CREATE INDEX jobs_search_idx ON jobs
  USING gin ((company || ' ' || role) gin_trgm_ops);
CREATE TRIGGER jobs_updated BEFORE UPDATE ON jobs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Stage transitions, so funnel velocity is measurable rather than inferred.
CREATE TABLE job_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id      UUID NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  from_stage  job_stage,
  to_stage    job_stage NOT NULL,
  note        TEXT,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX job_events_job_idx ON job_events (job_id, occurred_at DESC);
CREATE INDEX job_events_user_idx ON job_events (user_id, occurred_at DESC);

-- ------------------------------------------------------------------ cv ----
CREATE TABLE cv_profiles (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name      TEXT NOT NULL,
  headline  TEXT NOT NULL DEFAULT '',
  summary   TEXT NOT NULL DEFAULT '',
  email     TEXT,
  phone     TEXT,
  links     JSONB NOT NULL DEFAULT '[]',
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cv_profiles_user_idx ON cv_profiles (user_id);
-- At most one default profile per user.
CREATE UNIQUE INDEX cv_profiles_one_default_idx ON cv_profiles (user_id)
  WHERE is_default;
CREATE TRIGGER cv_profiles_updated BEFORE UPDATE ON cv_profiles
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE cv_blocks (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id   UUID NOT NULL REFERENCES cv_profiles(id) ON DELETE CASCADE,
  kind         cv_block_kind NOT NULL DEFAULT 'experience',
  title        TEXT NOT NULL,
  organisation TEXT,
  start_date   TEXT,
  end_date     TEXT,
  bullets      TEXT[] NOT NULL DEFAULT '{}',
  skills       TEXT[] NOT NULL DEFAULT '{}',
  enabled      BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cv_blocks_profile_idx ON cv_blocks (profile_id, sort_order);
CREATE TRIGGER cv_blocks_updated BEFORE UPDATE ON cv_blocks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- One row per /api/cv/tailor call: the audit trail and the ATS history.
CREATE TABLE cv_tailor_runs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id  UUID REFERENCES cv_profiles(id) ON DELETE SET NULL,
  job_id      UUID REFERENCES jobs(id) ON DELETE SET NULL,
  tone        summary_tone NOT NULL,
  ats_score   SMALLINT NOT NULL CHECK (ats_score BETWEEN 0 AND 100),
  projected_ats_score SMALLINT NOT NULL CHECK (projected_ats_score BETWEEN 0 AND 100),
  -- Full response payload, so a past tailoring can be reopened verbatim.
  result      JSONB NOT NULL,
  llm_used    BOOLEAN NOT NULL DEFAULT FALSE,
  model       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cv_tailor_runs_user_idx ON cv_tailor_runs (user_id, created_at DESC);
CREATE INDEX cv_tailor_runs_job_idx  ON cv_tailor_runs (job_id, created_at DESC);

-- ------------------------------------------------------------- planner ----
CREATE TABLE time_blocks (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  category   planner_category NOT NULL,
  status     block_status NOT NULL DEFAULT 'planned',
  starts_at  TIMESTAMPTZ NOT NULL,
  ends_at    TIMESTAMPTZ NOT NULL,
  billable   BOOLEAN NOT NULL DEFAULT FALSE,
  job_id     UUID REFERENCES jobs(id) ON DELETE SET NULL,
  client_id  UUID REFERENCES clients(id) ON DELETE SET NULL,
  note       TEXT,
  -- Set once the block has been billed, so it is not invoiced twice.
  invoiced_on_invoice_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT time_blocks_range CHECK (ends_at > starts_at)
);
CREATE INDEX time_blocks_user_day_idx ON time_blocks (user_id, starts_at);
CREATE INDEX time_blocks_billable_idx ON time_blocks (user_id, billable, invoiced_on_invoice_id)
  WHERE billable;
CREATE TRIGGER time_blocks_updated BEFORE UPDATE ON time_blocks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE tasks (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title     TEXT NOT NULL,
  category  planner_category NOT NULL DEFAULT 'job_hunt',
  done      BOOLEAN NOT NULL DEFAULT FALSE,
  priority  task_priority NOT NULL DEFAULT 'normal',
  due_on    DATE,
  job_id    UUID REFERENCES jobs(id) ON DELETE SET NULL,
  estimate_minutes INTEGER CHECK (estimate_minutes >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tasks_user_open_idx ON tasks (user_id, done, due_on);
CREATE TRIGGER tasks_updated BEFORE UPDATE ON tasks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE timer_sessions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode       timer_mode NOT NULL DEFAULT 'billable',
  category   planner_category,
  job_id     UUID REFERENCES jobs(id) ON DELETE SET NULL,
  client_id  UUID REFERENCES clients(id) ON DELETE SET NULL,
  time_block_id UUID REFERENCES time_blocks(id) ON DELETE SET NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  stopped_at TIMESTAMPTZ,
  paused_at  TIMESTAMPTZ,
  -- Accumulated run time, excluding paused spans.
  elapsed_seconds INTEGER NOT NULL DEFAULT 0 CHECK (elapsed_seconds >= 0),
  target_seconds  INTEGER CHECK (target_seconds > 0),
  note       TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX timer_sessions_user_idx ON timer_sessions (user_id, started_at DESC);
-- Only one timer may run at a time per user.
CREATE UNIQUE INDEX timer_sessions_one_active_idx ON timer_sessions (user_id)
  WHERE stopped_at IS NULL;
CREATE TRIGGER timer_sessions_updated BEFORE UPDATE ON timer_sessions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ------------------------------------------------------------ invoices ----
CREATE TABLE invoices (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  number      TEXT NOT NULL,
  client_id   UUID NOT NULL REFERENCES clients(id) ON DELETE RESTRICT,
  status      invoice_status NOT NULL DEFAULT 'draft',
  issued_on   DATE NOT NULL DEFAULT CURRENT_DATE,
  due_on      DATE NOT NULL,
  currency    CHAR(3) NOT NULL,
  subtotal_minor BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_minor >= 0),
  tax_rate_pct   NUMERIC(5,2) NOT NULL DEFAULT 0
                   CHECK (tax_rate_pct >= 0 AND tax_rate_pct <= 100),
  tax_minor      BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  total_minor    BIGINT NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  -- Rate captured at issue, invoice currency -> INR.
  fx_rate_to_inr NUMERIC(14,6) CHECK (fx_rate_to_inr > 0),
  -- What actually landed, which is the figure the tax module trusts.
  settled_inr_minor BIGINT CHECK (settled_inr_minor >= 0),
  paid_on        DATE,
  firc_status    firc_status NOT NULL DEFAULT 'not_applicable',
  firc_reference TEXT,
  wire_routing   JSONB,
  notes          TEXT,
  job_id         UUID REFERENCES jobs(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT invoices_number_unique UNIQUE (user_id, number),
  CONSTRAINT invoices_due_after_issue CHECK (due_on >= issued_on),
  CONSTRAINT invoices_paid_has_date CHECK (status <> 'paid' OR paid_on IS NOT NULL)
);
CREATE INDEX invoices_user_status_idx ON invoices (user_id, status, due_on);
CREATE INDEX invoices_user_issued_idx ON invoices (user_id, issued_on DESC);
CREATE INDEX invoices_client_idx      ON invoices (client_id, issued_on DESC);
CREATE INDEX invoices_firc_idx        ON invoices (user_id, firc_status)
  WHERE firc_status IN ('pending_inward','inward_received');
CREATE TRIGGER invoices_updated BEFORE UPDATE ON invoices
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE time_blocks
  ADD CONSTRAINT time_blocks_invoice_fk
  FOREIGN KEY (invoiced_on_invoice_id) REFERENCES invoices(id) ON DELETE SET NULL;

CREATE TABLE invoice_line_items (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id  UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  quantity    NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
  unit        invoice_unit NOT NULL DEFAULT 'hour',
  unit_price_minor BIGINT NOT NULL CHECK (unit_price_minor >= 0),
  amount_minor     BIGINT NOT NULL CHECK (amount_minor >= 0),
  -- Provenance when the line was generated from tracked time.
  time_block_ids UUID[] NOT NULL DEFAULT '{}',
  sort_order  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX invoice_line_items_invoice_idx ON invoice_line_items (invoice_id, sort_order);

CREATE TABLE invoice_payments (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invoice_id  UUID NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  paid_on     DATE NOT NULL,
  settled_inr_minor BIGINT NOT NULL CHECK (settled_inr_minor >= 0),
  fx_rate_to_inr NUMERIC(14,6) CHECK (fx_rate_to_inr > 0),
  note        TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX invoice_payments_invoice_idx ON invoice_payments (invoice_id, paid_on);
CREATE INDEX invoice_payments_user_paid_idx ON invoice_payments (user_id, paid_on);

-- Cache for the header currency pill; also pins historical rates.
CREATE TABLE fx_rates (
  base   CHAR(3) NOT NULL,
  quote  CHAR(3) NOT NULL,
  rate   NUMERIC(14,6) NOT NULL CHECK (rate > 0),
  as_of  TIMESTAMPTZ NOT NULL,
  source TEXT NOT NULL,
  PRIMARY KEY (base, quote, as_of)
);
CREATE INDEX fx_rates_latest_idx ON fx_rates (base, quote, as_of DESC);

-- ----------------------------------------------------------------- tax ----
-- Statutory parameters, versioned by financial year. Data, not code, so a
-- Finance Act change is a row insert rather than a redeploy.
CREATE TABLE tax_rule_sets (
  financial_year CHAR(7) PRIMARY KEY,   -- e.g. '2026-27'
  rules      JSONB NOT NULL,
  -- Set once a chartered accountant has signed off the figures.
  verified_by TEXT,
  verified_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tax_settings (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  financial_year CHAR(7) NOT NULL,
  -- GST LUT (Letter of Undertaking) for zero-rated service exports.
  lut_active BOOLEAN NOT NULL DEFAULT FALSE,
  lut_reference TEXT,
  lut_valid_from DATE,
  lut_valid_to   DATE,
  gstin      TEXT,
  pan        TEXT,
  -- Money parked aside for tax; drives the "% set aside" chip.
  savings_pot_inr_minor BIGINT NOT NULL DEFAULT 0
    CHECK (savings_pot_inr_minor >= 0),
  preferred_regime tax_regime,
  -- Share of receipts taken in cash, for the higher 44ADA ceiling test.
  cash_receipts_pct NUMERIC(5,4) NOT NULL DEFAULT 0
    CHECK (cash_receipts_pct BETWEEN 0 AND 1),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER tax_settings_updated BEFORE UPDATE ON tax_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE deductions (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  financial_year CHAR(7) NOT NULL,
  category   deduction_category NOT NULL,
  vendor     TEXT NOT NULL,
  description TEXT,
  incurred_on DATE NOT NULL,
  amount_inr_minor BIGINT NOT NULL CHECK (amount_inr_minor >= 0),
  claimable_pct NUMERIC(5,4) NOT NULL DEFAULT 1
    CHECK (claimable_pct BETWEEN 0 AND 1),
  gst_credit_inr_minor BIGINT CHECK (gst_credit_inr_minor >= 0),
  receipt_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX deductions_user_fy_idx ON deductions (user_id, financial_year, category);
CREATE TRIGGER deductions_updated BEFORE UPDATE ON deductions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE advance_tax_payments (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  financial_year CHAR(7) NOT NULL,
  quarter    fy_quarter NOT NULL,
  paid_on    DATE NOT NULL,
  amount_inr_minor BIGINT NOT NULL CHECK (amount_inr_minor >= 0),
  challan_number TEXT NOT NULL,
  bsr_code   TEXT,
  receipt_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- One challan per quarter per year; a top-up replaces the row.
  CONSTRAINT advance_tax_unique UNIQUE (user_id, financial_year, quarter, challan_number)
);
CREATE INDEX advance_tax_user_fy_idx ON advance_tax_payments (user_id, financial_year, quarter);
