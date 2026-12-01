import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import * as schema from '../db/schema';
import type { Env } from '../env';
import type { Db } from '../lib/db';
import { emailTransport } from '../lib/email';
import { renderEmail } from '../lib/email-layout';
import { newId, sha256 } from '../lib/ids';

/**
 * 6-digit email codes. A code ONLY confirms that the person owns the mailbox,
 * so they may create a passkey (new account, placeholder claim or recovery).
 * A code never starts a session by itself.
 */
export const CODE_TTL = 10 * 60 * 1000;
/** Wrong guesses allowed per code. With 5 codes an hour, that is 25 guesses at a 1-in-a-million code. */
export const MAX_ATTEMPTS = 5;
/** One code per address per minute: the apps show a countdown until the next one. */
export const CODE_COOLDOWN = 60 * 1000;
export const MAX_CODES_PER_EMAIL_HOUR = 5;
/** Caps guesses at one address to 50 a day (10 codes × 5 tries) against a 1-in-a-million code. */
export const MAX_CODES_PER_EMAIL_DAY = 10;
export const MAX_CODES_PER_IP_HOUR = 20;
export const MAX_CODES_PER_IP_DAY = 50;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

/**
 * A 429 that says how long to wait (seconds), as `retryAfter` in the JSON body
 * and as a Retry-After header, so the apps can show a countdown.
 */
export function waitError(code: 'code_cooldown' | 'too_many_codes', waitMs: number): HTTPException {
  return new HTTPException(429, { message: code, cause: { retryAfter: Math.max(1, Math.ceil(waitMs / 1000)) } });
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  const value = email.trim().toLowerCase();
  if (value.length > 254 || !EMAIL_RE.test(value)) throw new HTTPException(400, { message: 'bad_email' });
  return value;
}

/** A uniform random 6-digit code (rejection sampling, no modulo bias). */
function randomCode(): string {
  const limit = 4_294_000_000; // largest multiple of 1e6 below 2^32
  const buffer = new Uint32Array(1);
  let value: number;
  do {
    crypto.getRandomValues(buffer);
    value = buffer[0]!;
  } while (value >= limit);
  return String(value % 1_000_000).padStart(6, '0');
}

