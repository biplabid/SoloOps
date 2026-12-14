/**
 * Same-origin JSON client for the SoloOps API.
 *
 * The app sits behind Identity-Aware Proxy. When the IAP session expires, an
 * XHR is answered with a redirect to Google sign-in that fetch cannot follow
 * cross-origin; `redirect: 'manual'` surfaces that as an opaque redirect, and
 * the only correct recovery is a full page load so IAP can re-authenticate.
 */
export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  requestId?: string;
  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

function withQuery(path: string, query?: Query): string {
  if (!query) return path;
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

async function request<T>(method: string, path: string, body?: unknown, query?: Query): Promise<T> {
  let res: Response;
  try {
    res = await fetch(withQuery(`/api${path}`, query), {
      method,
      credentials: 'same-origin',
      redirect: 'manual',
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, 'network', 'Network error - check your connection.');
  }

  if (res.type === 'opaqueredirect' || res.status === 401) {
    sessionExpired();
    throw new ApiError(401, 'unauthorized', 'Your sign-in expired. Reloading...');
  }
  if (res.status === 204) return undefined as T;

  const text = await res.text();
  let data: unknown = undefined;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    // An HTML body here is IAP or a proxy, not the API.
    if (!res.ok) throw new ApiError(res.status, 'internal', `Unexpected response (${res.status}).`);
  }
  if (!res.ok) {
    const e = (data as { error?: { code?: string; message?: string; details?: unknown; requestId?: string } })
      ?.error;
    throw new ApiError(res.status, e?.code ?? 'internal', e?.message ?? `Request failed (${res.status})`, e?.details, e?.requestId);
  }
  return data as T;
}

let reloading = false;
function sessionExpired() {
  if (reloading) return;
  reloading = true;
  setTimeout(() => window.location.reload(), 800);
}

export const api = {
  get: <T>(path: string, query?: Query) => request<T>('GET', path, undefined, query),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body ?? {}),
  patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, body),
  put: <T>(path: string, body: unknown) => request<T>('PUT', path, body),
  del: <T = void>(path: string) => request<T>('DELETE', path),
};

/** Human-readable message for any thrown value, including validation details. */
export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.code === 'validation_failed' && Array.isArray(err.details)) {
      const first = (err.details as { path: string; message: string }[])[0];
      if (first) return `${first.path || 'request'}: ${first.message}`;
    }
    return err.message;
  }
  return err instanceof Error ? err.message : 'Something went wrong.';
}
