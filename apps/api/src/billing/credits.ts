import { and, eq, sum } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from '../lib/db';
import { newId } from '../lib/ids';
import { PACK_CREDITS, WELCOME_CREDITS, type BillingSource, type StoreEnvironment } from './products';

/**
 * Receipt credits. One credit pays for the AI on one receipt: the first scan,
 * any rescans, and "assign in words" on that receipt. Typing items is always
 * free, and so is AI with your own key.
 *
 * The balance is the sum of `credit_ledger.delta`. Each event has a unique key,
 * so a store notification that arrives twice, or a purchase the app reports
 * again on the next launch, never counts twice.
 */

async function addRow(db: Db, row: Omit<typeof schema.creditLedger.$inferInsert, 'id' | 'createdAt'>): Promise<boolean> {
  const result = await db
    .insert(schema.creditLedger)
    .values({ id: newId(), createdAt: Date.now(), ...row })
    .onConflictDoNothing({ target: schema.creditLedger.key })
    .run();
  return (result.meta?.changes ?? 0) > 0;
}

/** Everyone starts with a few receipts to try AI reading. Safe to call often. */
export async function ensureWelcome(db: Db, userId: string): Promise<void> {
  if (WELCOME_CREDITS <= 0) return;
  await addRow(db, { userId, delta: WELCOME_CREDITS, reason: 'welcome', key: `welcome:${userId}` });
}

export async function creditBalance(db: Db, userId: string): Promise<number> {
  await ensureWelcome(db, userId);
  const row = await db.select({ total: sum(schema.creditLedger.delta) }).from(schema.creditLedger).where(eq(schema.creditLedger.userId, userId)).get();
  return Number(row?.total ?? 0);
}

/** Who bought a store purchase (so a receipt from one account cannot be replayed on another). */
export async function purchaseOwner(db: Db, source: BillingSource, externalId: string): Promise<string | null> {
  const row = await db
    .select({ userId: schema.creditLedger.userId })
    .from(schema.creditLedger)
    .where(eq(schema.creditLedger.key, `purchase:${source}:${externalId}`))
    .get();
  return row?.userId ?? null;
}

/** Add a pack's credits. Returns false when this purchase was already counted. */
export async function grantPurchase(
  db: Db,
  input: { userId: string; source: BillingSource; externalId: string; environment: StoreEnvironment; credits?: number },
): Promise<boolean> {
  return addRow(db, {
    userId: input.userId,
    delta: input.credits ?? PACK_CREDITS,
    reason: 'purchase',
    key: `purchase:${input.source}:${input.externalId}`,
    source: input.source,
    externalId: input.externalId,
    environment: input.environment,
  });
}

/**
 * A store refunded a pack: take its credits back. The balance can go below
 * zero when they were already used; scanning then waits for a new pack.
 */
export async function refundPurchase(db: Db, source: BillingSource, externalId: string): Promise<boolean> {
  const purchase = await db
    .select()
    .from(schema.creditLedger)
    .where(eq(schema.creditLedger.key, `purchase:${source}:${externalId}`))
    .get();
  if (!purchase) return false;
  return addRow(db, {
    userId: purchase.userId,
    delta: -purchase.delta,
    reason: 'refund',
    key: `refund:${source}:${externalId}`,
    source,
    externalId,
    environment: purchase.environment,
  });
}

/** Local dev and tests: add (or remove) credits by hand. */
export async function grantCredits(db: Db, userId: string, credits: number): Promise<void> {
  await addRow(db, { userId, delta: credits, reason: 'grant', key: `grant:${newId()}`, source: 'manual' });
}

/**
 * An operator gives someone a free pack (the same size as a $20 pack), from
 * the admin panel. `requestId` comes from the browser, so a double click or a
 * retry counts once. Returns false when this request was already counted.
 */
export async function grantFreePack(db: Db, input: { userId: string; adminId: string; requestId: string }): Promise<boolean> {
  return addRow(db, {
    userId: input.userId,
    delta: PACK_CREDITS,
    reason: 'grant',
    key: `grant:admin:${input.requestId}`,
    source: 'manual',
    externalId: `admin:${input.adminId}`,
  });
}

/** Who paid for this receipt's AI, if anyone has yet. */
export async function receiptPayer(db: Db, receiptId: string): Promise<string | null> {
  const row = await db
    .select({ userId: schema.creditLedger.userId })
    .from(schema.creditLedger)
    .where(and(eq(schema.creditLedger.key, `receipt:${receiptId}`), eq(schema.creditLedger.reason, 'receipt')))
    .get();
  return row?.userId ?? null;
}

/** Spend one credit on a receipt. Returns false when the receipt was already paid for. */
export async function chargeReceipt(db: Db, payerId: string, input: { receiptId: string; scannerUserId: string; groupId: string | null }): Promise<boolean> {
  return addRow(db, {
    userId: payerId,
    delta: -1,
    reason: 'receipt',
    key: `receipt:${input.receiptId}`,
    receiptId: input.receiptId,
    scannerUserId: input.scannerUserId,
    groupId: input.groupId,
  });
}
