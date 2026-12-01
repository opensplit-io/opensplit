/** A thin fetch wrapper. Same origin, so the session cookie goes with every call. */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    /** Rate limits: seconds until the request may be tried again (Retry-After). */
    readonly retryAfter: number | null = null,
  ) {
    super(code);
    this.name = 'ApiError';
  }
}

export interface RequestOptions {
  method?: string;
  json?: unknown;
  /** A raw body (a photo upload), sent with `contentType`. */
  body?: Blob;
  contentType?: string;
  signal?: AbortSignal;
}

export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const init: RequestInit = {
    method: options.method ?? (options.json !== undefined || options.body !== undefined ? 'POST' : 'GET'),
    credentials: 'same-origin',
    signal: options.signal ?? null,
  };
  if (options.json !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(options.json);
  } else if (options.body !== undefined) {
    init.headers = { 'Content-Type': options.contentType ?? options.body.type };
    init.body = options.body;
  }
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new ApiError(0, 'offline');
  }
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
  }
  if (!response.ok) {
    const code =
      body && typeof body === 'object' && 'error' in body && typeof (body as { error: unknown }).error === 'string'
        ? (body as { error: string }).error
        : `http_${response.status}`;
    const retryAfter = Number(response.headers.get('Retry-After'));
    throw new ApiError(response.status, code, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null);
  }
  return body as T;
}

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * A client-made id for a new expense or payment, so a retry after a dropped
 * connection does not save it twice. The API accepts [0-9a-z]{16,40}.
 */
export function newClientId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let out = Date.now().toString(36);
  for (const byte of bytes) out += ALPHABET[byte % 36];
  return out;
}
