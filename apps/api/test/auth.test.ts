import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { APPLE, GOOGLE, setJwksForTesting } from '../src/auth/oidc';
import { consoleOutbox } from '../src/lib/email';
import { sha256Hex } from '../src/lib/ids';
import { call, cookieHeader, cookiesFrom, json, ORIGIN, testEnv, uniqueEmail } from './helpers/http';
import { createIssuer, nowSeconds, type TestIssuer } from './helpers/jwt';
import { SoftPasskey } from './helpers/webauthn';

const db = (env as unknown as { DB: D1Database }).DB;

interface Me {
  id: string;
  name: string;
  email: string | null;
  emailRecoveryDisabled: boolean;
}

function latestCode(email: string): string {
  const message = [...consoleOutbox].reverse().find((m) => m.to === email);
  const code = message?.subject.match(/^(\d{6}) /)?.[1];
  if (!code) throw new Error(`no code sent to ${email}`);
  return code;
}

/** Make this address's codes look older, to step past the one-a-minute (or one-hour) limit in tests. */
async function ageCodes(email: string, ms: number): Promise<void> {
  await db.prepare('UPDATE email_codes SET created_at = created_at - ?, expires_at = expires_at - ? WHERE email = ?').bind(ms, ms, email).run();
}

async function requestCode(email: string): Promise<string> {
  const response = await call('/api/auth/email/start', { json: { email } });
  expect(response.status).toBe(200);
  return latestCode(email);
}

/** The full new-account flow: email code -> passkey -> session. */
async function signUp(email: string, name = 'Ana', session: 'cookie' | 'bearer' = 'cookie') {
  const code = await requestCode(email);
  const verify = await call('/api/auth/email/verify', { json: { email, code, name } });
  expect(verify.status).toBe(200);
  const body = await json<{ mode: string; challengeId: string; options: { challenge: string; user: { id: string } } }>(
    verify,
  );
  const passkey = await SoftPasskey.create(ORIGIN, 'localhost');
  const response = await call('/api/auth/passkey/register/verify', {
    json: { challengeId: body.challengeId, response: await passkey.register(body.options), session },
  });
  expect(response.status).toBe(200);
  const result = await json<{ user: Me; token?: string }>(response);
  const cookie = cookieHeader({ os_session: cookiesFrom(response).os_session ?? '' });
  return { mode: body.mode, passkey, user: result.user, token: result.token, cookie };
}

async function passkeyLogin(passkey: SoftPasskey, session: 'cookie' | 'bearer' = 'cookie') {
  const options = await json<{ challengeId: string; options: { challenge: string } }>(
    await call('/api/auth/passkey/login/options', { json: {} }),
  );
  return call('/api/auth/passkey/login/verify', {
    json: { challengeId: options.challengeId, response: await passkey.authenticate(options.options), session },
  });
}

let google: TestIssuer;
let apple: TestIssuer;

