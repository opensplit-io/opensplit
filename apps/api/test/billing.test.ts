import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetPlayTokenCache } from '../src/billing/google';
import { verifyStripeSignature } from '../src/billing/stripe';
import { base64url } from '../src/lib/ids';
import { expireLapsed } from '../src/routes/billing';
import type { Env } from '../src/env';
import { TEST_INTERMEDIATE_DER_B64, TEST_LEAF_DER_B64, TEST_LEAF_PKCS8_B64, TEST_ROOT_DER_B64 } from './fixtures/apple-test-chain';
import { call, type CallOptions } from './helpers/http';
import { makeUser, type TestUser } from './helpers/users';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const DAY = 24 * 60 * 60 * 1000;
/** The test chain is trusted only as the dev-only extra root; production pins Apple's. */
const APPLE_TEST_ENV = { APPLE_EXTRA_ROOT_CA_B64: TEST_ROOT_DER_B64 };

async function api(user: TestUser | null, path: string, options: CallOptions = {}) {
  const response = await call(path, { ...options, token: user?.token, env: { ...APPLE_TEST_ENV, ...options.env } });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Json };
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ------------------------------------------------------------ App Store JWS helpers

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const enc = new TextEncoder();
let leafKey: CryptoKey | null = null;

/** Sign like the App Store: ES256 with the x5c chain [leaf, intermediate, root]. */
async function signApple(payload: unknown, chain = [TEST_LEAF_DER_B64, TEST_INTERMEDIATE_DER_B64, TEST_ROOT_DER_B64]): Promise<string> {
  leafKey ??= await crypto.subtle.importKey('pkcs8', fromBase64(TEST_LEAF_PKCS8_B64), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const header = base64url(enc.encode(JSON.stringify({ alg: 'ES256', x5c: chain })));
  const body = base64url(enc.encode(JSON.stringify(payload)));
  const signature = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, leafKey, enc.encode(`${header}.${body}`)));
  return `${header}.${body}.${base64url(signature)}`;
}

function transaction(overrides: Json = {}): Json {
  return {
    transactionId: `t-${crypto.randomUUID()}`,
    originalTransactionId: `o-${crypto.randomUUID()}`,
    bundleId: 'io.opensplit.app',
    productId: 'io.opensplit.app.pro.monthly',
    purchaseDate: Date.now(),
    expiresDate: Date.now() + 30 * DAY,
    environment: 'Sandbox',
    type: 'Auto-Renewable Subscription',
    ...overrides,
  };
}

async function proOf(user: TestUser): Promise<boolean> {
  return (await api(user, '/api/ai/status')).body.pro;
}

