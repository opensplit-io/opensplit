import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';
import { fromBase64url } from '../lib/ids';
import { devToolsEnabled } from '../lib/origin';
import { APPLE_ROOT_CA_G3_DER_B64 } from './apple-root';
import { APPLE_PRO_PRODUCT, type StoreState } from './products';
import { equalBytes, importCertKey, isSignedBy, parseCertificate, type Certificate } from './x509';

/**
 * App Store signatures (StoreKit 2 and App Store Server Notifications V2).
 *
 * Every signed object is a JWS (ES256) whose header carries the certificate
 * chain (x5c): leaf, Apple WWDR intermediate, Apple Root CA - G3. We accept it
 * only when the root is exactly Apple's (pinned), each certificate signs the
 * next, the dates are valid, Apple's marker OIDs are present, and the leaf
 * key signs the JWS. Nobody can fake a purchase without Apple's keys.
 */

/** Apple marks its WWDR intermediate and its App Store signing leaf with these OIDs. */
const WWDR_INTERMEDIATE_OID = '1.2.840.113635.100.6.2.1';
const STORE_SIGNING_OID = '1.2.840.113635.100.6.11.1';

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Apple's root, plus (local dev and tests only) one extra root, for example
 * the certificate Xcode uses to sign StoreKit test purchases. A deployed
 * server ignores the extra root.
 */
function trustedRoots(env: Env): Uint8Array[] {
  const roots = [fromBase64(APPLE_ROOT_CA_G3_DER_B64)];
  if (devToolsEnabled(env) && env.APPLE_EXTRA_ROOT_CA_B64) roots.push(fromBase64(env.APPLE_EXTRA_ROOT_CA_B64));
  return roots;
}

const badSignature = () => new HTTPException(400, { message: 'bad_signature' });

export async function verifyAppleJws<T>(jws: string, env: Env, now = Date.now()): Promise<T> {
  const parts = jws.split('.');
  if (parts.length !== 3) throw badSignature();
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  let header: { alg?: string; x5c?: unknown };
  try {
    header = JSON.parse(new TextDecoder().decode(fromBase64url(headerPart)));
  } catch {
    throw badSignature();
  }
  if (header.alg !== 'ES256' || !Array.isArray(header.x5c) || header.x5c.length !== 3) throw badSignature();

  let chain: Certificate[];
  try {
    chain = (header.x5c as unknown[]).map((c) => parseCertificate(fromBase64(String(c))));
  } catch {
    throw badSignature();
  }
  const [leaf, intermediate, root] = chain as [Certificate, Certificate, Certificate];
  if (!trustedRoots(env).some((trusted) => equalBytes(trusted, root.der))) throw badSignature();
  if (chain.some((c) => now < c.notBefore || now > c.notAfter)) throw badSignature();
  if (!intermediate.extensions.has(WWDR_INTERMEDIATE_OID) || !leaf.extensions.has(STORE_SIGNING_OID)) throw badSignature();
  if (!(await isSignedBy(intermediate, root)) || !(await isSignedBy(leaf, intermediate))) throw badSignature();
  if (leaf.curve.name !== 'P-256') throw badSignature();

  const valid = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    await importCertKey(leaf),
    fromBase64url(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  );
  if (!valid) throw badSignature();
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64url(payloadPart))) as T;
  } catch {
    throw badSignature();
  }
}

/** JWSTransactionDecodedPayload (the fields OpenSplit uses). */
export interface AppleTransaction {
  transactionId: string;
  originalTransactionId: string;
  bundleId: string;
  productId: string;
  expiresDate?: number;
  revocationDate?: number;
  appAccountToken?: string;
  environment: string;
}

/** JWSRenewalInfoDecodedPayload (the fields OpenSplit uses). */
export interface AppleRenewal {
  gracePeriodExpiresDate?: number;
  isInBillingRetryPeriod?: boolean;
}

/** ResponseBodyV2DecodedPayload. */
export interface AppleNotification {
  notificationType: string;
  subtype?: string;
  data?: {
    bundleId?: string;
    environment?: string;
    signedTransactionInfo?: string;
    signedRenewalInfo?: string;
    /** 1 active, 2 expired, 3 billing retry, 4 grace period, 5 revoked. */
    status?: number;
  };
}

/** Is this our app and our product, from an environment this server accepts? */
export function checkAppleTransaction(env: Env, tx: AppleTransaction): void {
  if (tx.bundleId !== env.APPLE_BUNDLE_ID) throw new HTTPException(400, { message: 'wrong_app' });
  if (tx.productId !== APPLE_PRO_PRODUCT) throw new HTTPException(400, { message: 'unknown_product' });
  // App Review and TestFlight buy in the sandbox against the production server,
  // so both are accepted (and recorded). Xcode's local StoreKit testing is dev only.
  const local = tx.environment === 'Xcode' || tx.environment === 'LocalTesting';
  if (local ? !devToolsEnabled(env) : tx.environment !== 'Production' && tx.environment !== 'Sandbox') {
    throw new HTTPException(400, { message: 'wrong_environment' });
  }
}

const REVOKING_NOTIFICATIONS = new Set(['REFUND', 'REVOKE']);

/** Turn a transaction (and the renewal info and notification, when there are any) into Pro status. */
export function appleState(tx: AppleTransaction, renewal: AppleRenewal | null, notification: { type: string; status?: number } | null, now = Date.now()): StoreState {
  const environment = tx.environment === 'Production' ? 'production' : 'sandbox';
  const expires = tx.expiresDate ?? null;
  const graceEnd = renewal?.gracePeriodExpiresDate && renewal.gracePeriodExpiresDate > now ? renewal.gracePeriodExpiresDate : null;
  if (tx.revocationDate || (notification && REVOKING_NOTIFICATIONS.has(notification.type)) || notification?.status === 5) {
    return { status: 'revoked', expiresAt: tx.revocationDate ?? now, environment };
  }
  if (notification?.status === 4 || (graceEnd && (expires ?? 0) <= now)) {
    return { status: 'grace', expiresAt: graceEnd ?? expires, environment };
  }
  if (notification?.status === 2 || notification?.status === 3 || (expires !== null && expires <= now)) {
    return { status: 'expired', expiresAt: expires, environment };
  }
  return { status: 'active', expiresAt: expires, environment };
}