beforeAll(async () => {
  google = await createIssuer('google-test-key');
  apple = await createIssuer('apple-test-key');
  setJwksForTesting(GOOGLE.jwksUrl, [google.jwk]);
  setJwksForTesting(APPLE.jwksUrl, [apple.jwk]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('passkey sign-up (email code confirms, passkey signs in)', () => {
  it('creates an account with a passkey and a cookie session', async () => {
    const email = uniqueEmail('new');
    const { mode, user, cookie } = await signUp(email, 'Ana Lopez');
    expect(mode).toBe('new');
    expect(user.email).toBe(email);
    expect(user.name).toBe('Ana Lopez');

    const me = await call('/api/me', { cookie });
    expect(me.status).toBe(200);
    expect((await json<Me>(me)).id).toBe(user.id);
  });

  it('takes the name after the code: accountName on passkey registration wins', async () => {
    const email = uniqueEmail('later');
    const code = await requestCode(email);
    const verify = await call('/api/auth/email/verify', { json: { email, code } });
    const body = await json<{ mode: string; challengeId: string; suggestedName: string | null; options: { challenge: string; user: { id: string } } }>(verify);
    expect(body.mode).toBe('new');
    expect(body.suggestedName).toBeNull();
    const passkey = await SoftPasskey.create(ORIGIN, 'localhost');
    const response = await call('/api/auth/passkey/register/verify', {
      json: { challengeId: body.challengeId, response: await passkey.register(body.options), session: 'cookie', accountName: '  Lee   Park ' },
    });
    expect(response.status).toBe(200);
    expect((await json<{ user: Me }>(response)).user.name).toBe('Lee Park');
  });

  it('a correct email code alone does not sign anyone in', async () => {
    const email = uniqueEmail('codeonly');
    const code = await requestCode(email);
    const verify = await call('/api/auth/email/verify', { json: { email, code } });
    expect(verify.status).toBe(200);
    expect(cookiesFrom(verify).os_session).toBeUndefined();
    const body = await json<Record<string, unknown>>(verify);
    expect(body.token).toBeUndefined();
    expect(body.user).toBeUndefined();
  });

  it('the email does not say whether the address has an account', async () => {
    const email = uniqueEmail('enum');
    const fresh = await call('/api/auth/email/start', { json: { email } });
    const existing = uniqueEmail('enum2');
    await signUp(existing);
    await ageCodes(existing, 61_000);
    const known = await call('/api/auth/email/start', { json: { email: existing } });
    // The same answer for a new address and for one with an account.
    expect(await json(fresh)).toEqual({ ok: true, resendIn: 60 });
    expect(await json(known)).toEqual({ ok: true, resendIn: 60 });
  });

  it('a code works once', async () => {
    const email = uniqueEmail('once');
    const code = await requestCode(email);
    expect((await call('/api/auth/email/verify', { json: { email, code } })).status).toBe(200);
    const again = await call('/api/auth/email/verify', { json: { email, code } });
    expect(again.status).toBe(400);
  });

  it('a code stops working after 5 wrong guesses', async () => {
    const email = uniqueEmail('guess');
    const code = await requestCode(email);
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      expect((await call('/api/auth/email/verify', { json: { email, code: wrong } })).status).toBe(400);
    }
    expect((await call('/api/auth/email/verify', { json: { email, code } })).status).toBe(400);
  });

  it('a new code replaces the old one', async () => {
    const email = uniqueEmail('replace');
    const first = await requestCode(email);
    await ageCodes(email, 61_000);
    const second = await requestCode(email);
    if (first !== second) {
      expect((await call('/api/auth/email/verify', { json: { email, code: first } })).status).toBe(400);
    }
    expect((await call('/api/auth/email/verify', { json: { email, code: second } })).status).toBe(200);
  });

  it('sends one code a minute per address, and says how long to wait', async () => {
    const email = uniqueEmail('cooldown');
    const first = await call('/api/auth/email/start', { json: { email } });
    expect(await json(first)).toEqual({ ok: true, resendIn: 60 });
    const again = await call('/api/auth/email/start', { json: { email } });
    expect(again.status).toBe(429);
    const body = await json<{ error: string }>(again);
    expect(body.error).toBe('code_cooldown');
    const wait = Number(again.headers.get('Retry-After'));
    expect(wait).toBeGreaterThan(50);
    expect(wait).toBeLessThanOrEqual(60);
    // A minute later it works.
    await ageCodes(email, 61_000);
    expect((await call('/api/auth/email/start', { json: { email } })).status).toBe(200);
  });

  it('limits codes per address per hour', async () => {
    const email = uniqueEmail('limit');
    for (let i = 0; i < 5; i++) {
      expect((await call('/api/auth/email/start', { json: { email } })).status).toBe(200);
      await ageCodes(email, 61_000);
    }
    const sixth = await call('/api/auth/email/start', { json: { email } });
    expect(sixth.status).toBe(429);
    expect((await json<{ error: string }>(sixth)).error).toBe('too_many_codes');
    // Waits until the oldest of the five is an hour old (here about an hour minus 5 minutes).
    expect(Number(sixth.headers.get('Retry-After'))).toBeGreaterThan(50 * 60);
  });

  it('limits codes per IP address across many emails', async () => {
    const ip = `203.0.113.${(Date.now() % 200) + 1}`;
    const headers = { 'CF-Connecting-IP': ip };
    for (let i = 0; i < 20; i++) {
      expect((await call('/api/auth/email/start', { headers, json: { email: uniqueEmail(`spray${i}`) } })).status).toBe(200);
    }
    const blocked = await call('/api/auth/email/start', { headers, json: { email: uniqueEmail('spray-last') } });
    expect(blocked.status).toBe(429);
    expect((await json<{ error: string }>(blocked)).error).toBe('too_many_codes');
    // Another IP address is not affected.
    expect((await call('/api/auth/email/start', { headers: { 'CF-Connecting-IP': '198.51.100.7' }, json: { email: uniqueEmail('other-ip') } })).status).toBe(200);
  });

  it('the code email is themed, with the code in its own box and a text twin', async () => {
    const email = uniqueEmail('themed');
    const code = await requestCode(email);
    const message = [...consoleOutbox].reverse().find((m) => m.to === email)!;
    expect(message.html).toContain('/icon-192.png');
    expect(message.html).toContain('#FFD52E');
    expect(message.html).toContain(`>${code}</td>`);
    expect(message.text).toContain(`Your code: ${code}`);
  });

  it('a confirmed code allows passkey retries: a failed or cancelled attempt can be tried again', async () => {
    const email = uniqueEmail('retry');
    const code = await requestCode(email);
    const body = await json<{ challengeId: string; options: { challenge: string; user: { id: string } } }>(
      await call('/api/auth/email/verify', { json: { email, code } }),
    );
    const passkey = await SoftPasskey.create(ORIGIN, 'localhost');
    // A broken answer (like a closed passkey sheet followed by a bad retry) is refused...
    const bad = await call('/api/auth/passkey/register/verify', {
      json: { challengeId: body.challengeId, response: await passkey.register(body.options, { origin: 'https://evil.example' }) },
    });
    expect(bad.status).toBe(400);
    // ...but the challenge still works, without a new code.
    const good = await call('/api/auth/passkey/register/verify', {
      json: { challengeId: body.challengeId, response: await passkey.register(body.options), session: 'cookie', accountName: 'Rae' },
    });
    expect(good.status).toBe(200);
    expect((await json<{ user: Me }>(good)).user.name).toBe('Rae');
  });

  it('a registration challenge expires after 15 minutes', async () => {
    const email = uniqueEmail('stale');
    const code = await requestCode(email);
    const body = await json<{ challengeId: string; options: { challenge: string; user: { id: string } } }>(
      await call('/api/auth/email/verify', { json: { email, code } }),
    );
    await db.prepare('UPDATE auth_challenges SET expires_at = ? WHERE id = ?').bind(Date.now() - 1, body.challengeId).run();
    const passkey = await SoftPasskey.create(ORIGIN, 'localhost');
    const late = await call('/api/auth/passkey/register/verify', { json: { challengeId: body.challengeId, response: await passkey.register(body.options) } });
    expect(late.status).toBe(400);
    expect((await json<{ error: string }>(late)).error).toBe('challenge_invalid');
  });

  it('rejects a passkey answer made for another origin', async () => {
    const email = uniqueEmail('origin');
    const code = await requestCode(email);
    const body = await json<{ challengeId: string; options: { challenge: string; user: { id: string } } }>(
      await call('/api/auth/email/verify', { json: { email, code } }),
    );
    const passkey = await SoftPasskey.create(ORIGIN, 'localhost');
    const response = await call('/api/auth/passkey/register/verify', {
      json: {
        challengeId: body.challengeId,
        response: await passkey.register(body.options, { origin: 'https://evil.example' }),
      },
    });
    expect(response.status).toBe(400);
  });

  it('a registration challenge works once', async () => {
    const email = uniqueEmail('replay');
    const code = await requestCode(email);
    const body = await json<{ challengeId: string; options: { challenge: string; user: { id: string } } }>(
      await call('/api/auth/email/verify', { json: { email, code } }),
    );
    const passkey = await SoftPasskey.create(ORIGIN, 'localhost');
    const answer = await passkey.register(body.options);
    expect((await call('/api/auth/passkey/register/verify', { json: { challengeId: body.challengeId, response: answer } })).status).toBe(200);
    expect((await call('/api/auth/passkey/register/verify', { json: { challengeId: body.challengeId, response: answer } })).status).toBe(400);
  });
});

describe('passkey sign-in', () => {
  it('signs in with a discoverable passkey (cookie and bearer)', async () => {
    const { passkey, user } = await signUp(uniqueEmail('login'));

    const web = await passkeyLogin(passkey, 'cookie');
    expect(web.status).toBe(200);
    expect(cookiesFrom(web).os_session).toBeTruthy();

    const app = await passkeyLogin(passkey, 'bearer');
    expect(app.status).toBe(200);
    const { token } = await json<{ token: string }>(app);
    const me = await call('/api/me', { token });
    expect((await json<Me>(me)).id).toBe(user.id);
  });

  it('refuses an unknown passkey', async () => {
    const stranger = await SoftPasskey.create(ORIGIN, 'localhost');
    stranger.userHandle = 'c29tZW9uZQ';
    expect((await passkeyLogin(stranger)).status).toBe(401);
  });

  it('refuses a passkey answer whose user handle names another user', async () => {
    const { passkey } = await signUp(uniqueEmail('handle'));
    const options = await json<{ challengeId: string; options: { challenge: string } }>(
      await call('/api/auth/passkey/login/options', { json: {} }),
    );
    const answer = await passkey.authenticate(options.options, { userHandle: 'b3RoZXItdXNlcg' });
    const response = await call('/api/auth/passkey/login/verify', { json: { challengeId: options.challengeId, response: answer } });
    expect(response.status).toBe(401);
  });

  it('a bearer token is not accepted as a cookie, or the other way round', async () => {
    const { passkey } = await signUp(uniqueEmail('kinds'));
    const { token } = await json<{ token: string }>(await passkeyLogin(passkey, 'bearer'));
    expect((await call('/api/me', { cookie: `os_session=${token}` })).status).toBe(401);
  });

  it('logout ends the session', async () => {
    const { cookie } = await signUp(uniqueEmail('logout'));
    expect((await call('/api/auth/logout', { cookie, json: {} })).status).toBe(200);
    expect((await call('/api/me', { cookie })).status).toBe(401);
  });
});

describe('recovery and more passkeys', () => {
  it('an email code lets an existing user add a passkey on a new device', async () => {
    const email = uniqueEmail('recover');
    const { user } = await signUp(email);
    await ageCodes(email, 61_000);
    const code = await requestCode(email);
    const verify = await json<{ mode: string; challengeId: string; options: { challenge: string; user: { id: string } } }>(
      await call('/api/auth/email/verify', { json: { email, code } }),
    );
    expect(verify.mode).toBe('recovery');
    const second = await SoftPasskey.create(ORIGIN, 'localhost');
    const response = await call('/api/auth/passkey/register/verify', {
      json: { challengeId: verify.challengeId, response: await second.register(verify.options) },
    });
    expect((await json<{ user: Me }>(response)).user.id).toBe(user.id);
    expect((await passkeyLogin(second)).status).toBe(200);
  });

  it('a signed-in user can add a second passkey', async () => {
    const { cookie, user } = await signUp(uniqueEmail('second'));
    const options = await json<{ challengeId: string; options: { challenge: string; user: { id: string } } }>(
      await call('/api/auth/passkey/register/options', { cookie, json: {} }),
    );
    const second = await SoftPasskey.create(ORIGIN, 'localhost');
    const response = await call('/api/auth/passkey/register/verify', {
      cookie,
      json: { challengeId: options.challengeId, response: await second.register(options.options), name: 'Laptop' },
    });
    expect(response.status).toBe(200);
    const methods = await json<{ passkeys: { name: string | null }[] }>(await call('/api/auth/methods', { cookie }));
    expect(methods.passkeys.map((p) => p.name)).toContain('Laptop');
    const login = await passkeyLogin(second, 'bearer');
    expect((await json<{ user: Me }>(login)).user.id).toBe(user.id);
  });

  it('a session registration cannot be finished by someone else', async () => {
    const owner = await signUp(uniqueEmail('owner'));
    const other = await signUp(uniqueEmail('other'));
    const options = await json<{ challengeId: string; options: { challenge: string; user: { id: string } } }>(
      await call('/api/auth/passkey/register/options', { cookie: owner.cookie, json: {} }),
    );
    const key = await SoftPasskey.create(ORIGIN, 'localhost');
    const response = await call('/api/auth/passkey/register/verify', {
      cookie: other.cookie,
      json: { challengeId: options.challengeId, response: await key.register(options.options) },
    });
    expect(response.status).toBe(401);
  });

  it('the last sign-in method cannot be removed', async () => {
    const { cookie, passkey } = await signUp(uniqueEmail('last'));
    const response = await call(`/api/auth/passkeys/${passkey.id}`, { cookie, method: 'DELETE' });
    expect(response.status).toBe(409);
  });

  it('recovery by email can be turned off once Apple or Google is linked', async () => {
    const email = uniqueEmail('lock');
    const { cookie, token } = await signUp(email, 'Lock', 'bearer');
    void cookie;
    expect((await call('/api/auth/recovery', { token, method: 'PUT', json: { emailRecoveryDisabled: true } })).status).toBe(409);

    // Link Google from the app.
    const start = await json<{ stateId: string; nonce: string }>(
      await call('/api/auth/native/start', { json: { provider: 'google' } }),
    );
    const idToken = await google.sign({
      iss: 'https://accounts.google.com',
      aud: testEnv.GOOGLE_IOS_CLIENT_ID,
      sub: `google-${email}`,
      email,
      email_verified: true,
      nonce: start.nonce,
      exp: nowSeconds() + 300,
      iat: nowSeconds(),
    });
    expect((await call('/api/auth/native/google', { token, json: { stateId: start.stateId, idToken, link: true } })).status).toBe(200);
    expect((await call('/api/auth/recovery', { token, method: 'PUT', json: { emailRecoveryDisabled: true } })).status).toBe(200);

    // Codes are no longer emailed, and a guessed code does not work.
    await ageCodes(email, 61_000);
    const before = consoleOutbox.filter((m) => m.to === email).length;
    expect((await call('/api/auth/email/start', { json: { email } })).status).toBe(200);
    expect(consoleOutbox.filter((m) => m.to === email).length).toBe(before);
    expect((await call('/api/auth/email/verify', { json: { email, code: '123456' } })).status).toBe(400);
  });
});

describe('cookie sessions need the app origin for writes (CSRF)', () => {
  it('refuses a cookie-authenticated write from another origin or with no origin', async () => {
    const { cookie } = await signUp(uniqueEmail('csrf'));
    expect((await call('/api/auth/logout', { cookie, origin: 'https://evil.example', json: {} })).status).toBe(403);
    expect((await call('/api/auth/logout', { cookie, origin: null, json: {} })).status).toBe(403);
    expect((await call('/api/me', { cookie, origin: null })).status).toBe(200);
  });

  it('in local dev, an origin that names a different host is still refused', async () => {
    const { cookie } = await signUp(uniqueEmail('csrf2'));
    const evil = await call('/api/auth/logout', {
      cookie,
      origin: 'http://evil.example',
      headers: { Host: 'localhost:5173' },
      json: {},
    });
    expect(evil.status).toBe(403);
  });
});

describe('Sign in with Google and Apple from the apps', () => {
  async function nativeGoogle(claims: Record<string, unknown>, nonceOverride?: string) {
    const start = await json<{ stateId: string; nonce: string }>(
      await call('/api/auth/native/start', { json: { provider: 'google' } }),
    );
    const idToken = await google.sign({
      iss: 'https://accounts.google.com',
      aud: testEnv.GOOGLE_IOS_CLIENT_ID,
      nonce: nonceOverride ?? start.nonce,
      exp: nowSeconds() + 300,
      iat: nowSeconds(),
      ...claims,
    });
    return call('/api/auth/native/google', { json: { stateId: start.stateId, idToken } });
  }

  it('creates a user from a verified Google token and returns a bearer token', async () => {
    const email = uniqueEmail('google');
    const response = await nativeGoogle({ sub: `g-${email}`, email, email_verified: true, name: 'Gina' });
    expect(response.status).toBe(200);
    const body = await json<{ user: Me; token: string }>(response);
    expect(body.user.email).toBe(email);
    expect(body.user.name).toBe('Gina');
    expect((await call('/api/me', { token: body.token })).status).toBe(200);

    // The same Google account signs in to the same user.
    const again = await json<{ user: Me }>(await nativeGoogle({ sub: `g-${email}`, email, email_verified: true }));
    expect(again.user.id).toBe(body.user.id);
  });

  it('a verified Google email links to the existing passkey account', async () => {
    const email = uniqueEmail('linkg');
    const { user } = await signUp(email);
    const body = await json<{ user: Me }>(await nativeGoogle({ sub: `g2-${email}`, email, email_verified: true }));
    expect(body.user.id).toBe(user.id);
  });

  it('an unverified email never links to an existing account', async () => {
    const email = uniqueEmail('unverified');
    const { user } = await signUp(email);
    const body = await json<{ user: Me }>(await nativeGoogle({ sub: `g3-${email}`, email, email_verified: false }));
    expect(body.user.id).not.toBe(user.id);
    expect(body.user.email).toBeNull();
  });

  it('refuses a wrong nonce, a wrong audience, an expired token and a bad signature', async () => {
    const email = uniqueEmail('bad');
    expect((await nativeGoogle({ sub: 'x1', email }, 'not-the-nonce')).status).toBe(401);
    expect((await nativeGoogle({ sub: 'x2', email, aud: 'someone-else' })).status).toBe(401);
    expect((await nativeGoogle({ sub: 'x3', email, exp: nowSeconds() - 3600 })).status).toBe(401);

    const start = await json<{ stateId: string; nonce: string }>(
      await call('/api/auth/native/start', { json: { provider: 'google' } }),
    );
    const forger = await createIssuer('google-test-key');
    const forged = await forger.sign({
      iss: 'https://accounts.google.com',
      aud: testEnv.GOOGLE_IOS_CLIENT_ID,
      sub: 'x4',
      nonce: start.nonce,
      exp: nowSeconds() + 300,
    });
    expect((await call('/api/auth/native/google', { json: { stateId: start.stateId, idToken: forged } })).status).toBe(401);
  });

  it('a native state is single use', async () => {
    const start = await json<{ stateId: string; nonce: string }>(
      await call('/api/auth/native/start', { json: { provider: 'google' } }),
    );
    const idToken = await google.sign({
      iss: 'https://accounts.google.com',
      aud: testEnv.GOOGLE_IOS_CLIENT_ID,
      sub: 'single-use',
      nonce: start.nonce,
      exp: nowSeconds() + 300,
    });
    expect((await call('/api/auth/native/google', { json: { stateId: start.stateId, idToken } })).status).toBe(200);
    expect((await call('/api/auth/native/google', { json: { stateId: start.stateId, idToken } })).status).toBe(400);
  });

  it('signs in with Apple (hashed nonce, name from the app)', async () => {
    const start = await json<{ stateId: string; nonce: string }>(
      await call('/api/auth/native/start', { json: { provider: 'apple' } }),
    );
    const email = uniqueEmail('apple');
    const idToken = await apple.sign({
      iss: 'https://appleid.apple.com',
      aud: testEnv.APPLE_BUNDLE_ID,
      sub: `a-${email}`,
      email,
      email_verified: 'true',
      nonce: await sha256Hex(start.nonce),
      exp: nowSeconds() + 300,
    });
    const response = await call('/api/auth/native/apple', { json: { stateId: start.stateId, idToken, name: 'Ari Apple' } });
    expect(response.status).toBe(200);
    const body = await json<{ user: Me }>(response);
    expect(body.user.name).toBe('Ari Apple');
    expect(body.user.email).toBe(email);
  });

  it('a Google sign-in claims a placeholder with the same verified email', async () => {
    const email = uniqueEmail('placeholder');
    await db
      .prepare(`INSERT INTO users (id, email, name, is_placeholder, created_at, updated_at) VALUES (?, ?, 'Pat', 1, 0, 0)`)
      .bind('placeholder-' + email.length + Date.now(), email)
      .run();
    const row = await db.prepare(`SELECT id FROM users WHERE email = ?`).bind(email).first<{ id: string }>();
    const body = await json<{ user: Me }>(await nativeGoogle({ sub: `gp-${email}`, email, email_verified: true }));
    expect(body.user.id).toBe(row!.id);
    const after = await db.prepare(`SELECT is_placeholder FROM users WHERE id = ?`).bind(row!.id).first<{ is_placeholder: number }>();
    expect(after!.is_placeholder).toBe(0);
  });
});

describe('Sign in with Google and Apple in the browser', () => {
  it('Google: the callback needs the state cookie from the same browser', async () => {
    const start = await call('/api/auth/google/start?redirect=/groups', { env: { GOOGLE_CLIENT_SECRET: 'test-secret' } });
    expect(start.status).toBe(302);
    const location = new URL(start.headers.get('Location')!);
    expect(location.host).toBe('accounts.google.com');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    const state = location.searchParams.get('state')!;
    const nonce = location.searchParams.get('nonce')!;
    const stateCookie = cookiesFrom(start).os_oauth!;
    expect(stateCookie).toBe(state);

    // Without the cookie (another browser): back to sign-in with an error, and no session.
    const noCookie = await call(`/api/auth/google/callback?state=${state}&code=abc`, {
      env: { GOOGLE_CLIENT_SECRET: 'test-secret' },
    });
    expect(noCookie.status).toBe(302);
    expect(noCookie.headers.get('Location')).toContain('/signin?error=state_invalid');
    expect(cookiesFrom(noCookie).os_session).toBeUndefined();

    // With the cookie: the code is exchanged (mocked) and a session starts.
    const email = uniqueEmail('gweb');
    const idToken = await google.sign({
      iss: 'https://accounts.google.com',
      aud: testEnv.GOOGLE_CLIENT_ID,
      sub: `gw-${email}`,
      email,
      email_verified: true,
      nonce,
      exp: nowSeconds() + 300,
    });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url === 'https://oauth2.googleapis.com/token') return Response.json({ id_token: idToken });
      throw new Error(`unexpected fetch ${url}`);
    });
    const callback = await call(`/api/auth/google/callback?state=${state}&code=abc`, {
      cookie: `os_oauth=${stateCookie}`,
      origin: null,
      env: { GOOGLE_CLIENT_SECRET: 'test-secret' },
    });
    expect(fetchSpy).toHaveBeenCalledOnce();
    expect(callback.status).toBe(302);
    expect(callback.headers.get('Location')).toBe('/groups');
    const session = cookiesFrom(callback).os_session!;
    const me = await call('/api/me', { cookie: `os_session=${session}` });
    expect((await json<Me>(me)).email).toBe(email);
  });

  it('Google: an open redirect is not possible', async () => {
    const start = await call('/api/auth/google/start?redirect=//evil.example/x', {
      env: { GOOGLE_CLIENT_SECRET: 'test-secret' },
    });
    const state = new URL(start.headers.get('Location')!).searchParams.get('state')!;
    const row = await db.prepare(`SELECT redirect_to FROM oauth_states WHERE id = ?`).bind(state).first<{ redirect_to: string }>();
    expect(row!.redirect_to).toBe('/');
  });

  it('Apple: the form post parks the result; the finish step in the same browser signs in', async () => {
    const start = await call('/api/auth/apple/start');
    const location = new URL(start.headers.get('Location')!);
    expect(location.host).toBe('appleid.apple.com');
    const state = location.searchParams.get('state')!;
    const nonce = location.searchParams.get('nonce')!;
    const stateCookie = cookiesFrom(start).os_oauth!;

    const email = uniqueEmail('aweb');
    const idToken = await apple.sign({
      iss: 'https://appleid.apple.com',
      aud: testEnv.APPLE_SERVICES_ID,
      sub: `aw-${email}`,
      email,
      email_verified: 'true',
      nonce,
      exp: nowSeconds() + 300,
    });
    const form = new URLSearchParams({
      state,
      code: 'unused',
      id_token: idToken,
      user: JSON.stringify({ name: { firstName: 'Apple', lastName: 'Web' } }),
    });
    // Apple's post is cross-site: no cookies.
    const posted = await call('/api/auth/apple/callback', {
      body: form.toString(),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      origin: 'https://appleid.apple.com',
    });
    expect(posted.status).toBe(303);
    expect(cookiesFrom(posted).os_session).toBeUndefined();
    const finishPath = posted.headers.get('Location')!;

    // A different browser (no state cookie) cannot finish it.
    const stolen = await call(finishPath);
    expect(stolen.headers.get('Location')).toContain('/signin?error=state_invalid');

    const finished = await call(finishPath, { cookie: `os_oauth=${stateCookie}`, origin: null });
    expect(finished.status).toBe(302);
    expect(finished.headers.get('Location')).toBe('/');
    const session = cookiesFrom(finished).os_session!;
    const me = await json<Me>(await call('/api/me', { cookie: `os_session=${session}` }));
    expect(me.name).toBe('Apple Web');
    expect(me.email).toBe(email);
  });
});

describe('iOS association file', () => {
  it('serves webcredentials and applinks for the app', async () => {
    const response = await call('/.well-known/apple-app-site-association');
    expect(response.status).toBe(200);
    const body = await json<{ webcredentials: { apps: string[] } }>(response);
    expect(body.webcredentials.apps).toEqual(['426324Q3LG.io.opensplit.app']);
  });
});
