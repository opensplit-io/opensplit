import { HTTPException } from 'hono/http-exception';
import { fromBase64url } from '../lib/ids';

/**
 * Verify Sign in with Apple and Google ID tokens (OpenID Connect JWTs) with
 * WebCrypto. The provider's public keys (JWKS) are fetched and cached.
 */

export interface Jwk {
  kty: string;
  kid: string;
  alg?: string;
  use?: string;
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
}

export interface IdTokenClaims {
  iss: string;
  aud: string | string[];
  sub: string;
  exp: number;
  iat?: number;
  nonce?: string;
  email?: string;
  /** Google sends a boolean; Apple sends "true"/"false" strings or a boolean. */
  email_verified?: boolean | string;
  is_private_email?: boolean | string;
  name?: string;
}

export interface Provider {
  name: 'apple' | 'google';
  issuers: string[];
  jwksUrl: string;
}

export const GOOGLE: Provider = {
  name: 'google',
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
  jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
};

export const APPLE: Provider = {
  name: 'apple',
  issuers: ['https://appleid.apple.com'],
  jwksUrl: 'https://appleid.apple.com/auth/keys',
};

const CLOCK_SKEW_S = 60;
const JWKS_TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, { keys: Jwk[]; expires: number }>();
const overrides = new Map<string, Jwk[]>();

/** Tests: serve these keys for a JWKS URL instead of fetching it. */
export function setJwksForTesting(url: string, keys: Jwk[] | null): void {
  if (keys) overrides.set(url, keys);
  else overrides.delete(url);
  cache.delete(url);
}

async function fetchKeys(url: string): Promise<Jwk[]> {
  const override = overrides.get(url);
  if (override) return override;
  const response = await fetch(url);
  if (!response.ok) throw new HTTPException(502, { message: 'jwks_unavailable' });
  const body = (await response.json()) as { keys?: Jwk[] };
  return body.keys ?? [];
}

async function findKey(url: string, kid: string): Promise<Jwk | undefined> {
  const now = Date.now();
  let entry = cache.get(url);
  if (!entry || entry.expires < now || !entry.keys.some((k) => k.kid === kid)) {
    // Refetch on a cache miss too: providers rotate keys.
    entry = { keys: await fetchKeys(url), expires: now + JWKS_TTL_MS };
    cache.set(url, entry);
  }
  return entry.keys.find((k) => k.kid === kid);
}

function decodeJson<T>(part: string): T {
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64url(part))) as T;
  } catch {
    throw new HTTPException(401, { message: 'invalid_token' });
  }
}

async function importKey(jwk: Jwk, alg: string): Promise<{ key: CryptoKey; params: SubtleCryptoSignAlgorithm }> {
  if (alg === 'RS256' && jwk.kty === 'RSA') {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    return { key, params: { name: 'RSASSA-PKCS1-v1_5' } };
  }
  if (alg === 'ES256' && jwk.kty === 'EC' && jwk.crv === 'P-256') {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    return { key, params: { name: 'ECDSA', hash: 'SHA-256' } };
  }
  throw new HTTPException(401, { message: 'invalid_token' });
}

export interface VerifyOptions {
  provider: Provider;
  /** Accepted `aud` values (web client id, iOS client id, Services ID, bundle id). */
  audiences: string[];
  /** If given, the token's `nonce` must equal this value. */
  nonce?: string;
}

export async function verifyIdToken(token: string, options: VerifyOptions): Promise<IdTokenClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new HTTPException(401, { message: 'invalid_token' });
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
  const header = decodeJson<{ alg?: string; kid?: string }>(headerPart);
  if (!header.alg || !header.kid) throw new HTTPException(401, { message: 'invalid_token' });

  const jwk = await findKey(options.provider.jwksUrl, header.kid);
  if (!jwk) throw new HTTPException(401, { message: 'invalid_token' });
  const { key, params } = await importKey(jwk, header.alg);
  const valid = await crypto.subtle.verify(
    params,
    key,
    fromBase64url(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  );
  if (!valid) throw new HTTPException(401, { message: 'invalid_token' });

  const claims = decodeJson<IdTokenClaims>(payloadPart);
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < now) {
    throw new HTTPException(401, { message: 'token_expired' });
  }
  if (typeof claims.iat === 'number' && claims.iat - CLOCK_SKEW_S > now) {
    throw new HTTPException(401, { message: 'invalid_token' });
  }
  if (!options.provider.issuers.includes(claims.iss)) throw new HTTPException(401, { message: 'invalid_token' });
  const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!audiences.some((aud) => options.audiences.includes(aud))) {
    throw new HTTPException(401, { message: 'invalid_token' });
  }
  if (options.nonce !== undefined && claims.nonce !== options.nonce) {
    throw new HTTPException(401, { message: 'invalid_nonce' });
  }
  if (typeof claims.sub !== 'string' || claims.sub.length === 0) {
    throw new HTTPException(401, { message: 'invalid_token' });
  }
  return claims;
}

export function isTrue(value: boolean | string | undefined): boolean {
  return value === true || value === 'true';
}
