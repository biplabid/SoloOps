import { config } from '../config.ts';
import { HttpError, badRequest, upstreamUnavailable } from '../lib/errors.ts';
import { logger } from '../lib/logger.ts';

/**
 * A minimal Google Drive v3 client over fetch.
 *
 * `DRIVE_API_BASE` is configurable so the test suite can point this at a stub
 * server and exercise folder creation, upload, update and the error paths for
 * real, rather than mocking the module and testing nothing.
 */

const FOLDER_MIME = 'application/vnd.google-apps.folder';

export interface DriveFile {
  id: string;
  name?: string;
  webViewLink?: string;
  parents?: string[];
}

/**
 * A Drive response that was not ok. `driveStatus` is Google's HTTP status,
 * kept separately because HttpError.status is the status *we* return to our
 * own client, and the two differ (a Drive 500 is our 503).
 */
export class DriveError extends HttpError {
  readonly driveStatus: number;
  readonly reason: string;

  constructor(driveStatus: number, reason: string, message: string) {
    super(driveStatus === 404 ? 'not_found' : 'upstream_unavailable', message);
    this.name = 'DriveError';
    this.driveStatus = driveStatus;
    this.reason = reason;
  }
}

interface RequestOptions {
  method?: string;
  path: string;
  query?: Record<string, string | undefined>;
  body?: Buffer | string;
  contentType?: string;
  accessToken: string;
  /** Upload endpoints live under a different path prefix. */
  upload?: boolean;
}

function url(o: RequestOptions): string {
  const base = config.DRIVE_API_BASE.replace(/\/$/, '');
  const prefix = o.upload ? '/upload/drive/v3' : '/drive/v3';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(o.query ?? {})) {
    if (v !== undefined) params.set(k, v);
  }
  const qs = params.toString();
  return `${base}${prefix}${o.path}${qs ? `?${qs}` : ''}`;
}

/**
 * Retries 429 and 5xx with exponential backoff; never retries a 4xx that
 * expresses a decision (403 quota, 404 missing) because repeating it just
 * burns the user's API quota to get the same answer.
 */
async function request<T>(o: RequestOptions): Promise<T> {
  const target = url(o);
  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetch(target, {
        method: o.method ?? 'GET',
        headers: {
          authorization: `Bearer ${o.accessToken}`,
          ...(o.contentType ? { 'content-type': o.contentType } : {}),
        },
        // Buffer is a valid fetch body at runtime; newer @types/node lag on it.
        body: o.body as BodyInit | undefined,
        signal: AbortSignal.timeout(config.DRIVE_TIMEOUT_MS),
      });
    } catch (err) {
      if (attempt === maxAttempts) {
        throw upstreamUnavailable(`Google Drive unreachable: ${(err as Error).message}`);
      }
      await sleep(attempt);
      continue;
    }

    if (res.ok) {
      const text = await res.text();
      return (text ? JSON.parse(text) : {}) as T;
    }

    const detail = await res.text();
    const reason = reasonOf(detail);

    if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
      logger.warn({ status: res.status, reason, attempt }, 'drive request retrying');
      await sleep(attempt);
      continue;
    }

    // The single most likely failure in this integration, and the one whose
    // raw message explains nothing about how to fix it.
    if (res.status === 403 && reason === 'storageQuotaExceeded') {
      throw badRequest(
        'Google refused the upload: service accounts have no Drive storage quota and ' +
          'cannot own files. Use DRIVE_AUTH_MODE=oauth, or write into a Workspace ' +
          'shared drive via DRIVE_SHARED_DRIVE_ID.',
      );
    }
    logger.warn({ status: res.status, reason }, 'drive request failed');
    throw new DriveError(res.status, reason, `Google Drive responded ${res.status} (${reason})`);
  }
  throw upstreamUnavailable('Google Drive request exhausted retries');
}

function reasonOf(body: string): string {
  try {
    const parsed = JSON.parse(body) as {
      error?: { errors?: Array<{ reason?: string }>; status?: string; message?: string };
    };
    return (
      parsed.error?.errors?.[0]?.reason ?? parsed.error?.status ?? parsed.error?.message ?? 'unknown'
    );
  } catch {
    return 'unknown';
  }
}

function sleep(attempt: number): Promise<void> {
  const ms = 250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 100);
  return new Promise((r) => setTimeout(r, ms));
}

