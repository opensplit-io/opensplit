import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from '../lib/db';

/**
 * Per-user billing ids. `appAccountToken` is the UUID the apps pass to the
 * store (StoreKit appAccountToken, Play obfuscated account id), so a purchase
 * and its later notifications are tied to the account that bought it.
 */

/** The user's billing ids, created on first use. */
export async function billingAccount(db: Db, userId: string) {
  const existing = await db.select().from(schema.billingAccounts).where(eq(schema.billingAccounts.userId, userId)).get();
  if (existing) return existing;
  const now = Date.now();
  await db
    .insert(schema.billingAccounts)
    .values({ userId, appAccountToken: crypto.randomUUID().toLowerCase(), createdAt: now, updatedAt: now })
    .onConflictDoNothing()
    .run();
  return (await db.select().from(schema.billingAccounts).where(eq(schema.billingAccounts.userId, userId)).get())!;
}

/** The account a store purchase was made for. */
export async function userByAccountToken(db: Db, token: string | undefined | null): Promise<string | null> {
  if (!token) return null;
  const row = await db
    .select({ userId: schema.billingAccounts.userId })
    .from(schema.billingAccounts)
    .where(eq(schema.billingAccounts.appAccountToken, token.toLowerCase()))
    .get();
  return row?.userId ?? null;
}

export async function setStripeCustomer(db: Db, userId: string, customerId: string): Promise<void> {
  await billingAccount(db, userId);
  await db
    .update(schema.billingAccounts)
    .set({ stripeCustomerId: customerId, updatedAt: Date.now() })
    .where(eq(schema.billingAccounts.userId, userId))
    .run();
}
