import { brand } from '@opensplit/brand';
import { desc, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import { loadUser } from '../auth/users';
import { billingAccount, setStripeCustomer, userByAccountToken } from '../billing/accounts';
import { APPLE_REFUND_NOTIFICATIONS, appleEnvironment, checkAppleTransaction, verifyAppleJws, type AppleNotification, type AppleTransaction } from '../billing/apple';
import { creditBalance, grantPurchase, purchaseOwner, refundPurchase } from '../billing/credits';
import { consumePlay, getPlayPurchase, playConfigured } from '../billing/google';
import { APPLE_PACK_PRODUCT, PACK_CREDITS, PACK_PRICE_LABEL, PLAY_PACK_PRODUCT } from '../billing/products';
import { createCheckout, getCheckoutSession, stripeConfigured, verifyStripeSignature, type StripeCharge, type StripeCheckoutSession } from '../billing/stripe';
import * as schema from '../db/schema';
import { appOrigin } from '../lib/origin';
import { notify } from '../lib/records';
import { currentUserId, requireUser } from '../lib/session';
import { jsonBody, safeRedirectPath } from '../lib/validate';

/**
 * Receipt credits. OpenSplit sells one thing, once: a $20 pack of 100
 * receipts. No subscription. Three stores, one ledger: every purchase path
 * ends in grantPurchase(), every refund in refundPurchase().
 *
 * - iOS: StoreKit 2 consumable. The app buys with appAccountToken = our UUID
 *   for the user, then posts the signed transaction here. App Store Server
 *   Notifications V2 report refunds.
 * - Android: Google Play consumable. The app posts the purchase token; the Play
 *   Developer API is the truth, and the server consumes it. RTDN reports refunds.
 * - Web: a one-time Stripe Checkout payment; webhooks add or take back credits.
 *
 * Nothing here moves money for expenses. Credits only pay for AI receipt reading.
 */
export const billing = new Hono<AppEnv>();

// ------------------------------------------------------------ status

billing.get('/', requireUser, async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const account = await billingAccount(db, me);
  const history = await db
    .select({
      delta: schema.creditLedger.delta,
      reason: schema.creditLedger.reason,
      source: schema.creditLedger.source,
      createdAt: schema.creditLedger.createdAt,
    })
    .from(schema.creditLedger)
    .where(eq(schema.creditLedger.userId, me))
    .orderBy(desc(schema.creditLedger.createdAt))
    .limit(50)
    .all();
  return c.json({
    credits: await creditBalance(db, me),
    pack: { credits: PACK_CREDITS, price: PACK_PRICE_LABEL },
    /** Purchases, refunds and welcome credits (receipt charges are left out: one line per receipt is noise). */
    history: history.filter((h) => h.reason !== 'receipt'),
    /** For the stores: StoreKit appAccountToken, Play obfuscated account id. */
    appAccountToken: account.appAccountToken,
    products: { apple: APPLE_PACK_PRODUCT, play: PLAY_PACK_PRODUCT },
    stripe: { available: stripeConfigured(c.env) },
    play: { available: playConfigured(c.env) },
  });
});

// ------------------------------------------------------------ iOS (StoreKit 2)

async function applyAppleTransaction(c: Context<AppEnv>, tx: AppleTransaction, fallbackUserId: string | null): Promise<string | null> {
  checkAppleTransaction(c.env, tx);
  const db = c.var.db;
  const owner = await purchaseOwner(db, 'app_store', tx.transactionId);
  const tokenUser = await userByAccountToken(db, tx.appAccountToken);
  const userId = owner ?? tokenUser ?? fallbackUserId;
  if (!userId) return null;
  // A signed purchase made for one account cannot be claimed by another.
  if (fallbackUserId && userId !== fallbackUserId) throw new HTTPException(409, { message: 'purchase_other_account' });
  if (tx.revocationDate) {
    await refundPurchase(db, 'app_store', tx.transactionId);
    return userId;
  }
  await grantPurchase(db, { userId, source: 'app_store', externalId: tx.transactionId, environment: appleEnvironment(tx) });
  // The app's live socket refreshes the credit count, so a purchase that arrives
  // by App Store notification shows up at once.
  notify(c, [userId]);
  return userId;
}

/** The app posts each verified StoreKit transaction (after a purchase, and any unfinished ones at launch). */
billing.post('/apple/transaction', requireUser, async (c) => {
  const body = await jsonBody(c, z.object({ signedTransaction: z.string().min(20).max(20_000) }));
  const me = currentUserId(c);
  const tx = await verifyAppleJws<AppleTransaction>(body.signedTransaction, c.env);
  await applyAppleTransaction(c, tx, me);
  return c.json({ credits: await creditBalance(c.var.db, me) });
});

/** App Store Server Notifications V2. Set this URL in App Store Connect (production and sandbox). */
billing.post('/apple/notifications', async (c) => {
  const body = await jsonBody(c, z.object({ signedPayload: z.string().min(20).max(100_000) }));
  const note = await verifyAppleJws<AppleNotification>(body.signedPayload, c.env);
  if (note.notificationType === 'TEST' || !note.data?.signedTransactionInfo) return c.json({ ok: true });
  if (note.data.bundleId && note.data.bundleId !== c.env.APPLE_BUNDLE_ID) return c.json({ ok: true });
  const tx = await verifyAppleJws<AppleTransaction>(note.data.signedTransactionInfo, c.env);
  try {
    if (APPLE_REFUND_NOTIFICATIONS.has(note.notificationType)) {
      checkAppleTransaction(c.env, tx);
      await refundPurchase(c.var.db, 'app_store', tx.transactionId);
    } else {
      // ONE_TIME_CHARGE (and anything else carrying a purchase): count it, once.
      await applyAppleTransaction(c, tx, null);
    }
  } catch (error) {
    // A product or app we do not sell: acknowledge, so Apple stops retrying.
    if (error instanceof HTTPException && error.status === 400) return c.json({ ok: true });
    throw error;
  }
  return c.json({ ok: true });
});

