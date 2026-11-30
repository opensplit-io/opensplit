import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';

/** Parse and validate a JSON body. Any problem is a plain 400. */
export async function jsonBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: 'bad_json' });
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw new HTTPException(400, { message: 'bad_request' });
  return result.data;
}

/** A same-app path to return to after a browser sign-in. Anything else becomes "/". */
export function safeRedirectPath(path: string | undefined | null): string {
  if (typeof path !== 'string' || path.length > 500) return '/';
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return '/';
  return path;
}

export function clientIp(c: Context): string | null {
  return c.req.header('CF-Connecting-IP') ?? null;
}
