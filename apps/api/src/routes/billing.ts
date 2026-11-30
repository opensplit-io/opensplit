import { brand } from '@opensplit/brand';
import { and, desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import { isPro } from '../ai/access';
import { loadUser } from '../auth/users';
import {
  appleState,
  checkAppleTransaction,
  verifyAppleJws,
  type AppleNotification,
  type AppleRenewal,
  type AppleTransaction,
} from '../billing/apple';
import {
  billingAccount,
  entitlementOwner,
  saveEntitlement,
  setStripeCustomer,
  userByAccountToken,
  userByStripeCustomer,
} from '../billing/entitlements';
import { acknowledgePlay, getPlaySubscription, playConfigured, playState } from '../billing/google';
import { APPLE_PRO_PRODUCT, PLAY_PRO_PRODUCT } from '../billing/products';
import { createCheckout, createPortal, getSubscription, stripeConfigured, stripeState, verifyStripeSignature, type StripeSubscription } from '../billing/stripe';
import * as schema from '../db/schema';
import { getDb } from '../lib/db';
import { appOrigin } from '../lib/origin';
import { currentUserId, requireUser } from '../lib/session';
import { jsonBody } from '../lib/validate';

/**
 * Pro billing. Three stores, one truth: every path ends in `entitlements`.
 *
 * - iOS: StoreKit 2. The app buys with appAccountToken = our UUID for the
 *   user, then posts the signed transaction here. App Store Server
 *   Notifications V2 keep it current (renewals, refunds, expiry).
 * - Android (M7): Google Play Billing. The app posts the purchase token; the
 *   Play Developer API is the truth. RTDN (Pub/Sub push) keeps it current.
 * - Web: Stripe Checkout and the customer portal; webhooks keep it current.
 *
 * Nothing here moves money for expenses. Pro only unlocks AI receipt reading.
 */
export const billing = new Hono<AppEnv>();

// ------------------------------------------------------------ status

billing.get('/', requireUser, async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const account = await billingAccount(db, me);
  const rows = await db
    .select({
      source: schema.entitlements.source,
      status: schema.entitlements.status,
      expiresAt: schema.entitlements.expiresAt,
      environment: schema.entitlements.environment,
      updatedAt: schema.entitlements.updatedAt,
    })
    .from(schema.entitlements)
    .where(eq(schema.entitlements.userId, me))
    .orderBy(desc(schema.entitlements.updatedAt))
    .all();
  return c.json({
    pro: await isPro(db, me),
    subscriptions: rows,
    /** For StoreKit: Product.PurchaseOption.appAccountToken(UUID(uuidString:)). */
    appAccountToken: account.appAccountToken,
    products: { apple: APPLE_PRO_PRODUCT, play: PLAY_PRO_PRODUCT },
    stripe: { available: stripeConfigured(c.env), portal: stripeConfigured(c.env) && Boolean(account.stripeCustomerId) },
    play: { available: playConfigured(c.env) },
  });
});

// ------------------------------------------------------------ iOS (StoreKit 2)

async function applyAppleTransaction(
  c: Context<AppEnv>,
  tx: AppleTransaction,
  renewal: AppleRenewal | null,
  notification: { type: string; status?: number } | null,
  fallbackUserId: string | null,
): Promise<string | null> {
  checkAppleTransaction(c.env, tx);
  const db = c.var.db;
  const owner = await entitlementOwner(db, 'app_store', tx.originalTransactionId);
  const tokenUser = await userByAccountToken(db, tx.appAccountToken);
  const userId = owner ?? tokenUser ?? fallbackUserId;
  if (!userId) return null;
  // A signed purchase made for one account cannot be claimed by another.
  if (fallbackUserId && userId !== fallbackUserId) throw new HTTPException(409, { message: 'purchase_other_account' });
  await saveEntitlement(db, { userId, source: 'app_store', externalId: tx.originalTransactionId, ...appleState(tx, renewal, notification) });
  return userId;
}