function hashCode(email: string, code: string): Promise<string> {
  return sha256(`email-code:${email}:${code}`);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Send a code. Always looks the same to the caller (no account enumeration):
 * the response does not say whether the address has an account, and the
 * limits below apply the same way to every address.
 *
 * Limits: one code a minute, 5 an hour and 10 a day per address (so nobody
 * floods someone's inbox, or guesses their way in: 50 guesses a day at a
 * 1-in-a-million code), and 20 an hour and 50 a day per IP address (so one
 * machine cannot spray codes at many addresses). Wrong guesses are limited
 * per code in useCode().
 */
export async function issueCode(db: Db, env: Env, email: string, ip: string | null): Promise<{ resendIn: number }> {
  const now = Date.now();

  const today = await db
    .select({ createdAt: schema.emailCodes.createdAt })
    .from(schema.emailCodes)
    .where(and(eq(schema.emailCodes.email, email), gt(schema.emailCodes.createdAt, now - DAY)))
    .orderBy(desc(schema.emailCodes.createdAt))
    .all();
  const recent = today.filter((r) => r.createdAt > now - HOUR);
  const newest = today[0]?.createdAt;
  if (newest !== undefined && newest > now - CODE_COOLDOWN) throw waitError('code_cooldown', newest + CODE_COOLDOWN - now);
  if (recent.length >= MAX_CODES_PER_EMAIL_HOUR) throw waitError('too_many_codes', recent[MAX_CODES_PER_EMAIL_HOUR - 1]!.createdAt + HOUR - now);
  if (today.length >= MAX_CODES_PER_EMAIL_DAY) throw waitError('too_many_codes', today[MAX_CODES_PER_EMAIL_DAY - 1]!.createdAt + DAY - now);

  if (ip) {
    const fromIp = await db
      .select({ createdAt: schema.emailCodes.createdAt })
      .from(schema.emailCodes)
      .where(and(eq(schema.emailCodes.ip, ip), gt(schema.emailCodes.createdAt, now - DAY)))
      .orderBy(desc(schema.emailCodes.createdAt))
      .all();
    const lastHour = fromIp.filter((r) => r.createdAt > now - HOUR);
    if (lastHour.length >= MAX_CODES_PER_IP_HOUR) throw waitError('too_many_codes', lastHour[MAX_CODES_PER_IP_HOUR - 1]!.createdAt + HOUR - now);
    if (fromIp.length >= MAX_CODES_PER_IP_DAY) throw waitError('too_many_codes', fromIp[MAX_CODES_PER_IP_DAY - 1]!.createdAt + DAY - now);
  }

  const user = await db.select().from(schema.users).where(eq(schema.users.email, email)).get();
  const isRecovery = !!user && !user.isPlaceholder && !user.deletedAt;
  const code = randomCode();

  await db.batch([
    // A new code makes every older unused code for this address useless.
    db
      .update(schema.emailCodes)
      .set({ consumedAt: now })
      .where(and(eq(schema.emailCodes.email, email), isNull(schema.emailCodes.consumedAt))),
    db.insert(schema.emailCodes).values({
      id: newId(),
      email,
      codeHash: await hashCode(email, code),
      purpose: isRecovery ? 'passkey_recovery' : 'passkey_register',
      ip,
      createdAt: now,
      expiresAt: now + CODE_TTL,
    }),
  ]);

  const resendIn = CODE_COOLDOWN / 1000;
  // Recovery switched off: record the request (rate limit) but send nothing.
  if (isRecovery && user.emailRecoveryDisabled) return { resendIn };

  const name = env.RP_NAME;
  const action = isRecovery ? `add a new passkey to your ${name} account` : `create your ${name} account`;
  const body = renderEmail({
    origin: env.APP_ORIGIN,
    preheader: `Your ${name} code is ${code}.`,
    title: isRecovery ? 'Your code to get back in' : 'Confirm your email',
    lines: [{ text: `Enter this code to ${action}. It works for 10 minutes.` }],
    code,
    footer: 'If you did not ask for this code, ignore this email. Nobody can sign in with this code alone.',
  });
  await emailTransport(env).send({ to: email, subject: `${code} is your ${name} code`, ...body });
  return { resendIn };
}

/**
 * Check a code and consume it. Wrong guesses count against the code; after
 * MAX_ATTEMPTS it stops working. Returns the code's purpose.
 */
export async function useCode(db: Db, email: string, code: string): Promise<'passkey_register' | 'passkey_recovery'> {
  if (!/^\d{6}$/.test(code)) throw new HTTPException(400, { message: 'code_invalid' });
  const now = Date.now();
  const row = await db
    .select()
    .from(schema.emailCodes)
    .where(and(eq(schema.emailCodes.email, email), isNull(schema.emailCodes.consumedAt)))
    .orderBy(desc(schema.emailCodes.createdAt))
    .get();
  if (!row || row.expiresAt <= now || row.attempts >= MAX_ATTEMPTS) {
    throw new HTTPException(400, { message: 'code_invalid' });
  }
  if (!constantTimeEqual(await hashCode(email, code), row.codeHash)) {
    await db
      .update(schema.emailCodes)
      .set({ attempts: row.attempts + 1 })
      .where(eq(schema.emailCodes.id, row.id))
      .run();
    throw new HTTPException(400, { message: 'code_invalid' });
  }
  const consumed = await db
    .update(schema.emailCodes)
    .set({ consumedAt: now })
    .where(and(eq(schema.emailCodes.id, row.id), isNull(schema.emailCodes.consumedAt)))
    .returning({ id: schema.emailCodes.id });
  if (consumed.length === 0) throw new HTTPException(400, { message: 'code_invalid' });
  return row.purpose;
}
