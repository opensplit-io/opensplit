import type { Jwk } from '../../src/auth/oidc';

/**
 * A fake identity provider (Google or Apple): an RS256 key pair, its public
 * JWKS, and a signer for ID tokens. Tests point the Worker at the JWKS with
 * setJwksForTesting().
 */

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface TestIssuer {
  jwk: Jwk;
  sign(claims: Record<string, unknown>, kid?: string): Promise<string>;
}

export async function createIssuer(kid: string): Promise<TestIssuer> {
  const keys = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const exported = (await crypto.subtle.exportKey('jwk', keys.publicKey)) as JsonWebKey;
  const jwk: Jwk = { kty: 'RSA', kid, alg: 'RS256', use: 'sig', n: exported.n!, e: exported.e! };

  return {
    jwk,
    async sign(claims, signKid = kid) {
      const header = b64url(enc.encode(JSON.stringify({ alg: 'RS256', kid: signKid, typ: 'JWT' })));
      const payload = b64url(enc.encode(JSON.stringify(claims)));
      const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, enc.encode(`${header}.${payload}`));
      return `${header}.${payload}.${b64url(new Uint8Array(signature))}`;
    },
  };
}

export const nowSeconds = () => Math.floor(Date.now() / 1000);
