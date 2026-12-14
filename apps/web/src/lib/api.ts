import type { ApiError } from '@soloops/shared';

/**
 * Thin fetch wrapper over the SoloOps API.
 *
 * Paths are relative so the same build works behind the Vite dev proxy and
 * behind a single production host; VITE_API_BASE_URL overrides that when the
 * API is deployed to its own origin.
 */
const BASE = import.meta.env.VITE_API_BASE_URL ?? '';

/** Error carrying the API's structured code so screens can branch on it. */
export class ApiRequestError extends Error {
  readonly status: number;
  readonly code: ApiError['error']['code'] | 'network' | 'unknown';
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(
    status: number,
    code: ApiRequestError['code'],
    message: string,
    details?: unknown,
    requestId?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** True when retrying unchanged could plausibly succeed. */
  get retryable(): boolean {
    return (
      this.code === 'network' ||
      this.code === 'rate_limited' ||
      this.code === 'upstream_unavailable' ||
      this.status >= 500
    );
  }
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  /** Appended as a query string; undefined and null entries are dropped. */
  params?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
};

function buildUrl(path: string, params?: RequestOptions['params']): string {
  const url = `${BASE}${path}`;
  if (!params) return url;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }
  const qs = search.toString();
  return qs ? `${url}?${qs}` : url;
}

export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, params, signal } = options;

  let response: Response;
  try {
    response = await fetch(buildUrl(path, params), {
      method,
      signal,
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'include',
    });
  } catch (err) {
    // An aborted request is control flow, not a failure to report.
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiRequestError(0, 'network', 'Could not reach the SoloOps API.');
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  let payload: unknown;
  try {
    payload = text ? JSON.parse(text) : undefined;
  } catch {
    payload = undefined;
  }

  if (!response.ok) {
    const envelope = payload as ApiError | undefined;
    throw new ApiRequestError(
      response.status,
      envelope?.error?.code ?? 'unknown',
      envelope?.error?.message ?? `Request failed with status ${response.status}`,
      envelope?.error?.details,
      envelope?.error?.requestId ?? response.headers.get('x-request-id') ?? undefined,
    );
  }

  return payload as T;
}

/**
 * Build an absolute-ish URL for a browser-driven download.
 *
 * PDF endpoints are better reached with a plain `<a href>` than with fetch:
 * the browser streams the bytes, names the file from Content-Disposition and
 * shows its own progress, none of which happens if the response is pulled
 * into JS and turned back into a blob URL. This shares BASE with `request`
 * so both resolve the same way behind the dev proxy and in production.
 */
export function apiUrl(path: string, params?: Record<string, string>): string {
  const qs = params ? new URLSearchParams(params).toString() : '';
  return `${BASE}${path}${qs ? `?${qs}` : ''}`;
}

export const api = {
  get: <T>(path: string, params?: RequestOptions['params'], signal?: AbortSignal) =>
    request<T>(path, { params, signal }),
  post: <T>(path: string, body?: unknown) => request<T>(path, { method: 'POST', body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
  del: (path: string) => request<void>(path, { method: 'DELETE' }),
};
