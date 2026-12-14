import { createPrivateKey, createSign, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { config } from '../config.ts';
import { query } from '../db/pool.ts';
import { badRequest, upstreamUnavailable } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';

/**
 * Google authentication for the Drive storage layer.
 *
 * Deliberately no `googleapis` / `google-auth-library` dependency. Both are
 * large, and this project has twice lost a running server to a bundled
 * dependency resolving a path at runtime. What is actually needed is two HTTP
 * calls and an RS256 signature, which node:crypto does natively.
 *
 * Two modes, because the spec asked for both -- but they are not
 * interchangeable:
 *
 *   oauth           Files are created by, and owned by, the user. Works on any
 *                   Google account, including consumer Gmail. The default.
 *
 *   service_account A service account has NO Drive storage quota and cannot
 *                   own files. It can only write into a Workspace shared
 *                   drive. On a consumer @gmail.com account there is no shared
 *                   drive to write into, so this mode cannot work at all --
 *                   every upload fails with 403 storageQuotaExceeded. The
 *                   schema therefore requires a shared_drive_id for this mode,
 *                   and `assertUsableMode` refuses it early with an
 *                   explanation rather than letting it fail per-upload.
 */

/**
 * Overridable (GOOGLE_OAUTH_BASE) so the token exchange can be pointed at a
 * stub. Google's real endpoints need a browser consent step, so injecting
 * this is what makes the upload path testable at all.
 */
function tokenEndpoint(): string {
  return `${config.GOOGLE_OAUTH_BASE.replace(/\/$/, '')}/token`;
}
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';

/**
 * `drive.file` rather than `drive`: it grants access only to files this app
 * itself created, so connecting SoloOps does not hand it the user's whole
 * Drive. The folder hierarchy it creates is its own, so this is sufficient.
 */
export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.file'];

export interface Credential {
  authMode: 'oauth' | 'service_account';
  googleEmail: string | null;
  refreshToken: string | null;
  accessToken: string | null;
  accessTokenExpiresAt: Date | null;
  sharedDriveId: string | null;
  scopes: string[];
  connectedAt: Date | null;
}

// ---------------------------------------------------------------------------
// Sealing
// ---------------------------------------------------------------------------

/**
 * A refresh token grants standing access to the user's Drive until revoked,
 * so it is sealed with AES-256-GCM before it reaches a column. The key comes
 * from DRIVE_TOKEN_KEY (32 bytes, base64). Format is iv(12) || tag(16) ||
 * ciphertext, so one BYTEA holds everything needed to open it again.
 */
function tokenKey(): Buffer {
  const raw = config.DRIVE_TOKEN_KEY;
  if (!raw) {
    throw badRequest(
      'DRIVE_TOKEN_KEY is not set; refusing to store a Google refresh token unsealed',
    );
  }
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw badRequest('DRIVE_TOKEN_KEY must be 32 bytes, base64-encoded');
  }
  return key;
}