describe('App Store (StoreKit 2)', () => {
  it('turns on Pro for a purchase signed through the App Store chain', async () => {
    const ana = await makeUser('Ana');
    const status = await api(ana, '/api/billing');
    expect(status.body.pro).toBe(false);
    expect(status.body.appAccountToken).toMatch(/^[0-9a-f-]{36}$/);
    expect(status.body.products.apple).toBe('io.opensplit.app.pro.monthly');

    const signed = await signApple(transaction({ appAccountToken: status.body.appAccountToken }));
    const result = await api(ana, '/api/billing/apple/transaction', { json: { signedTransaction: signed } });
    expect(result.status).toBe(200);
    expect(result.body.pro).toBe(true);
    expect(await proOf(ana)).toBe(true);
    const after = await api(ana, '/api/billing');
    expect(after.body.subscriptions[0]).toMatchObject({ source: 'app_store', status: 'active', environment: 'sandbox' });
  });

  it('rejects a changed payload, an untrusted root and a broken chain', async () => {
    const ben = await makeUser('Ben');
    const signed = await signApple(transaction());
    const [h, , s] = signed.split('.');
    const forged = `${h}.${base64url(enc.encode(JSON.stringify(transaction({ expiresDate: Date.now() + 999 * DAY }))))}.${s}`;
    expect((await api(ben, '/api/billing/apple/transaction', { json: { signedTransaction: forged } })).body.error).toBe('bad_signature');

    // Without the dev-only extra root, only Apple's real root is trusted.
    const untrusted = await api(ben, '/api/billing/apple/transaction', { json: { signedTransaction: signed }, env: { APPLE_EXTRA_ROOT_CA_B64: undefined } });
    expect(untrusted.body.error).toBe('bad_signature');

    // A deployed server ignores the extra root even when it is set.
    const deployed = await api(ben, '/api/billing/apple/transaction', { json: { signedTransaction: signed }, env: { EMAIL_TRANSPORT: 'resend' } });
    expect(deployed.body.error).toBe('bad_signature');

    // The leaf must be signed by the intermediate: swapping them breaks the chain.
    const swapped = await signApple(transaction(), [TEST_INTERMEDIATE_DER_B64, TEST_LEAF_DER_B64, TEST_ROOT_DER_B64]);
    expect((await api(ben, '/api/billing/apple/transaction', { json: { signedTransaction: swapped } })).body.error).toBe('bad_signature');
    expect(await proOf(ben)).toBe(false);
  });

  it('refuses another app, another product, and a purchase made for someone else', async () => {
    const [cy, dee] = [await makeUser('Cy'), await makeUser('Dee')];
    const otherApp = await signApple(transaction({ bundleId: 'com.example.other' }));
    expect((await api(cy, '/api/billing/apple/transaction', { json: { signedTransaction: otherApp } })).body.error).toBe('wrong_app');
    const otherProduct = await signApple(transaction({ productId: 'io.opensplit.app.coins' }));
    expect((await api(cy, '/api/billing/apple/transaction', { json: { signedTransaction: otherProduct } })).body.error).toBe('unknown_product');

    const cyToken = (await api(cy, '/api/billing')).body.appAccountToken;
    const cysPurchase = await signApple(transaction({ appAccountToken: cyToken }));
    const stolen = await api(dee, '/api/billing/apple/transaction', { json: { signedTransaction: cysPurchase } });
    expect(stolen.status).toBe(409);
    expect(stolen.body.error).toBe('purchase_other_account');
    expect(await proOf(dee)).toBe(false);
  });

  it('follows App Store Server Notifications: renewal, then refund', async () => {
    const eve = await makeUser('Eve');
    const token = (await api(eve, '/api/billing')).body.appAccountToken;
    const original = `o-${crypto.randomUUID()}`;
    const notify = async (type: string, tx: Json, status?: number) =>
      api(null, '/api/billing/apple/notifications', {
        json: { signedPayload: await signApple({ notificationType: type, data: { bundleId: 'io.opensplit.app', environment: 'Sandbox', status, signedTransactionInfo: await signApple(tx) } }) },
      });

    expect((await notify('SUBSCRIBED', transaction({ originalTransactionId: original, appAccountToken: token }), 1)).status).toBe(200);
    expect(await proOf(eve)).toBe(true);
    expect((await notify('REFUND', transaction({ originalTransactionId: original, appAccountToken: token, revocationDate: Date.now() }), 5)).status).toBe(200);
    expect(await proOf(eve)).toBe(false);
    expect((await api(eve, '/api/billing')).body.subscriptions[0].status).toBe('revoked');

    // Apple's TEST notification and unsigned junk.
    expect((await api(null, '/api/billing/apple/notifications', { json: { signedPayload: await signApple({ notificationType: 'TEST' }) } })).status).toBe(200);
    expect((await api(null, '/api/billing/apple/notifications', { json: { signedPayload: 'a.b.c-not-a-real-signature' } })).status).toBe(400);
  });

  it('keeps Pro in the billing grace period and drops it when the subscription expires', async () => {
    const flo = await makeUser('Flo');
    const token = (await api(flo, '/api/billing')).body.appAccountToken;
    const lapsed = transaction({ appAccountToken: token, expiresDate: Date.now() - DAY });
    const renewal = await signApple({ gracePeriodExpiresDate: Date.now() + 6 * DAY, isInBillingRetryPeriod: true });
    await api(flo, '/api/billing/apple/transaction', { json: { signedTransaction: await signApple(lapsed), signedRenewalInfo: renewal } });
    expect((await api(flo, '/api/billing')).body.subscriptions[0].status).toBe('grace');
    expect(await proOf(flo)).toBe(true);

    await api(flo, '/api/billing/apple/transaction', { json: { signedTransaction: await signApple(lapsed) } });
    expect((await api(flo, '/api/billing')).body.subscriptions[0].status).toBe('expired');
    expect(await proOf(flo)).toBe(false);
  });
});