/** The app posts each verified StoreKit transaction (after a purchase, a restore, or at launch). */
billing.post('/apple/transaction', requireUser, async (c) => {
  const body = await jsonBody(c, z.object({ signedTransaction: z.string().min(20).max(20_000), signedRenewalInfo: z.string().max(20_000).optional() }));
  const me = currentUserId(c);
  const tx = await verifyAppleJws<AppleTransaction>(body.signedTransaction, c.env);
  const renewal = body.signedRenewalInfo ? await verifyAppleJws<AppleRenewal>(body.signedRenewalInfo, c.env) : null;
  await applyAppleTransaction(c, tx, renewal, null, me);
  return c.json({ pro: await isPro(c.var.db, me) });
});

/** App Store Server Notifications V2. Set this URL in App Store Connect (production and sandbox). */
billing.post('/apple/notifications', async (c) => {
  const body = await jsonBody(c, z.object({ signedPayload: z.string().min(20).max(100_000) }));
  const note = await verifyAppleJws<AppleNotification>(body.signedPayload, c.env);
  if (note.notificationType === 'TEST' || !note.data?.signedTransactionInfo) return c.json({ ok: true });
  if (note.data.bundleId && note.data.bundleId !== c.env.APPLE_BUNDLE_ID) return c.json({ ok: true });
  const tx = await verifyAppleJws<AppleTransaction>(note.data.signedTransactionInfo, c.env);
  const renewal = note.data.signedRenewalInfo ? await verifyAppleJws<AppleRenewal>(note.data.signedRenewalInfo, c.env) : null;
  try {
    await applyAppleTransaction(c, tx, renewal, { type: note.notificationType, status: note.data.status }, null);
  } catch (error) {
    // A product or app we do not sell: acknowledge, so Apple stops retrying.
    if (error instanceof HTTPException && error.status === 400) return c.json({ ok: true });
    throw error;
  }
  return c.json({ ok: true });
});

// ------------------------------------------------------------ Android (Google Play Billing)

async function applyPlay(c: Context<AppEnv>, purchaseToken: string, fallbackUserId: string | null): Promise<string | null> {
  const db = c.var.db;
  const packageName = brand.android.applicationId;
  const sub = await getPlaySubscription(c.env, packageName, purchaseToken);
  if (!(sub.lineItems ?? []).some((i) => i.productId === PLAY_PRO_PRODUCT)) throw new HTTPException(400, { message: 'unknown_product' });
  const state = playState(sub);
  if (!state) return null;
  const owner = await entitlementOwner(db, 'play', purchaseToken);
  const tokenUser = await userByAccountToken(db, sub.externalAccountIdentifiers?.obfuscatedExternalAccountId);
  const userId = owner ?? tokenUser ?? fallbackUserId;
  if (!userId) return null;
  if (fallbackUserId && userId !== fallbackUserId) throw new HTTPException(409, { message: 'purchase_other_account' });
  await saveEntitlement(db, { userId, source: 'play', externalId: purchaseToken, ...state });
  if (sub.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_PENDING' && (state.status === 'active' || state.status === 'grace')) {
    await acknowledgePlay(c.env, packageName, PLAY_PRO_PRODUCT, purchaseToken);
  }
  return userId;
}

billing.post('/play/purchase', requireUser, async (c) => {
  if (!playConfigured(c.env)) throw new HTTPException(503, { message: 'billing_unavailable' });
  const body = await jsonBody(c, z.object({ purchaseToken: z.string().min(10).max(2000) }));
  const me = currentUserId(c);
  await applyPlay(c, body.purchaseToken, me);
  return c.json({ pro: await isPro(c.var.db, me) });
});

/**
 * Real-time Developer Notifications: a Pub/Sub push subscription to
 * https://<domain>/api/billing/play/notifications?token=<GOOGLE_PLAY_RTDN_TOKEN>.
 */
billing.post('/play/notifications', async (c) => {
  const expected = c.env.GOOGLE_PLAY_RTDN_TOKEN;
  if (!expected || c.req.query('token') !== expected) throw new HTTPException(401, { message: 'unauthorized' });
  const body = await jsonBody(c, z.object({ message: z.object({ data: z.string().max(10_000) }) }));
  let note: { packageName?: string; subscriptionNotification?: { purchaseToken?: string } };
  try {
    note = JSON.parse(atob(body.message.data));
  } catch {
    return c.json({ ok: true });
  }
  const token = note.subscriptionNotification?.purchaseToken;
  if (!token || note.packageName !== brand.android.applicationId || !playConfigured(c.env)) return c.json({ ok: true });
  try {
    await applyPlay(c, token, null);
  } catch (error) {
    if (error instanceof HTTPException && error.status === 400) return c.json({ ok: true });
    throw error;
  }
  return c.json({ ok: true });
});

