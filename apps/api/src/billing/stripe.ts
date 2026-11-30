import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';
import { DAY_MS, type EntitlementStatus, type StoreState } from './products';

/**
 * Stripe for Pro on the web: Checkout for the first payment, the customer
 * portal to change the card or cancel, and webhooks to keep `entitlements`
 * current. Plain REST with fetch; the secret key never leaves the Worker.
 */

const API = 'https://api.stripe.com/v1';

export interface StripeSubscription {
  id: string;
  customer: string;
  status: string;
  livemode?: boolean;
  metadata?: Record<string, string>;
  /** Older API versions. Newer ones put the period end on each item. */
  current_period_end?: number;
  items?: { data?: { current_period_end?: number }[] };
}

export const stripeConfigured = (env: Env) => Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_ID);

async function stripe<T>(env: Env, method: 'GET' | 'POST' | 'DELETE', path: string, params?: Record<string, string>): Promise<T> {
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

export async function createCheckout(
  env: Env,
  input: { userId: string; email: string | null; customerId: string | null; origin: string },
): Promise<string> {
  const params: Record<string, string> = {
    mode: 'subscription',
    'line_items[0][price]': env.STRIPE_PRICE_ID!,
    'line_items[0][quantity]': '1',
    success_url: `${input.origin}/settings?pro=thanks`,
    cancel_url: `${input.origin}/settings`,
    // Both ways back to the account: the session (checkout.session.completed)
    // and the subscription itself (customer.subscription.*).
    client_reference_id: input.userId,
    'metadata[user_id]': input.userId,
    'subscription_data[metadata][user_id]': input.userId,
    allow_promotion_codes: 'true',
  };
  if (input.customerId) params.customer = input.customerId;
  else if (input.email) params.customer_email = input.email;
  return (await stripe<{ url: string }>(env, 'POST', '/checkout/sessions', params)).url;
}

export async function createPortal(env: Env, customerId: string, returnUrl: string): Promise<string> {
  return (await stripe<{ url: string }>(env, 'POST', '/billing_portal/sessions', { customer: customerId, return_url: returnUrl })).url;
}

export const getSubscription = (env: Env, id: string) => stripe<StripeSubscription>(env, 'GET', `/subscriptions/${encodeURIComponent(id)}`);

/** Cancel every live subscription of a customer at once (account deletion). */
export async function cancelSubscriptions(env: Env, customerId: string): Promise<number> {
  const list = await stripe<{ data: StripeSubscription[] }>(env, 'GET', `/subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=20`);
  const live = list.data.filter((s) => ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(s.status));
  for (const sub of live) await stripe(env, 'DELETE', `/subscriptions/${encodeURIComponent(sub.id)}`);
  return live.length;
}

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

const STATUS: Record<string, EntitlementStatus> = {
  active: 'active',
  trialing: 'active',
  past_due: 'grace',
  unpaid: 'expired',
  canceled: 'expired',
  incomplete_expired: 'expired',
  paused: 'expired',
};

/** Pro status from a subscription, or null while the first payment is still incomplete. */
export function stripeState(sub: StripeSubscription): StoreState | null {
  const status = STATUS[sub.status];
  if (!status) return null;
  const ends = [sub.current_period_end ?? 0, ...(sub.items?.data ?? []).map((i) => i.current_period_end ?? 0)];
  const periodEnd = Math.max(...ends) * 1000 || null;
  // Stripe retries a failed renewal for a while; Pro stays on meanwhile, with a limit
  // in case the final "canceled" event never arrives.
  const expiresAt = status === 'grace' && periodEnd ? periodEnd + 14 * DAY_MS : periodEnd;
  return { status, expiresAt, environment: sub.livemode ? 'production' : 'sandbox' };
}
