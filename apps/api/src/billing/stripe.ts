import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';

/**
 * Stripe for the receipt pack on the web: a one-time Checkout payment, and
 * webhooks that add the credits (checkout.session.completed) or take them back
 * (charge.refunded). Plain REST with fetch; the secret key never leaves the
 * Worker. STRIPE_PRICE_ID is a one-time $20 price.
 */

const API = 'https://api.stripe.com/v1';

export interface StripeCheckoutSession {
  id: string;
  mode?: string;
  payment_status?: string;
  payment_intent?: string | null;
  client_reference_id?: string | null;
  customer?: string | null;
  livemode?: boolean;
  metadata?: Record<string, string>;
}

export interface StripeCharge {
  id: string;
  payment_intent?: string | null;
  refunded?: boolean;
  amount?: number;
  amount_refunded?: number;
}

export const stripeConfigured = (env: Env) => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID);

async function stripe<T>(env: Env, method: 'GET' | 'POST', path: string, params?: Record<string, string>): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      ...(params ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
    },
    body: params ? new URLSearchParams(params).toString() : undefined,
  });
  const body = (await response.json().catch(() => ({}))) as T & { error?: { message?: string } };
  if (!response.ok) {
    console.error('stripe_error', response.status, body.error?.message ?? '');
    throw new HTTPException(502, { message: 'billing_failed' });
  }
  return body;
}

/**
 * Start a one-time Checkout for the receipt pack. `returnPath` is the page to
 * come back to (Settings, or the receipt being sorted). On success Stripe adds
 * `credits=thanks&session_id=cs_…` so the page can confirm at once, without
 * waiting for the webhook.
 */
export async function createCheckout(
  env: Env,
  input: { userId: string; email: string | null; customerId: string | null; origin: string; returnPath?: string },
): Promise<string> {
  const back = `${input.origin}${input.returnPath ?? '/settings'}`;
  const join = back.includes('?') ? '&' : '?';
  const params: Record<string, string> = {
    mode: 'payment',
    'line_items[0][price]': env.STRIPE_PRICE_ID!,
    'line_items[0][quantity]': '1',
    // {CHECKOUT_SESSION_ID} is filled in by Stripe; it must stay unencoded.
    success_url: `${back}${join}credits=thanks&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: back,
    'payment_intent_data[description]': '100 OpenSplit receipt credits',
    // Both ways back to the account: the session and the payment itself.
    client_reference_id: input.userId,
    'metadata[user_id]': input.userId,
    'payment_intent_data[metadata][user_id]': input.userId,
    allow_promotion_codes: 'true',
  };
  if (input.customerId) params.customer = input.customerId;
  else {
    params.customer_creation = 'always';
    if (input.email) params.customer_email = input.email;
  }
  return (await stripe<{ url: string }>(env, 'POST', '/checkout/sessions', params)).url;
}

export const getCheckoutSession = (env: Env, id: string) => stripe<StripeCheckoutSession>(env, 'GET', `/checkout/sessions/${encodeURIComponent(id)}`);

const encoder = new TextEncoder();

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Stripe-Signature: "t=<unix>,v1=<hex hmac of `${t}.${payload}`>". Rejects replays older than 5 minutes. */
export async function verifyStripeSignature(payload: string, header: string | undefined, secret: string, now = Date.now()): Promise<boolean> {
  if (!header) return false;
  let timestamp = 0;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const index = part.indexOf('=');
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (key === 't') timestamp = Number(value);
    else if (key === 'v1' && value) signatures.push(value);
  }
  if (!Number.isFinite(timestamp) || timestamp <= 0 || signatures.length === 0) return false;
  if (Math.abs(now / 1000 - timestamp) > 300) return false;
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const expected = hex(new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${payload}`))));
  return signatures.some((s) => sameText(s, expected));
}