// ------------------------------------------------------------ web (Stripe)

billing.post('/stripe/checkout', requireUser, async (c) => {
  if (!stripeConfigured(c.env)) throw new HTTPException(503, { message: 'billing_unavailable' });
  const me = currentUserId(c);
  const db = c.var.db;
  if (await isPro(db, me)) throw new HTTPException(409, { message: 'already_pro' });
  const [user, account] = await Promise.all([loadUser(db, me), billingAccount(db, me)]);
  const url = await createCheckout(c.env, { userId: me, email: user.email, customerId: account.stripeCustomerId, origin: appOrigin(c) });
  return c.json({ url });
});

billing.post('/stripe/portal', requireUser, async (c) => {
  if (!stripeConfigured(c.env)) throw new HTTPException(503, { message: 'billing_unavailable' });
  const account = await billingAccount(c.var.db, currentUserId(c));
  if (!account.stripeCustomerId) throw new HTTPException(404, { message: 'not_found' });
  return c.json({ url: await createPortal(c.env, account.stripeCustomerId, `${appOrigin(c)}/settings`) });
});

async function applyStripe(c: Context<AppEnv>, sub: StripeSubscription, hintedUserId: string | null): Promise<void> {
  const db = c.var.db;
  const userId = (await entitlementOwner(db, 'stripe', sub.id)) ?? (await userByStripeCustomer(db, sub.customer)) ?? sub.metadata?.user_id ?? hintedUserId;
  if (!userId) return;
  const exists = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).get();
  if (!exists) return;
  await setStripeCustomer(db, userId, sub.customer);
  const state = stripeState(sub);
  if (state) await saveEntitlement(db, { userId, source: 'stripe', externalId: sub.id, ...state });
}

/** Stripe webhooks: checkout.session.completed, customer.subscription.created/updated/deleted. */
billing.post('/stripe/webhook', async (c) => {
  const secret = c.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new HTTPException(503, { message: 'billing_unavailable' });
  const payload = await c.req.text();
  if (!(await verifyStripeSignature(payload, c.req.header('Stripe-Signature'), secret))) {
    throw new HTTPException(400, { message: 'bad_signature' });
  }
  let event: { type?: string; data?: { object?: Record<string, unknown> } };
  try {
    event = JSON.parse(payload);
  } catch {
    throw new HTTPException(400, { message: 'bad_json' });
  }
  const object = event.data?.object ?? {};
  if (event.type === 'checkout.session.completed' && typeof object.subscription === 'string') {
    // Read the subscription itself: the session does not carry its status or period.
    const sub = await getSubscription(c.env, object.subscription);
    await applyStripe(c, sub, typeof object.client_reference_id === 'string' ? object.client_reference_id : null);
  } else if (event.type?.startsWith('customer.subscription.') && typeof object.id === 'string') {
    await applyStripe(c, object as unknown as StripeSubscription, null);
  }
  return c.json({ received: true });
});

// ------------------------------------------------------------ jobs

/**
 * Daily: stores sometimes fail to send the last notification. Anything past
 * its end date stops counting at once in isPro(); this also marks it expired
 * so the settings page tells the truth.
 */
export async function expireLapsed(env: AppEnv['Bindings'], now = Date.now()): Promise<number> {
  const db = getDb(env.DB);
  const rows = await db
    .select({ id: schema.entitlements.id, expiresAt: schema.entitlements.expiresAt, status: schema.entitlements.status })
    .from(schema.entitlements)
    .where(and(eq(schema.entitlements.status, 'active')))
    .all();
  const grace = await db.select({ id: schema.entitlements.id, expiresAt: schema.entitlements.expiresAt }).from(schema.entitlements).where(eq(schema.entitlements.status, 'grace')).all();
  const lapsed = [...rows, ...grace].filter((r) => r.expiresAt !== null && r.expiresAt < now);
  for (const row of lapsed) {
    await db.update(schema.entitlements).set({ status: 'expired', updatedAt: now }).where(eq(schema.entitlements.id, row.id)).run();
  }
  return lapsed.length;
}
