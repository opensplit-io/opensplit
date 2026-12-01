import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';
import { base64url } from '../lib/ids';

/**
 * Google Play Billing, server side, for the one-time receipt pack (a
 * consumable in-app product). The app sends the purchase token; the server asks
 * the Play Developer API for the truth, then consumes the purchase so it can
 * be bought again (a consumed purchase is also acknowledged, so Play does not
 * refund it after 3 days). Real-time Developer Notifications report refunds.
 *
 * Auth: a service account with access to the app in Play Console, as JSON in
 * the GOOGLE_PLAY_SERVICE_ACCOUNT secret. OAuth with a signed JWT (RS256).
 */

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';

/** ProductPurchase (the fields OpenSplit uses). */
export interface PlayProductPurchase {
  /** 0 purchased, 1 canceled, 2 pending. */
  purchaseState?: number;
  /** 0 yet to be consumed, 1 consumed. */
  consumptionState?: number;
  orderId?: string;
  /** 0 test (license testers), 1 promo, 2 rewarded; absent for a normal purchase. */
  purchaseType?: number;
  obfuscatedExternalAccountId?: string;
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

function productUrl(packageName: string, productId: string, purchaseToken: string): string {
  return `${API}/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`;
}

export async function getPlayPurchase(env: Env, packageName: string, productId: string, purchaseToken: string): Promise<PlayProductPurchase> {
  const response = await fetch(productUrl(packageName, productId, purchaseToken), { headers: { Authorization: `Bearer ${await accessToken(env)}` } });
  if (response.status === 404 || response.status === 410 || response.status === 400) throw new HTTPException(400, { message: 'purchase_unknown' });
  if (!response.ok) throw new HTTPException(502, { message: 'billing_failed' });
  return (await response.json()) as PlayProductPurchase;
}

/** Mark the pack as used up, so the person can buy another one. */
export async function consumePlay(env: Env, packageName: string, productId: string, purchaseToken: string): Promise<void> {
  const response = await fetch(`${productUrl(packageName, productId, purchaseToken)}:consume`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken(env)}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (!response.ok) console.error('play_consume_failed', response.status);
}
