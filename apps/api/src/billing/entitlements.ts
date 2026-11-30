import { and, eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from '../lib/db';
import { newId } from '../lib/ids';
import { PRO_PRODUCT, type StoreState } from './products';

/**
 * `entitlements` is the single truth for Pro, whatever store it was bought in.
 * Every store path ends in saveEntitlement(); ai/access.ts isPro() reads it.
 */

export type BillingSource = 'app_store' | 'play' | 'stripe';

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

/** The account a store purchase was made for (StoreKit appAccountToken, Play obfuscated account id). */
export async function userByAccountToken(db: Db, token: string | undefined | null): Promise<string | null> {
  if (!token) return null;
  const row = await db
    .select({ userId: schema.billingAccounts.userId })
    .from(schema.billingAccounts)
    .where(eq(schema.billingAccounts.appAccountToken, token.toLowerCase()))
    .get();
  return row?.userId ?? null;
}

export async function userByStripeCustomer(db: Db, customerId: string): Promise<string | null> {
  const row = await db
    .select({ userId: schema.billingAccounts.userId })
    .from(schema.billingAccounts)
    .where(eq(schema.billingAccounts.stripeCustomerId, customerId))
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

/** Who already owns a store subscription (so a token cannot be moved to another account). */
export async function entitlementOwner(db: Db, source: BillingSource, externalId: string): Promise<string | null> {
  const row = await db
    .select({ userId: schema.entitlements.userId })
    .from(schema.entitlements)
    .where(and(eq(schema.entitlements.source, source), eq(schema.entitlements.externalId, externalId)))
    .get();
  return row?.userId ?? null;
}

export async function saveEntitlement(db: Db, input: { userId: string; source: BillingSource; externalId: string } & StoreState): Promise<void> {
  const now = Date.now();
  const values = { userId: input.userId, product: PRO_PRODUCT, status: input.status, expiresAt: input.expiresAt, environment: input.environment, updatedAt: now };
  await db
    .insert(schema.entitlements)
    .values({ id: newId(), source: input.source, externalId: input.externalId, createdAt: now, ...values })
    .onConflictDoUpdate({ target: [schema.entitlements.source, schema.entitlements.externalId], set: values })
    .run();
}
