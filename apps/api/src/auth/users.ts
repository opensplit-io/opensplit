import { eq } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import * as schema from '../db/schema';
import type { Db } from '../lib/db';

export type UserRow = typeof schema.users.$inferSelect;

/** What the API returns about the signed-in user. */
export function publicMe(user: UserRow) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    avatarKey: user.avatarKey,
    defaultCurrency: user.defaultCurrency,
    timeZone: user.timeZone,
    locale: user.locale,
    emailRecoveryDisabled: user.emailRecoveryDisabled,
    paymentHandles: parseHandles(user.paymentHandles),
  };
}

export type PaymentHandles = Partial<Record<'venmo' | 'paypal' | 'cashapp' | 'revolut' | 'upi' | 'monzo', string>>;

export function parseHandles(raw: string | null): PaymentHandles {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as PaymentHandles;
  } catch {
    return {};
  }
}

export async function loadUser(db: Db, userId: string): Promise<UserRow> {
  const user = await db.select().from(schema.users).where(eq(schema.users.id, userId)).get();
  if (!user || user.deletedAt) throw new HTTPException(401, { message: 'unauthorized' });
  return user;
}

export function nameFromEmail(email: string | null | undefined): string {
  if (!email) return 'New user';
  const local = email.split('@')[0] ?? '';
  return local.slice(0, 60) || 'New user';
}

export function cleanName(name: string | null | undefined): string | null {
  const value = name?.replace(/\s+/g, ' ').trim();
  return value ? value.slice(0, 80) : null;
}
