import { isCurrency } from '@opensplit/core';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';

export const currencySchema = z.string().refine((value) => isCurrency(value), { message: 'unknown_currency' });

/** An integer query parameter, clamped to [min, max]. Anything unreadable gives the fallback. */
export function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = raw === undefined || raw === '' ? Number.NaN : Number(raw);
  if (!Number.isInteger(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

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