/** Shared-drive support has to be opted into on every call, or results omit them. */
function sharedDriveParams(sharedDriveId: string | null): Record<string, string | undefined> {
  if (!sharedDriveId) return { supportsAllDrives: 'true' };
  return {
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
    corpora: 'drive',
    driveId: sharedDriveId,
  };
}

/** Escape a value for a Drive query string literal. */
function q(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function findFolder(args: {
  accessToken: string;
  name: string;
  parentId: string | null;
  sharedDriveId: string | null;
}): Promise<DriveFile | null> {
  const clauses = [
    `name = '${q(args.name)}'`,
    `mimeType = '${FOLDER_MIME}'`,
    'trashed = false',
    `'${q(args.parentId ?? (args.sharedDriveId ?? 'root'))}' in parents`,
  ];
  const res = await request<{ files?: DriveFile[] }>({
    accessToken: args.accessToken,
    path: '/files',
    query: {
      q: clauses.join(' and '),
      fields: 'files(id,name)',
      pageSize: '2',
      ...sharedDriveParams(args.sharedDriveId),
    },
  });
  return res.files?.[0] ?? null;
}

export async function createFolder(args: {
  accessToken: string;
  name: string;
  parentId: string | null;
  sharedDriveId: string | null;
}): Promise<DriveFile> {
  return request<DriveFile>({
    accessToken: args.accessToken,
    method: 'POST',
    path: '/files',
    contentType: 'application/json',
    query: { fields: 'id,name', supportsAllDrives: 'true' },
    body: JSON.stringify({
      name: args.name,
      mimeType: FOLDER_MIME,
      parents: [args.parentId ?? args.sharedDriveId ?? 'root'],
    }),
  });
}

/**
 * Build a Drive multipart/related body: a JSON metadata part, then the bytes.
 * Done by hand because the boundary has to be identical in the header and the
 * body, and because streaming is unnecessary for documents this size.
 */
export function multipartBody(
  metadata: unknown,
  content: Buffer,
  mimeType: string,
): { body: Buffer; contentType: string } {
  const boundary = `soloops-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  const head = Buffer.from(
    `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    body: Buffer.concat([head, content, tail]),
    contentType: `multipart/related; boundary=${boundary}`,
  };
}

export async function uploadFile(args: {
  accessToken: string;
  name: string;
  parentId: string;
  mimeType: string;
  content: Buffer;
  sharedDriveId: string | null;
}): Promise<DriveFile> {
  const { body, contentType } = multipartBody(
    { name: args.name, parents: [args.parentId] },
    args.content,
    args.mimeType,
  );
  return request<DriveFile>({
    accessToken: args.accessToken,
    method: 'POST',
    path: '/files',
    upload: true,
    contentType,
    body,
    query: {
      uploadType: 'multipart',
      fields: 'id,name,webViewLink',
      supportsAllDrives: 'true',
    },
  });
}

/**
 * Replace the contents of an existing Drive file.
 *
 * Used when an invoice is re-rendered: updating in place keeps the
 * webViewLink that may already have been sent to a client, where a fresh
 * upload would leave them holding a link to a superseded document.
 */
export async function updateFile(args: {
  accessToken: string;
  fileId: string;
  name: string;
  mimeType: string;
  content: Buffer;
}): Promise<DriveFile> {
  const { body, contentType } = multipartBody({ name: args.name }, args.content, args.mimeType);
  return request<DriveFile>({
    accessToken: args.accessToken,
    method: 'PATCH',
    path: `/files/${encodeURIComponent(args.fileId)}`,
    upload: true,
    contentType,
    body,
    query: {
      uploadType: 'multipart',
      fields: 'id,name,webViewLink',
      supportsAllDrives: 'true',
    },
  });
}

export async function getFile(args: {
  accessToken: string;
  fileId: string;
}): Promise<DriveFile | null> {
  try {
    return await request<DriveFile>({
      accessToken: args.accessToken,
      path: `/files/${encodeURIComponent(args.fileId)}`,
      query: { fields: 'id,name,webViewLink,trashed', supportsAllDrives: 'true' },
    });
  } catch (err) {
    if (err instanceof DriveError && err.driveStatus === 404) return null;
    throw err;
  }
}
