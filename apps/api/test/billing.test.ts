import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetPlayTokenCache } from '../src/billing/google';
import { verifyStripeSignature } from '../src/billing/stripe';
import { base64url } from '../src/lib/ids';
import { TEST_INTERMEDIATE_DER_B64, TEST_LEAF_DER_B64, TEST_LEAF_PKCS8_B64, TEST_ROOT_DER_B64 } from './fixtures/apple-test-chain';
import { call, type CallOptions } from './helpers/http';
import { makeUser, type TestUser } from './helpers/users';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The test chain is trusted only as the dev-only extra root; production pins Apple's. */
const APPLE_TEST_ENV = { APPLE_EXTRA_ROOT_CA_B64: TEST_ROOT_DER_B64 };
const WELCOME = 3;
const PACK = 100;

async function api(user: TestUser | null, path: string, options: CallOptions = {}) {
  const response = await call(path, { ...options, token: user?.token, env: { ...APPLE_TEST_ENV, ...options.env } });
  const text = await response.text();
  return { status: response.status, body: (text ? JSON.parse(text) : null) as Json };
}

async function creditsOf(user: TestUser): Promise<number> {
  return (await api(user, '/api/billing')).body.credits;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('receipt credits', () => {
  it('every account starts with three free receipts, once', async () => {
    const ana = await makeUser('Ana');
    const status = await api(ana, '/api/billing');
    expect(status.body.credits).toBe(WELCOME);
    expect(status.body.pack).toEqual({ credits: PACK, price: '$20' });
    expect(status.body.products).toEqual({ apple: 'io.opensplit.app.receipts100', play: 'receipts_100' });
    expect(status.body.appAccountToken).toMatch(/^[0-9a-f-]{36}$/);
    // Asking again does not add more.
    expect(await creditsOf(ana)).toBe(WELCOME);
    expect((await api(ana, '/api/ai/status')).body.credits).toBe(WELCOME);
  });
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
  const id = `t-${crypto.randomUUID()}`;
  return {
    transactionId: id,
    originalTransactionId: id,
    bundleId: 'io.opensplit.app',
    productId: 'io.opensplit.app.receipts100',
    purchaseDate: Date.now(),
    environment: 'Sandbox',
    type: 'Consumable',
    ...overrides,
  };
}

describe('App Store (StoreKit 2)', () => {
  it('adds a pack for a purchase signed through the App Store chain, once', async () => {
    const ana = await makeUser('Ana');
    const token = (await api(ana, '/api/billing')).body.appAccountToken;
    const signed = await signApple(transaction({ appAccountToken: token }));
    const result = await api(ana, '/api/billing/apple/transaction', { json: { signedTransaction: signed } });
    expect(result.status).toBe(200);
    expect(result.body.credits).toBe(WELCOME + PACK);
    // The app reports the same transaction again at the next launch: still one pack.
    await api(ana, '/api/billing/apple/transaction', { json: { signedTransaction: signed } });
    expect(await creditsOf(ana)).toBe(WELCOME + PACK);
    // A second purchase is a second pack.
    await api(ana, '/api/billing/apple/transaction', { json: { signedTransaction: await signApple(transaction({ appAccountToken: token })) } });
    const status = (await api(ana, '/api/billing')).body;
    expect(status.credits).toBe(WELCOME + 2 * PACK);
    expect(status.history.filter((h: Json) => h.reason === 'purchase')).toHaveLength(2);
  });

  it('rejects a changed payload, an untrusted root and a broken chain', async () => {
    const ben = await makeUser('Ben');
    const signed = await signApple(transaction());
    const [h, , s] = signed.split('.');
    const forged = `${h}.${base64url(enc.encode(JSON.stringify(transaction({ productId: 'io.opensplit.app.receipts100', transactionId: 'forged' }))))}.${s}`;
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
    expect(await creditsOf(ben)).toBe(WELCOME);
  });

  it('refuses another app, another product, and a purchase made for someone else', async () => {
    const [cy, dee] = [await makeUser('Cy'), await makeUser('Dee')];
    const otherApp = await signApple(transaction({ bundleId: 'com.example.other' }));
    expect((await api(cy, '/api/billing/apple/transaction', { json: { signedTransaction: otherApp } })).body.error).toBe('wrong_app');
    const otherProduct = await signApple(transaction({ productId: 'io.opensplit.app.pro.monthly' }));
    expect((await api(cy, '/api/billing/apple/transaction', { json: { signedTransaction: otherProduct } })).body.error).toBe('unknown_product');

    const cyToken = (await api(cy, '/api/billing')).body.appAccountToken;
    const cysPurchase = await signApple(transaction({ appAccountToken: cyToken }));
    const stolen = await api(dee, '/api/billing/apple/transaction', { json: { signedTransaction: cysPurchase } });
    expect(stolen.status).toBe(409);
    expect(stolen.body.error).toBe('purchase_other_account');
    expect(await creditsOf(dee)).toBe(WELCOME);
  });

  it('follows App Store Server Notifications: a purchase, then its refund', async () => {
    const eve = await makeUser('Eve');
    const token = (await api(eve, '/api/billing')).body.appAccountToken;
    const tx = transaction({ appAccountToken: token });
    const notify = async (type: string, payload: Json) =>
      api(null, '/api/billing/apple/notifications', {
        json: { signedPayload: await signApple({ notificationType: type, data: { bundleId: 'io.opensplit.app', environment: 'Sandbox', signedTransactionInfo: await signApple(payload) } }) },
      });

    expect((await notify('ONE_TIME_CHARGE', tx)).status).toBe(200);
    expect(await creditsOf(eve)).toBe(WELCOME + PACK);
    expect((await notify('REFUND', { ...tx, revocationDate: Date.now() })).status).toBe(200);
    expect(await creditsOf(eve)).toBe(WELCOME);
    // A repeated refund notification does not take more.
    await notify('REFUND', { ...tx, revocationDate: Date.now() });
    expect(await creditsOf(eve)).toBe(WELCOME);

    // Apple's TEST notification and unsigned junk.
    expect((await api(null, '/api/billing/apple/notifications', { json: { signedPayload: await signApple({ notificationType: 'TEST' }) } })).status).toBe(200);
    expect((await api(null, '/api/billing/apple/notifications', { json: { signedPayload: 'a.b.c-not-a-real-signature' } })).status).toBe(400);
  });
});

// ------------------------------------------------------------ Stripe

const STRIPE_ENV = { STRIPE_SECRET_KEY: 'sk_test_fake_key_for_tests', STRIPE_PRICE_ID: 'price_test_pack', STRIPE_WEBHOOK_SECRET: 'whsec_test_secret' };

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
    expect((await stripeEvent('checkout.session.completed', { id: 'cs_x' }, 't=1,v1=00')).body.error).toBe('bad_signature');
  });

  it('sells the pack with a one-time Checkout, adds it once, and takes it back on a refund', async () => {
    const gus = await makeUser('Gus');
    expect((await api(gus, '/api/billing/stripe/checkout', { json: {} })).body.error).toBe('billing_unavailable');

    const session = { id: 'cs_test_gus', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_gus', client_reference_id: gus.id, customer: 'cus_gus', livemode: false };
    const sent: { url: string; body: string }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      sent.push({ url, body: String(init?.body ?? '') });
      if (url === 'https://api.stripe.com/v1/checkout/sessions') return Response.json({ url: 'https://checkout.stripe.com/c/pay/cs_test_gus' });
      if (url === 'https://api.stripe.com/v1/checkout/sessions/cs_test_gus') return Response.json(session);
      throw new Error(`unexpected fetch ${url}`);
    });
    const checkout = await api(gus, '/api/billing/stripe/checkout', { json: {}, env: STRIPE_ENV });
    expect(checkout.body.url).toBe('https://checkout.stripe.com/c/pay/cs_test_gus');
    const params = new URLSearchParams(sent[0]!.body);
    expect(params.get('mode')).toBe('payment');
    expect(params.get('client_reference_id')).toBe(gus.id);
    expect(params.get('line_items[0][price]')).toBe('price_test_pack');

    expect((await stripeEvent('checkout.session.completed', { id: 'cs_test_gus' })).status).toBe(200);
    expect(await creditsOf(gus)).toBe(WELCOME + PACK);
    // Stripe retries webhooks: still one pack.
    await stripeEvent('checkout.session.completed', { id: 'cs_test_gus' });
    expect(await creditsOf(gus)).toBe(WELCOME + PACK);

    // A partial refund leaves the pack; a full refund takes it back.
    await stripeEvent('charge.refunded', { id: 'ch_gus', payment_intent: 'pi_gus', refunded: false, amount: 2000, amount_refunded: 500 });
    expect(await creditsOf(gus)).toBe(WELCOME + PACK);
    await stripeEvent('charge.refunded', { id: 'ch_gus', payment_intent: 'pi_gus', refunded: true, amount: 2000, amount_refunded: 2000 });
    expect(await creditsOf(gus)).toBe(WELCOME);
  });

  it('returns to the page the buyer came from, and confirms the payment at once without the webhook', async () => {
    const [ivy, joe] = [await makeUser('Ivy'), await makeUser('Joe')];
    const session = { id: 'cs_test_ivy0000001', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_ivy', client_reference_id: ivy.id, customer: 'cus_ivy', livemode: true };
    const sent: { url: string; body: string }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      sent.push({ url, body: String(init?.body ?? '') });
      if (url === 'https://api.stripe.com/v1/checkout/sessions') return Response.json({ url: 'https://checkout.stripe.com/c/pay/cs_test_ivy0000001' });
      if (url === `https://api.stripe.com/v1/checkout/sessions/${session.id}`) return Response.json(session);
      throw new Error(`unexpected fetch ${url}`);
    });
    await api(ivy, '/api/billing/stripe/checkout', { json: { returnPath: '/receipts/abc' }, env: STRIPE_ENV });
    const params = new URLSearchParams(sent[0]!.body);
    expect(params.get('success_url')).toBe('http://localhost:5173/receipts/abc?credits=thanks&session_id={CHECKOUT_SESSION_ID}');
    expect(params.get('cancel_url')).toBe('http://localhost:5173/receipts/abc');
    // Another site is never a return address.
    await api(ivy, '/api/billing/stripe/checkout', { json: { returnPath: '//evil.example/x' }, env: STRIPE_ENV });
    expect(new URLSearchParams(sent.at(-1)!.body).get('cancel_url')).toBe('http://localhost:5173/');

    // Someone else cannot claim this session.
    expect((await api(joe, '/api/billing/stripe/confirm', { json: { sessionId: session.id }, env: STRIPE_ENV })).status).toBe(404);
    expect(await creditsOf(joe)).toBe(WELCOME);
    // The buyer confirms; the webhook arriving later adds nothing more.
    const confirmed = await api(ivy, '/api/billing/stripe/confirm', { json: { sessionId: session.id }, env: STRIPE_ENV });
    expect(confirmed.body).toEqual({ credits: WELCOME + PACK, paid: true });
    await stripeEvent('checkout.session.completed', { id: session.id });
    expect(await creditsOf(ivy)).toBe(WELCOME + PACK);
  });

  it('ignores unpaid sessions and people it does not know', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.endsWith('/cs_unpaid')) return Response.json({ id: 'cs_unpaid', mode: 'payment', payment_status: 'unpaid', payment_intent: 'pi_x', client_reference_id: 'nobody' });
      if (url.endsWith('/cs_nobody')) return Response.json({ id: 'cs_nobody', mode: 'payment', payment_status: 'paid', payment_intent: 'pi_y', client_reference_id: 'no-such-user' });
      throw new Error(`unexpected fetch ${url}`);
    });
    expect((await stripeEvent('checkout.session.completed', { id: 'cs_unpaid' })).status).toBe(200);
    expect((await stripeEvent('checkout.session.completed', { id: 'cs_nobody' })).status).toBe(200);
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
  it('verifies a purchase token with the Play API, consumes it, adds the pack once, and takes it back when voided', async () => {
    resetPlayTokenCache();
    const hal = await makeUser('Hal');
    const token = (await api(hal, '/api/billing')).body.appAccountToken;
    const playEnv = { GOOGLE_PLAY_SERVICE_ACCOUNT: await serviceAccount(), GOOGLE_PLAY_RTDN_TOKEN: 'rtdn-test-token' };
    let consumed = 0;
    const calls: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      calls.push(url);
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'ya29.test', expires_in: 3600 });
      if (url.endsWith(':consume')) {
        consumed += 1;
        return new Response('{}');
      }
      if (url.includes('/purchases/products/receipts_100/tokens/')) {
        return Response.json({ purchaseState: 0, consumptionState: consumed ? 1 : 0, purchaseType: 0, orderId: 'GPA.1', obfuscatedExternalAccountId: token });
      }
      throw new Error(`unexpected fetch ${url}`);
    });

    const bought = await api(hal, '/api/billing/play/purchase', { json: { purchaseToken: 'play-token-hal-0001' }, env: playEnv });
    expect(bought.body.credits).toBe(WELCOME + PACK);
    expect(calls.some((u) => u.includes('/applications/io.opensplit.app/purchases/products/receipts_100/tokens/play-token-hal-0001'))).toBe(true);
    expect(consumed).toBe(1);
    // Reported again: still one pack, and not consumed twice.
    await api(hal, '/api/billing/play/purchase', { json: { purchaseToken: 'play-token-hal-0001' }, env: playEnv });
    expect(await creditsOf(hal)).toBe(WELCOME + PACK);
    expect(consumed).toBe(1);

    const push = (query: string) =>
      api(null, `/api/billing/play/notifications${query}`, {
        json: { message: { data: btoa(JSON.stringify({ packageName: 'io.opensplit.app', voidedPurchaseNotification: { purchaseToken: 'play-token-hal-0001', productType: 2 } })) } },
        env: playEnv,
      });
    expect((await push('?token=wrong')).status).toBe(401);
    expect((await push('?token=rtdn-test-token')).status).toBe(200);
    expect(await creditsOf(hal)).toBe(WELCOME);
  });

  it('waits on a pending purchase and is off until a service account is set', async () => {
    const ivy = await makeUser('Ivy');
    expect((await api(ivy, '/api/billing/play/purchase', { json: { purchaseToken: 'play-token-ivy-0001' } })).body.error).toBe('billing_unavailable');
    resetPlayTokenCache();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'ya29.test', expires_in: 3600 });
      return Response.json({ purchaseState: 2 });
    });
    const pending = await api(ivy, '/api/billing/play/purchase', { json: { purchaseToken: 'play-token-ivy-0002' }, env: { GOOGLE_PLAY_SERVICE_ACCOUNT: await serviceAccount() } });
    expect(pending.status).toBe(409);
    expect(pending.body.error).toBe('purchase_pending');
    expect(await creditsOf(ivy)).toBe(WELCOME);
  });
});
