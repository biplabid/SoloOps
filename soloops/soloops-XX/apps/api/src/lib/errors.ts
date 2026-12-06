import type { ApiError } from '@soloops/shared';

type Code = ApiError['error']['code'];

const STATUS: Record<Code, number> = {
  bad_request: 400,
  validation_failed: 422,
  unauthorized: 401,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  upstream_unavailable: 503,
  internal: 500,
};

/** An error whose message and code are safe to return to the client. */
export class HttpError extends Error {
  readonly code: Code;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: Code, message: string, details?: unknown) {
    super(message);
    this.name = 'HttpError';
    this.code = code;
    this.status = STATUS[code];
    this.details = details;
  }
}

export const badRequest = (m: string, d?: unknown) => new HttpError('bad_request', m, d);
export const notFound = (what = 'resource') => new HttpError('not_found', `${what} not found`);
export const conflict = (m: string, d?: unknown) => new HttpError('conflict', m, d);
export const unauthorized = (m = 'authentication required') => new HttpError('unauthorized', m);
export const upstreamUnavailable = (m: string) => new HttpError('upstream_unavailable', m);

/** Postgres error codes worth translating into a clean 4xx. */
export function fromPgError(err: unknown): HttpError | null {
  const e = err as { code?: string; constraint?: string; detail?: string };
  switch (e?.code) {
    case '23505': // unique_violation
    case '23P01': // exclusion_violation
      return conflict(`duplicate value violates ${e.constraint ?? 'a unique constraint'}`);
    case '23503': // foreign_key_violation
      return badRequest(`referenced record does not exist (${e.constraint ?? 'fk'})`);
    case '23514': // check_violation
      return badRequest(`value violates constraint ${e.constraint ?? ''}`.trim());
    case '22P02': // invalid_text_representation, e.g. a malformed uuid
      return badRequest('malformed identifier or enum value');
    case '57014': // query_canceled
      return new HttpError('upstream_unavailable', 'database query timed out');
    case '53300': // too_many_connections
      return new HttpError('upstream_unavailable', 'database connection limit reached');
    default:
      return null;
  }
}
