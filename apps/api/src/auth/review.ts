import { eq } from 'drizzle-orm';
import type { Env } from '../env';
import * as schema from '../db/schema';
import type { Db } from '../lib/db';
import { newId } from '../lib/ids';

/**
 * The App Review login. Store reviewers cannot use Sign in with Apple, their
 * own Google account or a passkey, so the operator can set one review account:
 * REVIEW_EMAIL (a long random address nobody would guess) and REVIEW_CODE
 * (6 digits, what the apps' code field accepts). For that address only:
 *
 * - /api/auth/email/start sends nothing (the address has no mailbox) and
 *   skips the per-address limits;
 * - /api/auth/email/verify with REVIEW_CODE signs straight in to the review
 *   account, without making a passkey.
 *
 * Both are secrets. Unset means there is no review login. The account is an
 * ordinary demo account: it sees only what reviewers put in it.
 */

const CODE_RE = /^\d{6}$/;

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function reviewEmail(env: Env): string | null {
  const email = env.REVIEW_EMAIL?.trim().toLowerCase();
  const code = env.REVIEW_CODE?.trim();
  // A short address could be guessed; a code the apps cannot type is useless.
  if (!email || email.length < 24 || !code || !CODE_RE.test(code)) return null;
  return email;
}

/** True when `email` (already normalized) is the configured review address. */
export function isReviewEmail(env: Env, email: string): boolean {
  const expected = reviewEmail(env);
  return expected !== null && sameText(email, expected);
}

/** True when `code` is the review code. Call only for the review address. */
export function isReviewCode(env: Env, code: string): boolean {
  const expected = env.REVIEW_CODE?.trim() ?? '';
  return CODE_RE.test(expected) && sameText(code.trim(), expected);
}

/**
 * The review account's user id, created on first use. A reviewer may delete
 * the account (App Review tests that): deletion clears the email, so the next
 * sign-in starts a fresh account.
 */
export async function reviewUserId(db: Db, email: string): Promise<string> {
  const existing = await db.select().from(schema.users).where(eq(schema.users.email, email)).get();
  if (existing && !existing.deletedAt) {
    if (existing.isPlaceholder) {
      await db
        .update(schema.users)
        .set({ isPlaceholder: false, emailVerified: true, updatedAt: Date.now() })
        .where(eq(schema.users.id, existing.id))
        .run();
    }
    return existing.id;
  }
  const id = newId();
  const now = Date.now();
  await db.insert(schema.users).values({ id, email, emailVerified: true, name: 'App Review', createdAt: now, updatedAt: now }).run();
  return id;
}
