import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import type { Env } from '../../src/env';
import { app } from '../../src/index';

export const ORIGIN = 'http://localhost:5173';
export const testEnv = env as unknown as Env;

export interface CallOptions {
  method?: string;
  /** JSON body; sets Content-Type and defaults the method to POST. */
  json?: unknown;
  /** Raw body (for form posts). */
  body?: BodyInit;
  headers?: Record<string, string>;
  /** Bearer token (app session). */
  token?: string;
  /** Cookie header (web session). */
  cookie?: string;
  /** Send an Origin header (needed for cookie-session writes). Default: the app origin when a cookie is sent. */
  origin?: string | null;
  env?: Partial<Env>;
}

/** Call the Worker in-process, inside the Workers runtime. */
export async function call(path: string, options: CallOptions = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  let body = options.body;
  if (options.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(options.json);
  }
  if (options.token) headers.set('Authorization', `Bearer ${options.token}`);
  if (options.cookie) headers.set('Cookie', options.cookie);
  const origin = options.origin === undefined ? (options.cookie ? ORIGIN : null) : options.origin;
  if (origin) headers.set('Origin', origin);

  const method = options.method ?? (body !== undefined ? 'POST' : 'GET');
  const request = new Request(ORIGIN + path, { method, headers, body });
  const ctx = createExecutionContext();
  const response = await app.fetch(request, { ...testEnv, ...options.env }, ctx);
  await waitOnExecutionContext(ctx);
  return response;
}

export async function json<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

/** name=value pairs from Set-Cookie, ready for a Cookie header. */
export function cookiesFrom(response: Response): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of response.headers.getSetCookie()) {
    const pair = line.split(';')[0] ?? '';
    const index = pair.indexOf('=');
    if (index > 0) result[pair.slice(0, index)] = pair.slice(index + 1);
  }
  return result;
}

export function cookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .filter(([, value]) => value !== '')
    .map(([name, value]) => `${name}=${value}`)
    .join('; ');
}

let counter = 0;
/** A unique email per test, since tests in one file share a database. */
export function uniqueEmail(prefix = 'user'): string {
  counter += 1;
  return `${prefix}${counter}.${Date.now()}@example.com`;
}
