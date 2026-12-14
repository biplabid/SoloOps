import { resolve } from 'node:path';
import { z } from 'zod';

/**
 * Runtime configuration. Two supported ways to reach Cloud SQL:
 *
 *  1. Unix socket (Cloud Run / App Engine with the Cloud SQL connection added):
 *     set INSTANCE_CONNECTION_NAME, and pg connects over
 *     /cloudsql/<project>:<region>:<instance>.
 *  2. TCP (local dev through cloud-sql-proxy, or a private IP):
 *     set PGHOST/PGPORT.
 *
 * DATABASE_URL overrides both when present.
 */
/**
 * An optional string where an empty value means "not set".
 *
 * A `.env` file written from a template is full of `KEY=` lines, and a bare
 * `z.string().optional()` reads those as the empty string -- which is
 * present, so `GOOGLE_CLIENT_SECRET=` would make the Drive layer report
 * itself configured and then fail at the first call with an opaque
 * `invalid_client` from Google. Treating empty as absent makes a
 * half-filled template behave like an unfilled one.
 */
const optionalEnv = () =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().optional());

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(8080),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  DATABASE_URL: z.string().optional(),
  INSTANCE_CONNECTION_NAME: z.string().optional(),
  DB_SOCKET_DIR: z.string().default('/cloudsql'),
  PGHOST: z.string().default('127.0.0.1'),
  PGPORT: z.coerce.number().int().default(5432),
  PGUSER: z.string().default('soloops_app'),
  PGPASSWORD: z.string().optional(),
  PGDATABASE: z.string().default('soloops'),
  PGSSLMODE: z.enum(['disable', 'require', 'no-verify']).default('disable'),
  PG_POOL_MAX: z.coerce.number().int().min(1).max(100).default(5),

  /** Comma-separated allowed origins for the browser client. */
  CORS_ORIGINS: z.string().default('http://localhost:5173'),

  /**
   * Until real auth is wired (see src/middleware/auth.ts), requests are scoped
   * to this user id. Required in production only if AUTH_MODE=dev.
   */
  AUTH_MODE: z.enum(['dev', 'header', 'jwt']).default('dev'),
  DEV_USER_ID: z.string().uuid().default('00000000-0000-4000-8000-000000000001'),
  JWT_ISSUER: z.string().optional(),
  JWT_AUDIENCE: z.string().optional(),
  JWKS_URI: z.string().url().optional(),

  /** CV tailoring falls back to deterministic heuristics when unset. */
  // Trimmed: a key saved with `echo` or a text editor often carries a
  // trailing newline, which the API rejects as an invalid key.
  ANTHROPIC_API_KEY: z.string().trim().optional(),
  CV_TAILOR_MODEL: z.string().default('claude-opus-5-5'),
  /** Effort for the tailoring call; rewriting bullets does not need `high`. */
  CV_TAILOR_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('low'),
  /**
   * Effort for base-CV import. Transcription with judgement about where one
   * role ends and the next begins; `medium` is the model's own default.
   */
  CV_IMPORT_EFFORT: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('medium'),

  /** FX provider for the dual-currency pill; cached in the fx_rates table. */
  FX_API_URL: z.string().url().default('https://api.frankfurter.app/latest'),
  FX_CACHE_TTL_SECONDS: z.coerce.number().int().default(3600),

  /**
   * Google Drive document storage.
   *
   * `oauth` is the default and the only mode that works on a consumer Gmail
   * account: a service account has no Drive storage quota and cannot own
   * files, so `service_account` additionally requires a Workspace shared
   * drive to write into (DRIVE_SHARED_DRIVE_ID).
   */
  DRIVE_AUTH_MODE: z.enum(['oauth', 'service_account']).default('oauth'),

  /** The owner's display name and email, shown in the header's user menu. */
  OWNER_NAME: optionalEnv(),
  OWNER_EMAIL: optionalEnv(),
  GOOGLE_CLIENT_ID: optionalEnv(),
  GOOGLE_CLIENT_SECRET: optionalEnv(),
  GOOGLE_REDIRECT_URI: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().url().optional(),
  ),
  DRIVE_SA_CLIENT_EMAIL: optionalEnv(),
  DRIVE_SA_PRIVATE_KEY: optionalEnv(),
  /** Subject to impersonate via domain-wide delegation (Workspace only). */
  DRIVE_SA_SUBJECT: optionalEnv(),
  DRIVE_SHARED_DRIVE_ID: optionalEnv(),
  /**
   * 32 bytes, base64. Seals the stored Google refresh token at rest.
   *
   * Validated here rather than at first use: a `.env` written by copying the
   * template's `DRIVE_TOKEN_KEY=$(openssl rand -base64 32)` line stores that
   * text literally -- a .env file is not a shell and performs no command
   * substitution -- and the resulting key silently fails to decode.
   */
  DRIVE_TOKEN_KEY: optionalEnv().refine(
    (v) => v === undefined || Buffer.from(v, 'base64').length === 32,
    'DRIVE_TOKEN_KEY must be 32 bytes, base64-encoded. Generate one by RUNNING ' +
      '`openssl rand -base64 32` and pasting the result; a .env file does not ' +
      'expand $(...) command substitution.',
  ),
  /**
   * Overridden in tests to point at a stub Drive server. Google's real
   * endpoints cannot be exercised without a browser consent step, so making
   * these two injectable is what allows the upload path to be tested at all.
   */
  DRIVE_API_BASE: z.string().url().default('https://www.googleapis.com'),
  GOOGLE_OAUTH_BASE: z.string().url().default('https://oauth2.googleapis.com'),
  DRIVE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(20_000),
  /** Cap on a single uploaded receipt, before base64 expansion. */
  DRIVE_MAX_UPLOAD_BYTES: z.coerce.number().int().min(1024).default(10 * 1024 * 1024),
});

