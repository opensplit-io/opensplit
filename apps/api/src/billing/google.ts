import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';
import { base64url } from '../lib/ids';
import type { StoreState } from './products';

/**
 * Google Play Billing, server side (the Android app comes in M7). The app sends
 * the purchase token; the server asks the Play Developer API for the truth,
 * acknowledges new purchases (Play refunds them after 3 days otherwise), and
 * Real-time Developer Notifications keep it current.
 *
 * Auth: a service account with access to the app in Play Console, as JSON in
 * the GOOGLE_PLAY_SERVICE_ACCOUNT secret. OAuth with a signed JWT (RS256).
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

export interface PlaySubscription {
  subscriptionState?: string;
  acknowledgementState?: string;
  testPurchase?: Record<string, unknown>;
  lineItems?: { productId?: string; expiryTime?: string }[];
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
}

export const playConfigured = (env: Env) => Boolean(env.GOOGLE_PLAY_SERVICE_ACCOUNT);

let cachedToken: { token: string; expires: number } | null = null;

/** Tests: forget the cached access token. */
export function resetPlayTokenCache(): void {
  cachedToken = null;
}

function pemToDer(pem: string): Uint8Array<ArrayBuffer> {
  const base64 = pem.replace(/-----[^-]+-----/g, '').replace(/\s+/g, '');
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

const encodeJson = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

async function accessToken(env: Env): Promise<string> {
  if (cachedToken && cachedToken.expires > Date.now() + 60_000) return cachedToken.token;
  let account: { client_email: string; private_key: string };
  try {
    account = JSON.parse(env.GOOGLE_PLAY_SERVICE_ACCOUNT ?? '');
  } catch {
    throw new HTTPException(503, { message: 'billing_unavailable' });
  }
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encodeJson({ alg: 'RS256', typ: 'JWT' })}.${encodeJson({ iss: account.client_email, scope: SCOPE, aud: TOKEN_URL, iat: now, exp: now + 3600 })}`;
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(account.private_key), { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned)));
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${base64url(signature)}` }).toString(),
  });
  if (!response.ok) throw new HTTPException(502, { message: 'billing_failed' });
  const body = (await response.json()) as { access_token: string; expires_in?: number };
  cachedToken = { token: body.access_token, expires: Date.now() + (body.expires_in ?? 3600) * 1000 };
  return body.access_token;
}

export async function getPlaySubscription(env: Env, packageName: string, purchaseToken: string): Promise<PlaySubscription> {
  const url = `${API}/${encodeURIComponent(packageName)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(purchaseToken)}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${await accessToken(env)}` } });
  if (response.status === 404 || response.status === 410 || response.status === 400) throw new HTTPException(400, { message: 'purchase_unknown' });
  if (!response.ok) throw new HTTPException(502, { message: 'billing_failed' });
  return (await response.json()) as PlaySubscription;
}

export async function acknowledgePlay(env: Env, packageName: string, productId: string, purchaseToken: string): Promise<void> {
  const url = `${API}/${encodeURIComponent(packageName)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}:acknowledge`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken(env)}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) console.error('play_acknowledge_failed', response.status);
}

/** Pro status from a SubscriptionPurchaseV2, or null while the purchase is pending. */
export function playState(sub: PlaySubscription, now = Date.now()): StoreState | null {
  const expiries = (sub.lineItems ?? []).map((i) => (i.expiryTime ? Date.parse(i.expiryTime) : 0)).filter((t) => Number.isFinite(t));
  const expiresAt = expiries.length ? Math.max(...expiries) : null;
  const environment = sub.testPurchase ? 'sandbox' : 'production';
  switch (sub.subscriptionState) {
    case 'SUBSCRIPTION_STATE_ACTIVE':
      return { status: 'active', expiresAt, environment };
    case 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD':
      return { status: 'grace', expiresAt, environment };
    case 'SUBSCRIPTION_STATE_CANCELED':
      // Cancelled means "will not renew": Pro lasts until the paid period ends.
      return { status: expiresAt && expiresAt > now ? 'active' : 'expired', expiresAt, environment };
    case 'SUBSCRIPTION_STATE_PENDING':
      return null;
    default:
      // ON_HOLD, PAUSED, EXPIRED, PENDING_PURCHASE_CANCELED.
      return { status: 'expired', expiresAt, environment };
  }
}
