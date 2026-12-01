import { beforeAll, describe, expect, it } from 'vitest';
import { GOOGLE, setJwksForTesting } from '../src/auth/oidc';
import { consoleOutbox } from '../src/lib/email';
import { androidOrigin } from '../src/lib/origin';
import { call, json, testEnv, uniqueEmail } from './helpers/http';
import { createIssuer, nowSeconds, type TestIssuer } from './helpers/jwt';
import { SoftPasskey } from './helpers/webauthn';

/** A made-up signing certificate fingerprint (32 bytes). */
const CERT = Array.from({ length: 32 }, (_, i) => (i * 7 + 3).toString(16).padStart(2, '0').toUpperCase()).join(':');
const ANDROID = { ANDROID_CERT_SHA256: CERT };

let google: TestIssuer;

beforeAll(async () => {
  google = await createIssuer('google-android-test-key');
  setJwksForTesting(GOOGLE.jwksUrl, [google.jwk]);
});

describe('Android app links and passkeys', () => {
  it('assetlinks.json is empty until a certificate is set', async () => {
    const response = await call('/.well-known/assetlinks.json');
    expect(response.status).toBe(200);
    expect(await json<unknown[]>(response)).toEqual([]);
  });

  it('assetlinks.json names the app and its certificate for links and passkeys', async () => {
    const response = await call('/.well-known/assetlinks.json', { env: { ANDROID_CERT_SHA256: `${CERT.toLowerCase()}, not-a-fingerprint` } });
    const body = await json<{ relation: string[]; target: { package_name: string; sha256_cert_fingerprints: string[] } }[]>(response);
    expect(body).toHaveLength(1);
    expect(body[0]!.relation).toContain('delegate_permission/common.get_login_creds');
    expect(body[0]!.relation).toContain('delegate_permission/common.handle_all_urls');
    expect(body[0]!.target.package_name).toBe('io.opensplit.app');
    expect(body[0]!.target.sha256_cert_fingerprints).toEqual([CERT]);
  });

  it('the Android origin is base64url of the certificate hash', () => {
    const bytes = new Uint8Array(32).fill(0xfb);
    const fingerprint = Array.from(bytes, (b) => b.toString(16).toUpperCase()).join(':');
    expect(androidOrigin(fingerprint)).toBe('android:apk-key-hash:-_v7-_v7-_v7-_v7-_v7-_v7-_v7-_v7-_v7-_v7-_s');
  });

  it('a passkey made in the Android app registers and signs in, but only with a known certificate', async () => {
    const email = uniqueEmail('android');
    async function emailVerify() {
      expect((await call('/api/auth/email/start', { json: { email } })).status).toBe(200);
      const code = [...consoleOutbox].reverse().find((m) => m.to === email)?.subject.match(/^(\d{6}) /)?.[1];
      const response = await call('/api/auth/email/verify', { json: { email, code, name: 'Andy' } });
      expect(response.status).toBe(200);
      return json<{ challengeId: string; options: { challenge: string; user: { id: string } } }>(response);
    }
    const verify = await emailVerify();
    const passkey = await SoftPasskey.create(androidOrigin(CERT), 'localhost');
    const answer = await passkey.register(verify.options);

    // Without the certificate configured, the app's origin is refused.
    expect((await call('/api/auth/passkey/register/verify', { json: { challengeId: verify.challengeId, response: answer, session: 'bearer' } })).status).toBe(400);

    // A failed attempt does not use up the confirmed code: the same challenge works once the certificate is known.
    const registered = await call('/api/auth/passkey/register/verify', {
      env: ANDROID,
      json: { challengeId: verify.challengeId, response: await passkey.register(verify.options), session: 'bearer' },
    });
    expect(registered.status).toBe(200);
    expect((await json<{ token: string }>(registered)).token).toBeTruthy();

    const options = await json<{ challengeId: string; options: { challenge: string } }>(await call('/api/auth/passkey/login/options', { json: {} }));
    const login = await call('/api/auth/passkey/login/verify', {
      env: ANDROID,
      json: { challengeId: options.challengeId, response: await passkey.authenticate(options.options), session: 'bearer' },
    });
    expect(login.status).toBe(200);
  });
});

describe('Sign in with Google from the Android app', () => {
  it('accepts an ID token issued to the web client (the Credential Manager server client id)', async () => {
    const start = await json<{ stateId: string; nonce: string }>(await call('/api/auth/native/start', { json: { provider: 'google' } }));
    const email = uniqueEmail('gandroid');
    const idToken = await google.sign({
      iss: 'https://accounts.google.com',
      aud: testEnv.GOOGLE_CLIENT_ID,
      sub: `g-${email}`,
      email,
      email_verified: true,
      name: 'Droid',
      nonce: start.nonce,
      exp: nowSeconds() + 300,
      iat: nowSeconds(),
    });
    const response = await call('/api/auth/native/google', { json: { stateId: start.stateId, idToken } });
    expect(response.status).toBe(200);
    expect((await json<{ user: { email: string } }>(response)).user.email).toBe(email);
  });

  it('still refuses a token for another audience', async () => {
    const start = await json<{ stateId: string; nonce: string }>(await call('/api/auth/native/start', { json: { provider: 'google' } }));
    const idToken = await google.sign({
      iss: 'https://accounts.google.com',
      aud: 'someone-else.apps.googleusercontent.com',
      sub: 'g-other',
      email: uniqueEmail('gother'),
      email_verified: true,
      nonce: start.nonce,
      exp: nowSeconds() + 300,
      iat: nowSeconds(),
    });
    expect((await call('/api/auth/native/google', { json: { stateId: start.stateId, idToken } })).status).toBe(401);
  });
});