export type Config = z.infer<typeof Env> & {
  isProd: boolean;
  corsOrigins: string[];
};

/**
 * Load `apps/api/.env` into process.env, if it exists.
 *
 * The README tells you to create this file and nothing was reading it, so
 * every documented local setup produced an unconfigured server -- the first
 * symptom being `SASL: client password must be a string` from pg, which reads
 * as a driver fault rather than a missing file.
 *
 * Resolved relative to this module rather than the working directory, so it
 * works whether run from the repo root (npm workspace scripts), from
 * apps/api, or from the esbuild bundle in dist/ -- `../.env` lands on
 * apps/api/.env in all three. Missing is the normal case in a container, so
 * ENOENT is ignored; anything else (an unreadable or malformed file) is worth
 * failing on.
 *
 * Note that process.loadEnvFile does not overwrite variables already present
 * in the environment, so a real environment variable still beats the file and
 * Cloud Run's injected configuration is never shadowed by a stray .env in the
 * image.
 */
function loadEnvFile(): void {
  const envPath = resolve(import.meta.dirname, '../.env');
  try {
    process.loadEnvFile(envPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
  }
}

function load(): Config {
  loadEnvFile();
  const parsed = Env.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  const env = parsed.data;

  if (env.NODE_ENV === 'production' && env.AUTH_MODE === 'dev') {
    // Loud, because shipping this open would scope every request to one user.
    console.warn(
      '[config] AUTH_MODE=dev in production: all requests resolve to DEV_USER_ID. Set AUTH_MODE=jwt.',
    );
  }

  return {
    ...env,
    isProd: env.NODE_ENV === 'production',
    corsOrigins: expandLoopback(
      env.CORS_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  };
}

/**
 * Accept both loopback spellings of any configured localhost origin.
 *
 * `http://localhost:5173` and `http://127.0.0.1:5173` are the same server,
 * but they are different Origins, so configuring one and browsing the other
 * gets every request rejected -- and because Vite proxies `/api`, the failure
 * surfaces as a 500 from the API rather than a recognisable CORS message in
 * the browser. Only loopback is expanded; a real hostname is left exactly as
 * configured, so this cannot widen a production allowlist.
 */
function expandLoopback(origins: string[]): string[] {
  const out = new Set(origins);
  for (const origin of origins) {
    if (origin.includes('//localhost')) out.add(origin.replace('//localhost', '//127.0.0.1'));
    if (origin.includes('//127.0.0.1')) out.add(origin.replace('//127.0.0.1', '//localhost'));
  }
  return [...out];
}

export const config = load();