// ------------------------------------------------------------ Stripe

const STRIPE_ENV = { STRIPE_SECRET_KEY: 'sk_test_fake_key_for_tests', STRIPE_PRICE_ID: 'price_test_pro', STRIPE_WEBHOOK_SECRET: 'whsec_test_secret' };

async function stripeSignature(payload: string, secret = STRIPE_ENV.STRIPE_WEBHOOK_SECRET, at = Math.floor(Date.now() / 1000)): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${at}.${payload}`)));
  return `t=${at},v1=${[...mac].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
}

async function stripeEvent(type: string, object: Json, signature?: string) {
  const payload = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, type, data: { object } });
  return api(null, '/api/billing/stripe/webhook', {
    body: payload,
    headers: { 'Content-Type': 'application/json', 'Stripe-Signature': signature ?? (await stripeSignature(payload)) },
    env: STRIPE_ENV,
  });
}

describe('Stripe (web)', () => {
  it('checks webhook signatures and their age', async () => {
    const payload = '{"type":"ping"}';
    expect(await verifyStripeSignature(payload, await stripeSignature(payload), 'whsec_test_secret')).toBe(true);
    expect(await verifyStripeSignature(payload, await stripeSignature(payload, 'whsec_other'), 'whsec_test_secret')).toBe(false);
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect(await verifyStripeSignature(payload, await stripeSignature(payload, 'whsec_test_secret', old), 'whsec_test_secret')).toBe(false);
    expect(await verifyStripeSignature(payload, undefined, 'whsec_test_secret')).toBe(false);
    expect((await stripeEvent('customer.subscription.updated', { id: 'sub_x' }, 't=1,v1=00')).body.error).toBe('bad_signature');
  });

  it('starts Checkout with the account id, then follows subscription events', async () => {
    const gus = await makeUser('Gus');
    expect((await api(gus, '/api/billing/stripe/checkout', { json: {} })).body.error).toBe('billing_unavailable');

    const sent: { url: string; body: string }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      sent.push({ url, body: String(init?.body ?? '') });
      if (url === 'https://api.stripe.com/v1/checkout/sessions') return Response.json({ url: 'https://checkout.stripe.com/c/pay/cs_test_123' });
      if (url === 'https://api.stripe.com/v1/billing_portal/sessions') return Response.json({ url: 'https://billing.stripe.com/p/session/test' });
      throw new Error(`unexpected fetch ${url}`);
    });
    const checkout = await api(gus, '/api/billing/stripe/checkout', { json: {}, env: STRIPE_ENV });
    expect(checkout.body.url).toBe('https://checkout.stripe.com/c/pay/cs_test_123');
    const params = new URLSearchParams(sent[0]!.body);
    expect(params.get('client_reference_id')).toBe(gus.id);
    expect(params.get('subscription_data[metadata][user_id]')).toBe(gus.id);
    expect(params.get('line_items[0][price]')).toBe('price_test_pro');

    const periodEnd = Math.floor((Date.now() + 30 * DAY) / 1000);
    const sub = { id: 'sub_gus', customer: 'cus_gus', status: 'active', livemode: false, metadata: { user_id: gus.id }, items: { data: [{ current_period_end: periodEnd }] } };
    expect((await stripeEvent('customer.subscription.created', sub)).status).toBe(200);
    expect(await proOf(gus)).toBe(true);

    const portal = await api(gus, '/api/billing/stripe/portal', { json: {}, env: STRIPE_ENV });
    expect(portal.body.url).toBe('https://billing.stripe.com/p/session/test');
    expect(new URLSearchParams(sent.at(-1)!.body).get('customer')).toBe('cus_gus');

    // A failed renewal keeps Pro for a while; cancellation ends it.
    await stripeEvent('customer.subscription.updated', { ...sub, status: 'past_due' });
    expect(await proOf(gus)).toBe(true);
    await stripeEvent('customer.subscription.deleted', { ...sub, status: 'canceled', metadata: {} });
    expect(await proOf(gus)).toBe(false);
  });

  it('ignores events for people it does not know', async () => {
    const response = await stripeEvent('customer.subscription.created', { id: 'sub_nobody', customer: 'cus_nobody', status: 'active', metadata: { user_id: 'no-such-user' } });
    expect(response.status).toBe(200);
  });
});

