import { and, eq, isNull } from 'drizzle-orm';
import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../app-env';
import * as schema from '../db/schema';
import { getDb } from './db';
import { newToken, sha256 } from './ids';

export const SESSION_COOKIE = 'os_session';
const DAY = 24 * 60 * 60 * 1000;
const COOKIE_TTL = 30 * DAY;
const BEARER_TTL = 90 * DAY;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type SessionKind = 'cookie' | 'bearer';

export function isHttps(c: Context<AppEnv>): boolean {
  return c.env.APP_ORIGIN.startsWith('https://');
}

/**
 * Start a session. The token is returned (bearer) or set as an HttpOnly cookie;
 * only its SHA-256 hash is stored.
 */
export async function createSession(c: Context<AppEnv>, userId: string, kind: SessionKind): Promise<string> {
  const token = newToken();
  const now = Date.now();
  const ttl = kind === 'cookie' ? COOKIE_TTL : BEARER_TTL;
  await c.var.db.insert(schema.sessions).values({
    id: await sha256(token),
    userId,
    kind,
    userAgent: c.req.header('User-Agent')?.slice(0, 200) ?? null,
    createdAt: now,
    lastSeenAt: now,
    expiresAt: now + ttl,
  });
  if (kind === 'cookie') {
    setCookie(c, SESSION_COOKIE, token, {
      httpOnly: true,
      secure: isHttps(c),
      sameSite: 'Lax',
      path: '/',
      maxAge: Math.floor(ttl / 1000),
    });
  }
  return token;
}

/** Reads the cookie or bearer token on every request and sets c.var.userId. */
export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const db = getDb(c.env.DB);
  c.set('db', db);
  c.set('userId', null);
  c.set('sessionId', null);
  c.set('authKind', null);

  const header = c.req.header('Authorization');
  let token: string | undefined;
  let kind: SessionKind;
  if (header?.startsWith('Bearer ')) {
    token = header.slice(7).trim();
    kind = 'bearer';
  } else {
    token = getCookie(c, SESSION_COOKIE);
    kind = 'cookie';
  }

  if (token) {
    const id = await sha256(token);
    const now = Date.now();
    const row = await db
      .select({ session: schema.sessions })
      .from(schema.sessions)
      .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
      .where(and(eq(schema.sessions.id, id), isNull(schema.users.deletedAt)))
      .get();
    if (row && row.session.kind === kind && row.session.expiresAt > now) {
      c.set('userId', row.session.userId);
      c.set('sessionId', id);
      c.set('authKind', kind);
      // Sliding expiry, written at most once a day per session.
      if (now - row.session.lastSeenAt > DAY) {
        const ttl = kind === 'cookie' ? COOKIE_TTL : BEARER_TTL;
        c.executionCtx.waitUntil(
          db
            .update(schema.sessions)
            .set({ lastSeenAt: now, expiresAt: now + ttl })
            .where(eq(schema.sessions.id, id))
            .run()
            .then(() => undefined),
        );
      }
    }
  }
  await next();
};

/** CSRF guard for cookie sessions (on top of SameSite=Lax): a write must come from the app's origin. */
export function assertSameOrigin(c: Context<AppEnv>): void {
  if (c.var.authKind === 'cookie' && !SAFE_METHODS.has(c.req.method)) {
    if (c.req.header('Origin') !== c.env.APP_ORIGIN) throw new HTTPException(403, { message: 'bad_origin' });
  }
}

/** Needs a signed-in user. */
export const requireUser: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.userId) throw new HTTPException(401, { message: 'unauthorized' });
  assertSameOrigin(c);
  await next();
};

export function currentUserId(c: Context<AppEnv>): string {
  const id = c.var.userId;
  if (!id) throw new HTTPException(401, { message: 'unauthorized' });
  return id;
}

export async function destroySession(c: Context<AppEnv>): Promise<void> {
  if (c.var.sessionId) {
    await c.var.db.delete(schema.sessions).where(eq(schema.sessions.id, c.var.sessionId)).run();
  }
  if (c.var.authKind === 'cookie') deleteCookie(c, SESSION_COOKIE, { path: '/' });
}