export function seal(plaintext: string): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tokenKey(), iv);
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function unseal(sealed: Buffer | null): string | null {
  if (!sealed || sealed.length < 29) return null;
  const iv = sealed.subarray(0, 12);
  const tag = sealed.subarray(12, 28);
  const body = sealed.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', tokenKey(), iv);
  decipher.setAuthTag(tag);
  // Throws if the ciphertext or key is wrong, which is the point: a silently
  // wrong token would surface much later as an opaque Drive 401.
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

// ---------------------------------------------------------------------------
// Mode checks
// ---------------------------------------------------------------------------

export function isConfigured(): boolean {
  if (config.DRIVE_AUTH_MODE === 'service_account') {
    return Boolean(config.DRIVE_SA_CLIENT_EMAIL && config.DRIVE_SA_PRIVATE_KEY);
  }
  return Boolean(config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET);
}

/**
 * Explains why a configuration cannot work, or returns null if it can.
 * Returned to the client in DriveStatus.warning rather than thrown, so the
 * status endpoint can describe a broken setup instead of erroring.
 */
export function modeWarning(sharedDriveId: string | null): string | null {
  if (config.DRIVE_AUTH_MODE !== 'service_account') return null;
  if (sharedDriveId ?? config.DRIVE_SHARED_DRIVE_ID) return null;
  return (
    'DRIVE_AUTH_MODE=service_account requires a Google Workspace shared drive: ' +
    'service accounts have no Drive storage quota and cannot own files, so ' +
    'uploads fail with 403 storageQuotaExceeded. Set DRIVE_SHARED_DRIVE_ID, ' +
    'or use DRIVE_AUTH_MODE=oauth (the only option on a consumer Gmail account).'
  );
}

// ---------------------------------------------------------------------------
// OAuth
// ---------------------------------------------------------------------------

export function authUrl(state: string): string {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_REDIRECT_URI) {
    throw badRequest('GOOGLE_CLIENT_ID and GOOGLE_REDIRECT_URI must be set');
  }
  const params = new URLSearchParams({
    client_id: config.GOOGLE_CLIENT_ID,
    redirect_uri: config.GOOGLE_REDIRECT_URI,
    response_type: 'code',
    scope: DRIVE_SCOPES.join(' '),
    // offline + consent: without both, Google returns no refresh token on a
    // repeat authorisation, and the connection silently expires in an hour.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

async function postToken(body: Record<string, string>): Promise<{
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  id_token?: string;
}> {
  let res: Response;
  try {
    res = await fetch(tokenEndpoint(), {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(config.DRIVE_TIMEOUT_MS),
    });
  } catch (err) {
    throw upstreamUnavailable(`Google token endpoint unreachable: ${(err as Error).message}`);
  }
  const text = await res.text();
  if (!res.ok) {
    // The body names the cause (invalid_grant for a revoked token, which the
    // user has to fix by reconnecting) but can echo request values, so only
    // the error code is surfaced.
    let code = 'unknown_error';
    try {
      code = String((JSON.parse(text) as { error?: string }).error ?? code);
    } catch {
      /* non-JSON error body */
    }
    logger.warn({ status: res.status, code }, 'google token exchange failed');
    if (code === 'invalid_grant') {
      throw badRequest('Google refused the stored credential (invalid_grant); reconnect Drive');
    }
    throw upstreamUnavailable(`Google token exchange failed: ${code}`);
  }
  return JSON.parse(text) as { access_token: string; expires_in: number; refresh_token?: string };
}

/** Exchange an authorisation code for tokens. */
export async function exchangeCode(code: string): Promise<{
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  email: string | null;
}> {
  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET || !config.GOOGLE_REDIRECT_URI) {
    throw badRequest('Google OAuth client is not configured');
  }
  const token = await postToken({
    code,
    client_id: config.GOOGLE_CLIENT_ID,
    client_secret: config.GOOGLE_CLIENT_SECRET,
    redirect_uri: config.GOOGLE_REDIRECT_URI,
    grant_type: 'authorization_code',
  });
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? null,
    expiresAt: new Date(Date.now() + token.expires_in * 1000),
    email: emailFromIdToken((token as { id_token?: string }).id_token),
  };
}

/**
 * Read the email out of an id_token without verifying it.
 *
 * Safe here only because the token came straight from Google's token endpoint
 * over TLS in the call above, and the value is used for display only -- never
 * for authorisation. It is not a general-purpose JWT verifier and must not be
 * used as one.
 */
function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  const payload = idToken.split('.')[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: string;
    };
    return json.email ?? null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Service account (JWT bearer)
// ---------------------------------------------------------------------------

async function serviceAccountToken(): Promise<{ accessToken: string; expiresAt: Date }> {
  const email = config.DRIVE_SA_CLIENT_EMAIL;
  const rawKey = config.DRIVE_SA_PRIVATE_KEY;
  if (!email || !rawKey) throw badRequest('Drive service account is not configured');

  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claims = {
    iss: email,
    scope: DRIVE_SCOPES.join(' '),
    aud: tokenEndpoint(),
    iat: now,
    exp: now + 3600,
    // Domain-wide delegation, when a subject is configured: the service
    // account then acts as that user and the files land in their quota.
    ...(config.DRIVE_SA_SUBJECT ? { sub: config.DRIVE_SA_SUBJECT } : {}),
  };
  const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const signingInput = `${b64(header)}.${b64(claims)}`;

  // Keys pasted into an env var arrive with literal \n sequences.
  const pem = rawKey.includes('\\n') ? rawKey.replace(/\\n/g, '\n') : rawKey;
  const signature = createSign('RSA-SHA256')
    .update(signingInput)
    .sign(createPrivateKey(pem))
    .toString('base64url');

  const token = await postToken({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: `${signingInput}.${signature}`,
  });
  return {
    accessToken: token.access_token,
    expiresAt: new Date(Date.now() + token.expires_in * 1000),
  };
}

// ---------------------------------------------------------------------------
// Credential storage and access tokens
// ---------------------------------------------------------------------------

interface CredentialRow {
  authMode: 'oauth' | 'service_account';
  googleEmail: string | null;
  refreshTokenSealed: Buffer | null;
  accessTokenSealed: Buffer | null;
  accessTokenExpiresAt: Date | null;
  sharedDriveId: string | null;
  scopes: string[];
  connectedAt: Date | null;
}

export async function loadCredential(userId: string): Promise<Credential | null> {
  const { rows } = await query<CredentialRow>(
    `SELECT auth_mode AS "authMode", google_email AS "googleEmail",
            refresh_token_sealed AS "refreshTokenSealed",
            access_token_sealed AS "accessTokenSealed",
            access_token_expires_at AS "accessTokenExpiresAt",
            shared_drive_id AS "sharedDriveId", scopes,
            connected_at AS "connectedAt"
       FROM drive_credentials WHERE user_id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    authMode: row.authMode,
    googleEmail: row.googleEmail,
    refreshToken: unseal(row.refreshTokenSealed),
    accessToken: unseal(row.accessTokenSealed),
    accessTokenExpiresAt: row.accessTokenExpiresAt,
    sharedDriveId: row.sharedDriveId,
    scopes: row.scopes ?? [],
    connectedAt: row.connectedAt,
  };
}

export async function saveOauthCredential(
  userId: string,
  input: { accessToken: string; refreshToken: string | null; expiresAt: Date; email: string | null },
): Promise<void> {
  // A repeat consent can omit the refresh token; keep the stored one rather
  // than nulling it and breaking the connection.
  await query(
    `INSERT INTO drive_credentials
       (user_id, auth_mode, google_email, refresh_token_sealed,
        access_token_sealed, access_token_expires_at, scopes, connected_at, last_error)
     VALUES ($1, 'oauth', $2, $3, $4, $5, $6, now(), NULL)
     ON CONFLICT (user_id) DO UPDATE SET
       auth_mode = 'oauth',
       google_email = COALESCE(EXCLUDED.google_email, drive_credentials.google_email),
       refresh_token_sealed =
         COALESCE(EXCLUDED.refresh_token_sealed, drive_credentials.refresh_token_sealed),
       access_token_sealed = EXCLUDED.access_token_sealed,
       access_token_expires_at = EXCLUDED.access_token_expires_at,
       scopes = EXCLUDED.scopes,
       connected_at = now(),
       last_error = NULL`,
    [
      userId,
      input.email,
      input.refreshToken ? seal(input.refreshToken) : null,
      seal(input.accessToken),
      input.expiresAt,
      DRIVE_SCOPES,
    ],
  );
}

export async function recordError(userId: string, message: string): Promise<void> {
  await query('UPDATE drive_credentials SET last_error = $2 WHERE user_id = $1', [
    userId,
    message.slice(0, 500),
  ]);
}

export async function disconnect(userId: string): Promise<void> {
  await query('DELETE FROM drive_credentials WHERE user_id = $1', [userId]);
  await query('DELETE FROM drive_folders WHERE user_id = $1', [userId]);
}

/** Refresh a minute early, so a token cannot expire mid-upload. */
const EXPIRY_SKEW_MS = 60_000;

/**
 * Return a usable access token, refreshing if necessary.
 *
 * In service_account mode no stored credential is needed -- the key in the
 * environment is the credential -- so this works before any user has
 * connected.
 */
export async function accessTokenFor(userId: string): Promise<{
  accessToken: string;
  sharedDriveId: string | null;
}> {
  if (config.DRIVE_AUTH_MODE === 'service_account') {
    const sharedDriveId = config.DRIVE_SHARED_DRIVE_ID ?? null;
    const warning = modeWarning(sharedDriveId);
    if (warning) throw badRequest(warning);
    const { accessToken } = await serviceAccountToken();
    return { accessToken, sharedDriveId };
  }

  const cred = await loadCredential(userId);
  if (!cred || !cred.refreshToken) {
    throw badRequest('Google Drive is not connected; authorise it at GET /api/drive/auth/url');
  }
  if (
    cred.accessToken &&
    cred.accessTokenExpiresAt &&
    cred.accessTokenExpiresAt.getTime() - EXPIRY_SKEW_MS > Date.now()
  ) {
    return { accessToken: cred.accessToken, sharedDriveId: cred.sharedDriveId };
  }

  if (!config.GOOGLE_CLIENT_ID || !config.GOOGLE_CLIENT_SECRET) {
    throw badRequest('Google OAuth client is not configured');
  }
  const token = await postToken({
    client_id: config.GOOGLE_CLIENT_ID,
    client_secret: config.GOOGLE_CLIENT_SECRET,
    refresh_token: cred.refreshToken,
    grant_type: 'refresh_token',
  });
  const expiresAt = new Date(Date.now() + token.expires_in * 1000);
  await query(
    `UPDATE drive_credentials
        SET access_token_sealed = $2, access_token_expires_at = $3, last_error = NULL
      WHERE user_id = $1`,
    [userId, seal(token.access_token), expiresAt],
  );
  return { accessToken: token.access_token, sharedDriveId: cred.sharedDriveId };
}