// ------------------------------------------------------------ Google Play

async function serviceAccount(): Promise<string> {
  const keys = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey('pkcs8', keys.privateKey)) as ArrayBuffer);
  let binary = '';
  for (const byte of pkcs8) binary += String.fromCharCode(byte);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(binary).replace(/(.{64})/g, '$1\n')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'billing@opensplit-test.iam.gserviceaccount.com', private_key: pem });
}

describe('Google Play (server side)', () => {
  it('verifies a purchase token with the Play API, acknowledges it, and follows notifications', async () => {
    resetPlayTokenCache();
    const hal = await makeUser('Hal');
    const token = (await api(hal, '/api/billing')).body.appAccountToken;
    const playEnv = { GOOGLE_PLAY_SERVICE_ACCOUNT: await serviceAccount(), GOOGLE_PLAY_RTDN_TOKEN: 'rtdn-test-token' };
    let state = 'SUBSCRIPTION_STATE_ACTIVE';
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'ya29.test', expires_in: 3600 });
      if (url.includes('/purchases/subscriptionsv2/tokens/')) {
        return Response.json({
          subscriptionState: state,
          acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
          testPurchase: {},
          lineItems: [{ productId: 'pro_monthly', expiryTime: new Date(Date.now() + 30 * DAY).toISOString() }],
          externalAccountIdentifiers: { obfuscatedExternalAccountId: token },
        });
      }
      if (url.endsWith(':acknowledge')) return new Response('{}');
      throw new Error(`unexpected fetch ${url}`);
    });

    const bought = await api(hal, '/api/billing/play/purchase', { json: { purchaseToken: 'play-token-hal-0001' }, env: playEnv });
    expect(bought.body.pro).toBe(true);
    expect(calls.some((u) => u.includes('/applications/io.opensplit.app/purchases/subscriptionsv2/tokens/play-token-hal-0001'))).toBe(true);
    expect(calls.some((u) => u.endsWith('/pro_monthly/tokens/play-token-hal-0001:acknowledge'))).toBe(true);

    const push = (query: string) =>
      api(null, `/api/billing/play/notifications${query}`, {
        json: { message: { data: btoa(JSON.stringify({ packageName: 'io.opensplit.app', subscriptionNotification: { notificationType: 13, purchaseToken: 'play-token-hal-0001' } })) } },
        env: playEnv,
      });
    expect((await push('?token=wrong')).status).toBe(401);
    state = 'SUBSCRIPTION_STATE_EXPIRED';
    expect((await push('?token=rtdn-test-token')).status).toBe(200);
    expect(await proOf(hal)).toBe(false);
  });

  it('is off until a service account is set', async () => {
    const ivy = await makeUser('Ivy');
    expect((await api(ivy, '/api/billing/play/purchase', { json: { purchaseToken: 'play-token-ivy-0001' } })).body.error).toBe('billing_unavailable');
  });
});

// ------------------------------------------------------------ the daily job

describe('expiry job', () => {
  it('marks lapsed subscriptions expired', async () => {
    const jo = await makeUser('Jo');
    const db = (env as unknown as Env).DB;
    const now = Date.now();
    await db
      .prepare("INSERT INTO entitlements (id, user_id, source, external_id, product, status, expires_at, created_at, updated_at) VALUES (?, ?, 'stripe', ?, 'pro_monthly', 'active', ?, ?, ?)")
      .bind(`ent-${jo.id}`, jo.id, `sub_${jo.id}`, now - DAY, now, now)
      .run();
    expect(await proOf(jo)).toBe(false);
    expect(await expireLapsed(env as unknown as Env, now)).toBeGreaterThanOrEqual(1);
    const row = await db.prepare('SELECT status FROM entitlements WHERE id = ?').bind(`ent-${jo.id}`).first<{ status: string }>();
    expect(row?.status).toBe('expired');
  });
});
