import type { MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../app-env';
import { loadUser, type UserRow } from '../auth/users';
import type { Env } from '../env';
import { assertSameOrigin } from './session';

/** The operator emails from ADMIN_EMAILS, trimmed and lowercased. */
export function adminEmails(env: Pick<Env, 'ADMIN_EMAILS'>): Set<string> {
  return new Set(
    (env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((email) => email.trim().toLowerCase())
      .filter((email) => email.includes('@')),
  );
}

/** An admin has a verified email on the ADMIN_EMAILS list, and an account that is not deleted. */
export function isAdmin(env: Pick<Env, 'ADMIN_EMAILS'>, user: Pick<UserRow, 'email' | 'emailVerified' | 'deletedAt'>): boolean {
  if (!user.email || !user.emailVerified || user.deletedAt) return false;
  return adminEmails(env).has(user.email.toLowerCase());
}

/**
 * Needs a signed-in admin. Anyone else who is signed in gets 404, so the
 * admin endpoints look like they do not exist.
 */
export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.var.userId) throw new HTTPException(401, { message: 'unauthorized' });
  assertSameOrigin(c);
  const user = await loadUser(c.var.db, c.var.userId);
  if (!isAdmin(c.env, user)) throw new HTTPException(404, { message: 'not_found' });
  await next();
};
