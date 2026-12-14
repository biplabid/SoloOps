-- Document & artifact storage layer.
--
-- Generated PDFs (invoices, tailored CVs) and uploaded evidence (FIRCs, tax
-- receipts) are pushed to Google Drive, and the resulting file id and
-- webViewLink are recorded here. One generic `documents` table rather than
-- drive_file_id columns on invoices and cv_tailor_runs, because the third
-- folder holds things that have no generated counterpart at all -- a scanned
-- FIRC, a vendor receipt -- and because it keeps one uploader and one row
-- shape for every artifact.

CREATE TYPE document_kind AS ENUM (
  'tailored_cv',
  'invoice',
  'firc',
  'tax_receipt',
  'other'
);

-- A row exists before the upload is attempted, so a failure is a recorded
-- state with an error on it rather than a missing row and a lost file.
CREATE TYPE document_state AS ENUM ('pending', 'stored', 'failed');

CREATE TYPE drive_auth_mode AS ENUM ('oauth', 'service_account');

-- ---------------------------------------------------------------------------
-- Credentials
-- ---------------------------------------------------------------------------

CREATE TABLE drive_credentials (
  user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  auth_mode      drive_auth_mode NOT NULL DEFAULT 'oauth',
  -- Which Google account the files land in. Display only.
  google_email   TEXT,
  -- AES-256-GCM sealed. A refresh token is a long-lived credential and must
  -- never sit in a plaintext column: anyone with read access to this table
  -- would otherwise hold standing access to the user's Drive.
  refresh_token_sealed BYTEA,
  access_token_sealed  BYTEA,
  access_token_expires_at TIMESTAMPTZ,
  scopes         TEXT[] NOT NULL DEFAULT '{}',
  -- Required when auth_mode = 'service_account': a service account has no
  -- storage quota of its own and cannot own files, so it can only write into
  -- a Workspace shared drive. Enforced by the CHECK below.
  shared_drive_id TEXT,
  connected_at   TIMESTAMPTZ,
  last_error     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT drive_credentials_oauth_needs_refresh_token
    CHECK (auth_mode <> 'oauth' OR connected_at IS NULL OR refresh_token_sealed IS NOT NULL),
  CONSTRAINT drive_credentials_sa_needs_shared_drive
    CHECK (auth_mode <> 'service_account' OR shared_drive_id IS NOT NULL)
);

CREATE TRIGGER drive_credentials_updated_at
  BEFORE UPDATE ON drive_credentials
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- Folder cache
-- ---------------------------------------------------------------------------

-- Resolving "SoloOps/02_Invoices" to a folder id costs two Drive list calls.
-- Caching it keeps an upload to one round trip. Rows are disposable: if a
-- folder is deleted in Drive the id 404s, the cache entry is dropped and the
-- hierarchy is recreated on the next attempt.
CREATE TABLE drive_folders (
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  path            TEXT NOT NULL,
  drive_folder_id TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, path)
);

-- ---------------------------------------------------------------------------
-- Documents
-- ---------------------------------------------------------------------------

CREATE TABLE documents (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind          document_kind NOT NULL,

  -- At most one owner. A standalone upload (a receipt not yet matched to a
  -- deduction) has none.
  invoice_id    UUID REFERENCES invoices(id) ON DELETE CASCADE,
  tailor_run_id UUID REFERENCES cv_tailor_runs(id) ON DELETE CASCADE,
  deduction_id  UUID REFERENCES deductions(id) ON DELETE CASCADE,

  filename      TEXT NOT NULL,
  mime_type     TEXT NOT NULL DEFAULT 'application/pdf',
  byte_size     BIGINT NOT NULL CHECK (byte_size >= 0),
  -- Lets a re-render that produced identical bytes skip the upload entirely.
  sha256        CHAR(64) NOT NULL,

  drive_file_id       TEXT,
  drive_web_view_link TEXT,
  drive_folder_id     TEXT,
  drive_folder_path   TEXT,

  state         document_state NOT NULL DEFAULT 'pending',
  error         TEXT,
  attempts      SMALLINT NOT NULL DEFAULT 0,
  uploaded_at   TIMESTAMPTZ,

  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT documents_single_owner CHECK (
    (invoice_id IS NOT NULL)::int
    + (tailor_run_id IS NOT NULL)::int
    + (deduction_id IS NOT NULL)::int <= 1
  ),
  -- A stored document must carry the two things this layer exists to record.
  CONSTRAINT documents_stored_has_drive_ids CHECK (
    state <> 'stored'
    OR (drive_file_id IS NOT NULL AND drive_web_view_link IS NOT NULL)
  )
);

CREATE TRIGGER documents_updated_at
  BEFORE UPDATE ON documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE INDEX documents_user_kind_idx
  ON documents (user_id, kind, created_at DESC);
CREATE INDEX documents_state_idx
  ON documents (user_id, state) WHERE state <> 'stored';

-- One current document per artifact per kind. Re-rendering an invoice updates
-- the same Drive file in place, so the webViewLink already shared with a
-- client keeps working instead of being orphaned by a new upload.
CREATE UNIQUE INDEX documents_invoice_kind_idx
  ON documents (invoice_id, kind) WHERE invoice_id IS NOT NULL;
CREATE UNIQUE INDEX documents_tailor_run_kind_idx
  ON documents (tailor_run_id, kind) WHERE tailor_run_id IS NOT NULL;
CREATE UNIQUE INDEX documents_deduction_kind_idx
  ON documents (deduction_id, kind) WHERE deduction_id IS NOT NULL;