// ------------------------------------------------------------ Android (Google Play Billing)

billing.post('/play/purchase', requireUser, async (c) => {
  if (!playConfigured(c.env)) throw new HTTPException(503, { message: 'billing_unavailable' });
  const body = await jsonBody(c, z.object({ purchaseToken: z.string().min(10).max(2000) }));
  const me = currentUserId(c);
  const db = c.var.db;
  const packageName = brand.android.applicationId;
  const purchase = await getPlayPurchase(c.env, packageName, PLAY_PACK_PRODUCT, body.purchaseToken);
  if (purchase.purchaseState === 2) throw new HTTPException(409, { message: 'purchase_pending' });
  if (purchase.purchaseState !== 0) throw new HTTPException(400, { message: 'purchase_unknown' });
  const owner = await purchaseOwner(db, 'play', body.purchaseToken);
  const tokenUser = await userByAccountToken(db, purchase.obfuscatedExternalAccountId);
  const userId = owner ?? tokenUser ?? me;
  if (userId !== me) throw new HTTPException(409, { message: 'purchase_other_account' });
  await grantPurchase(db, { userId, source: 'play', externalId: body.purchaseToken, environment: purchase.purchaseType === 0 ? 'sandbox' : 'production' });
  if (purchase.consumptionState !== 1) await consumePlay(c.env, packageName, PLAY_PACK_PRODUCT, body.purchaseToken);
  return c.json({ credits: await creditBalance(db, me) });
});

/**
 * Real-time Developer Notifications: a Pub/Sub push subscription to
 * https://<domain>/api/billing/play/notifications?token=<GOOGLE_PLAY_RTDN_TOKEN>.
 * Purchases are counted when the app reports them; this takes refunds back.
 */
billing.post('/play/notifications', async (c) => {
  const expected = c.env.GOOGLE_PLAY_RTDN_TOKEN;
  if (!expected || c.req.query('token') !== expected) throw new HTTPException(401, { message: 'unauthorized' });
  const body = await jsonBody(c, z.object({ message: z.object({ data: z.string().max(10_000) }) }));
  let note: { packageName?: string; voidedPurchaseNotification?: { purchaseToken?: string } };
  try {
    note = JSON.parse(atob(body.message.data));
  } catch {
    return c.json({ ok: true });
  }
  const token = note.voidedPurchaseNotification?.purchaseToken;
  if (token && note.packageName === brand.android.applicationId) await refundPurchase(c.var.db, 'play', token);
  return c.json({ ok: true });
});

// ------------------------------------------------------------ web (Stripe)

billing.post('/stripe/checkout', requireUser, async (c) => {
  if (!stripeConfigured(c.env)) throw new HTTPException(503, { message: 'billing_unavailable' });
  const body = await jsonBody(c, z.object({ returnPath: z.string().max(500).optional() }));
  const me = currentUserId(c);
  const db = c.var.db;
  const [user, account] = await Promise.all([loadUser(db, me), billingAccount(db, me)]);
  const url = await createCheckout(c.env, {
    userId: me,
    email: user.email,
    customerId: account.stripeCustomerId,
    origin: appOrigin(c),
    returnPath: safeRedirectPath(body.returnPath),
  });
  return c.json({ url });
});

/**
 * Back from Checkout: the page sends the session id from its URL. The server
 * reads the session from Stripe itself, so the credits arrive at once even if
 * the webhook is late. Counted once, whichever comes first.
 */
billing.post('/stripe/confirm', requireUser, async (c) => {
  if (!stripeConfigured(c.env)) throw new HTTPException(503, { message: 'billing_unavailable' });
  const body = await jsonBody(c, z.object({ sessionId: z.string().regex(/^cs_(test|live)_[A-Za-z0-9]{10,200}$/) }));
  const me = currentUserId(c);
  const session = await getCheckoutSession(c.env, body.sessionId);
  // Only the buyer's own session; anything else looks like it does not exist.
  if ((session.client_reference_id ?? session.metadata?.user_id) !== me) throw new HTTPException(404, { message: 'not_found' });
  await applyCheckout(c, session);
  return c.json({ credits: await creditBalance(c.var.db, me), paid: session.payment_status === 'paid' });
});

async function applyCheckout(c: Context<AppEnv>, session: StripeCheckoutSession): Promise<void> {
  if (session.mode !== 'payment' || session.payment_status !== 'paid' || !session.payment_intent) return;
  const db = c.var.db;
  const userId = session.client_reference_id ?? session.metadata?.user_id;
  if (!userId) return;
  const exists = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.id, userId)).get();
  if (!exists) return;
  if (session.customer) await setStripeCustomer(db, userId, session.customer);
  await grantPurchase(db, { userId, source: 'stripe', externalId: session.payment_intent, environment: session.livemode ? 'production' : 'sandbox' });
}

/** Stripe webhooks: checkout.session.completed (and async_payment_succeeded), charge.refunded. */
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
  if ((event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') && typeof object.id === 'string') {
    // Read the session itself: the event may be old, or replayed.
    await applyCheckout(c, await getCheckoutSession(c.env, object.id));
  } else if (event.type === 'charge.refunded') {
    const charge = object as unknown as StripeCharge;
    // Only a full refund takes the pack back; a partial one is a goodwill gesture.
    if (charge.payment_intent && charge.refunded) await refundPurchase(c.var.db, 'stripe', charge.payment_intent);
  }
  return c.json({ received: true });
});
