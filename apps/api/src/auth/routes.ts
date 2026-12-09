import { and, count, eq } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { AppEnv } from '../app-env';
import * as schema from '../db/schema';
import { newId, newToken, sha256, sha256Hex } from '../lib/ids';
import {
  assertSameOrigin,
  createSession,
  currentUserId,
  destroySession,
  requireUser,
  type SessionKind,
} from '../lib/session';
import { appOrigin, devToolsEnabled, isHttpsOrigin, relyingParty } from '../lib/origin';
import { checkTurnstile } from '../lib/turnstile';
import { clientIp, jsonBody, safeRedirectPath } from '../lib/validate';
import { issueCode, normalizeEmail, useCode } from './codes';
import { resolveIdentity, type VerifiedIdentity } from './identity';
import { isReviewCode, isReviewEmail, reviewUserId } from './review';
import { APPLE, GOOGLE, isTrue, verifyIdToken } from './oidc';
import {
  consumeChallenge,
  passkeyInsert,
  peekChallenge,
  startAuthentication,
  startRegistration,
  takeChallenge,
  verifyAuthentication,
  verifyRegistration,
  type RegistrationTarget,
} from './passkeys';
import { cleanName, loadUser, nameFromEmail, publicMe } from './users';

/**
 * Sign-in for OpenSplit: Sign in with Apple, Sign in with Google and passkeys.
 * There are no passwords. An email code only confirms the mailbox before a
 * passkey is created (new account, placeholder claim, recovery); a code never
 * starts a session by itself.
 */
export const auth = new Hono<AppEnv>();

export const OAUTH_COOKIE = 'os_oauth';
const OAUTH_TTL = 10 * 60 * 1000;
const sessionKind = z.enum(['cookie', 'bearer']).default('cookie');

async function signedIn(c: Context<AppEnv>, userId: string, kind: SessionKind) {
  const token = await createSession(c, userId, kind);
  const user = await loadUser(c.var.db, userId);
  return c.json({ user: publicMe(user), ...(kind === 'bearer' ? { token } : {}) });
}

/** Which sign-in buttons the app should show on this origin. */
auth.get('/providers', (c) => {
  const origin = appOrigin(c);
  const host = new URL(origin).hostname;
  return c.json({
    // WebAuthn needs a secure context: https, or plain http on localhost. An IP address never works.
    passkey: (origin.startsWith('https://') || host === 'localhost') && !/^[\d.]+$|:/.test(host),
    google: Boolean(c.env.GOOGLE_CLIENT_SECRET) && origin === c.env.APP_ORIGIN,
    // Apple only accepts the return URL registered for the Services ID (https://opensplit.io).
    apple: origin === c.env.APP_ORIGIN && origin.startsWith('https://'),
    demo: devToolsEnabled(c.env),
    origin,
  });
});

// ------------------------------------------------------------ email code -> passkey

auth.post('/email/start', async (c) => {
  const body = await jsonBody(
    c,
    z.object({ email: z.string().max(320), turnstileToken: z.string().max(4096).optional() }),
  );
  const ip = clientIp(c);
  await checkTurnstile(c.env, body.turnstileToken, ip);
  const email = normalizeEmail(body.email);
  // The App Review address has no mailbox: nothing is sent, the code is fixed.
  if (isReviewEmail(c.env, email)) return c.json({ ok: true, resendIn: 60 });
  const { resendIn } = await issueCode(c.var.db, c.env, email, ip);
  // resendIn: seconds until another code may be sent (the apps show a countdown).
  return c.json({ ok: true, resendIn });
});

/** Confirms the code and returns passkey creation options. It does NOT sign anyone in. */
auth.post('/email/verify', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      email: z.string().max(320),
      code: z.string().max(12),
      name: z.string().max(200).optional(),
      /** Only for the App Review login, which signs in here: the apps ask for a bearer token. */
      session: sessionKind,
    }),
  );
  const db = c.var.db;
  const email = normalizeEmail(body.email);
  if (isReviewEmail(c.env, email)) {
    if (!isReviewCode(c.env, body.code)) throw new HTTPException(400, { message: 'code_invalid' });
    const userId = await reviewUserId(db, email);
    const token = await createSession(c, userId, body.session);
    const user = await loadUser(db, userId);
    return c.json({ mode: 'signedIn', user: publicMe(user), ...(body.session === 'bearer' ? { token } : {}) });
  }
  const purpose = await useCode(db, email, body.code.trim());
  const user = await db.select().from(schema.users).where(eq(schema.users.email, email)).get();
  const name = cleanName(body.name);

  let target: RegistrationTarget;
  let mode: 'new' | 'claim' | 'recovery';
  if (user?.deletedAt) {
    throw new HTTPException(409, { message: 'email_unavailable' });
  } else if (user && !user.isPlaceholder) {
    if (purpose !== 'passkey_recovery' || user.emailRecoveryDisabled) {
      throw new HTTPException(400, { message: 'code_invalid' });
    }
    mode = 'recovery';
    target = {
      source: 'email',
      userId: user.id,
      pendingUserId: null,
      pendingName: null,
      email,
      userName: email,
      displayName: user.name,
    };
  } else if (user) {
    mode = 'claim';
    target = {
      source: 'email',
      userId: user.id,
      pendingUserId: null,
      pendingName: name,
      email,
      userName: email,
      displayName: name ?? user.name,
    };
  } else {
    mode = 'new';
    target = {
      source: 'email',
      userId: null,
      pendingUserId: newId(),
      pendingName: name,
      email,
      userName: email,
      displayName: name ?? nameFromEmail(email),
    };
  }
  const { challengeId, options } = await startRegistration(db, relyingParty(c), target);
  // A claimed placeholder already has the name a friend typed: offer it to prefill
  // the name step. The caller has just proved they own this address.
  return c.json({ mode, challengeId, options, suggestedName: mode === 'claim' ? user!.name : null });
});

/** A signed-in user adds another passkey (another device or password manager). */
auth.post('/passkey/register/options', requireUser, async (c) => {
  const user = await loadUser(c.var.db, currentUserId(c));
  const result = await startRegistration(c.var.db, relyingParty(c), {
    source: 'session',
    userId: user.id,
    pendingUserId: null,
    pendingName: null,
    email: null,
    userName: user.email ?? user.name,
    displayName: user.name,
  });
  return c.json(result);
});

auth.post('/passkey/register/verify', async (c) => {
  const body = await jsonBody(
    c,
    z.object({
      challengeId: z.string().max(64),
      response: z.unknown(),
      /** The passkey's label ("Chrome on macOS"). */
      name: z.string().max(80).optional(),
      /**
       * New accounts and placeholder claims: the person's name, when the app asks
       * for it after the code step instead of with it. Wins over the name sent
       * to /email/verify. Ignored for recovery and for signed-in users.
       */
      accountName: z.string().max(200).optional(),
      session: sessionKind,
    }),
  );
  const db = c.var.db;
  // Read, not used up: a closed passkey sheet or a failed attempt can be tried
  // again with the same challenge until it expires. Only the challenge's owner
  // has its id (it came back from a correct email code, or a signed-in request).
  const challenge = await peekChallenge(db, body.challengeId);
  const accountName = cleanName(body.accountName) ?? challenge.pendingName;

  if (challenge.source === 'session') {
    if (!c.var.userId || c.var.userId !== challenge.userId) throw new HTTPException(401, { message: 'unauthorized' });
    assertSameOrigin(c);
  }

  const passkey = await verifyRegistration(relyingParty(c), challenge, body.response);
  const duplicate = await db
    .select({ id: schema.passkeys.id })
    .from(schema.passkeys)
    .where(eq(schema.passkeys.id, passkey.id))
    .get();
  if (duplicate) throw new HTTPException(409, { message: 'passkey_exists' });
  // A valid passkey: now the challenge is used up, exactly once.
  if (!(await consumeChallenge(db, challenge.id))) throw new HTTPException(400, { message: 'challenge_invalid' });
  const label = cleanName(body.name);
  const now = Date.now();

  if (challenge.source === 'session') {
    await db.insert(schema.passkeys).values(passkeyInsert(challenge.userId!, passkey, label));
    return c.json({ ok: true });
  }

  // Email-confirmed: a new account, a placeholder claim, or a recovery.
  let userId: string;
  if (challenge.pendingUserId) {
    const email = challenge.email!;
    const taken = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).get();
    if (taken) throw new HTTPException(409, { message: 'email_taken' });
    userId = challenge.pendingUserId;
    await db.batch([
      db.insert(schema.users).values({
        id: userId,
        email,
        emailVerified: true,
        name: accountName ?? nameFromEmail(email),
        createdAt: now,
        updatedAt: now,
      }),
      db.insert(schema.passkeys).values(passkeyInsert(userId, passkey, label)),
    ]);
  } else {
    userId = challenge.userId!;
    const user = await loadUser(db, userId);
    if (user.isPlaceholder) {
      await db.batch([
        db
          .update(schema.users)
          .set({
            isPlaceholder: false,
            emailVerified: true,
            ...(accountName ? { name: accountName } : {}),
            updatedAt: now,
          })
          .where(eq(schema.users.id, userId)),
        db.insert(schema.passkeys).values(passkeyInsert(userId, passkey, label)),
      ]);
    } else {
      await db.insert(schema.passkeys).values(passkeyInsert(userId, passkey, label));
    }
  }
  return signedIn(c, userId, body.session);
});

// ------------------------------------------------------------ passkey sign-in

auth.post('/passkey/login/options', async (c) => c.json(await startAuthentication(c.var.db, relyingParty(c))));

auth.post('/passkey/login/verify', async (c) => {
  const body = await jsonBody(c, z.object({ challengeId: z.string().max(64), response: z.unknown(), session: sessionKind }));
  const challenge = await takeChallenge(c.var.db, body.challengeId, 'authenticate');
  const userId = await verifyAuthentication(c.var.db, relyingParty(c), challenge, body.response);
  return signedIn(c, userId, body.session);
});

// ------------------------------------------------------------ sign-in methods

async function signInMethodCount(c: Context<AppEnv>, userId: string): Promise<number> {
  const db = c.var.db;
  const [passkeys, identities] = await Promise.all([
    db.select({ n: count() }).from(schema.passkeys).where(eq(schema.passkeys.userId, userId)).get(),
    db.select({ n: count() }).from(schema.identities).where(eq(schema.identities.userId, userId)).get(),
  ]);
  return (passkeys?.n ?? 0) + (identities?.n ?? 0);
}

auth.get('/methods', requireUser, async (c) => {
  const userId = currentUserId(c);
  const db = c.var.db;
  const [passkeys, identities] = await Promise.all([
    db
      .select({
        id: schema.passkeys.id,
        name: schema.passkeys.name,
        backedUp: schema.passkeys.backedUp,
        createdAt: schema.passkeys.createdAt,
        lastUsedAt: schema.passkeys.lastUsedAt,
      })
      .from(schema.passkeys)
      .where(eq(schema.passkeys.userId, userId))
      .all(),
    db
      .select({
        id: schema.identities.id,
        provider: schema.identities.provider,
        email: schema.identities.email,
        createdAt: schema.identities.createdAt,
      })
      .from(schema.identities)
      .where(eq(schema.identities.userId, userId))
      .all(),
  ]);
  return c.json({ passkeys, identities });
});

auth.patch('/passkeys/:id', requireUser, async (c) => {
  const body = await jsonBody(c, z.object({ name: z.string().max(80) }));
  const result = await c.var.db
    .update(schema.passkeys)
    .set({ name: cleanName(body.name) })
    .where(and(eq(schema.passkeys.id, c.req.param('id')), eq(schema.passkeys.userId, currentUserId(c))))
    .returning({ id: schema.passkeys.id });
  if (result.length === 0) throw new HTTPException(404, { message: 'not_found' });
  return c.json({ ok: true });
});

auth.delete('/passkeys/:id', requireUser, async (c) => {
  const userId = currentUserId(c);
  if ((await signInMethodCount(c, userId)) <= 1) throw new HTTPException(409, { message: 'last_sign_in_method' });
  const result = await c.var.db
    .delete(schema.passkeys)
    .where(and(eq(schema.passkeys.id, c.req.param('id')), eq(schema.passkeys.userId, userId)))
    .returning({ id: schema.passkeys.id });
  if (result.length === 0) throw new HTTPException(404, { message: 'not_found' });
  return c.json({ ok: true });
});

auth.delete('/identities/:id', requireUser, async (c) => {
  const userId = currentUserId(c);
  if ((await signInMethodCount(c, userId)) <= 1) throw new HTTPException(409, { message: 'last_sign_in_method' });
  const result = await c.var.db
    .delete(schema.identities)
    .where(and(eq(schema.identities.id, c.req.param('id')), eq(schema.identities.userId, userId)))
    .returning({ id: schema.identities.id });
  if (result.length === 0) throw new HTTPException(404, { message: 'not_found' });
  return c.json({ ok: true });
});

/** "Recovery only with Apple or Google": turn email-code recovery off or on. */
auth.put('/recovery', requireUser, async (c) => {
  const body = await jsonBody(c, z.object({ emailRecoveryDisabled: z.boolean() }));
  const userId = currentUserId(c);
  const db = c.var.db;
  if (body.emailRecoveryDisabled) {
    const linked = await db.select({ n: count() }).from(schema.identities).where(eq(schema.identities.userId, userId)).get();
    if ((linked?.n ?? 0) === 0) throw new HTTPException(409, { message: 'link_apple_or_google_first' });
  }
  await db
    .update(schema.users)
    .set({ emailRecoveryDisabled: body.emailRecoveryDisabled, updatedAt: Date.now() })
    .where(eq(schema.users.id, userId))
    .run();
  return c.json({ ok: true });
});

auth.post('/logout', requireUser, async (c) => {
  await destroySession(c);
  return c.json({ ok: true });
});

// ------------------------------------------------------------ browser OAuth (Google, Apple)

function setStateCookie(c: Context<AppEnv>, id: string): void {
  setCookie(c, OAUTH_COOKIE, id, {
    httpOnly: true,
    secure: isHttpsOrigin(c),
    sameSite: 'Lax',
    path: '/api/auth',
    maxAge: Math.floor(OAUTH_TTL / 1000),
  });
}

async function startState(c: Context<AppEnv>, provider: 'apple' | 'google', withVerifier: boolean) {
  const link = c.req.query('link') === '1';
  if (link && !c.var.userId) throw new HTTPException(401, { message: 'unauthorized' });
  const id = newId();
  const nonce = newToken();
  const codeVerifier = withVerifier ? newToken() : null;
  const now = Date.now();
  await c.var.db.insert(schema.oauthStates).values({
    id,
    provider,
    nonce,
    codeVerifier,
    linkUserId: link ? c.var.userId : null,
    redirectTo: safeRedirectPath(c.req.query('redirect')),
    createdAt: now,
    expiresAt: now + OAUTH_TTL,
  });
  setStateCookie(c, id);
  return { id, nonce, codeVerifier };
}

/** Take a browser flow's state row. The state cookie must match: the flow ends in the browser that started it. */
async function takeBrowserState(c: Context<AppEnv>, provider: 'apple' | 'google') {
  const state = c.req.query('state');
  const cookie = getCookie(c, OAUTH_COOKIE);
  deleteCookie(c, OAUTH_COOKIE, { path: '/api/auth' });
  if (!state || !cookie || cookie !== state) throw new HTTPException(400, { message: 'state_invalid' });
  const rows = await c.var.db
    .delete(schema.oauthStates)
    .where(and(eq(schema.oauthStates.id, state), eq(schema.oauthStates.provider, provider)))
    .returning();
  const row = rows[0];
  if (!row || row.expiresAt <= Date.now()) throw new HTTPException(400, { message: 'state_invalid' });
  return row;
}

async function finishBrowserSignIn(
  c: Context<AppEnv>,
  identity: VerifiedIdentity,
  row: { linkUserId: string | null; redirectTo: string },
): Promise<Response> {
  if (row.linkUserId && c.var.userId !== row.linkUserId) {
    throw new HTTPException(401, { message: 'link_session_mismatch' });
  }
  const userId = await resolveIdentity(c.var.db, identity, row.linkUserId);
  if (!row.linkUserId) await createSession(c, userId, 'cookie');
  return c.redirect(row.redirectTo, 302);
}

/** Browser flows end in a redirect: an error goes back to the sign-in page with a code. */
async function browserFlow(c: Context<AppEnv>, run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof HTTPException) {
      return c.redirect(`/signin?error=${encodeURIComponent(error.message || 'sign_in_failed')}`, 302);
    }
    throw error;
  }
}

auth.get('/google/start', async (c) => {
  if (!c.env.GOOGLE_CLIENT_SECRET) throw new HTTPException(503, { message: 'google_not_configured' });
  const state = await startState(c, 'google', true);
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID,
    redirect_uri: `${appOrigin(c)}/api/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state: state.id,
    nonce: state.nonce,
    code_challenge: await sha256(state.codeVerifier!),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  }).toString();
  return c.redirect(url.toString(), 302);
});

auth.get('/google/callback', (c) =>
  browserFlow(c, async () => {
    const row = await takeBrowserState(c, 'google');
    const code = c.req.query('code');
    if (c.req.query('error') || !code) throw new HTTPException(400, { message: 'cancelled' });
    const response = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: c.env.GOOGLE_CLIENT_ID,
        client_secret: c.env.GOOGLE_CLIENT_SECRET ?? '',
        redirect_uri: `${appOrigin(c)}/api/auth/google/callback`,
        grant_type: 'authorization_code',
        code_verifier: row.codeVerifier ?? '',
      }).toString(),
    });
    const tokens = (await response.json().catch(() => ({}))) as { id_token?: string };
    if (!response.ok || !tokens.id_token) throw new HTTPException(400, { message: 'google_exchange_failed' });
    const claims = await verifyIdToken(tokens.id_token, {
      provider: GOOGLE,
      audiences: [c.env.GOOGLE_CLIENT_ID],
      nonce: row.nonce,
    });
    return finishBrowserSignIn(
      c,
      {
        provider: 'google',
        subject: claims.sub,
        email: claims.email ?? null,
        emailVerified: isTrue(claims.email_verified),
        name: claims.name ?? null,
      },
      row,
    );
  }),
);

auth.get('/apple/start', async (c) => {
  const state = await startState(c, 'apple', false);
  const url = new URL('https://appleid.apple.com/auth/authorize');
  url.search = new URLSearchParams({
    client_id: c.env.APPLE_SERVICES_ID,
    redirect_uri: `${appOrigin(c)}/api/auth/apple/callback`,
    response_type: 'code id_token',
    response_mode: 'form_post',
    scope: 'name email',
    state: state.id,
    nonce: state.nonce,
  }).toString();
  return c.redirect(url.toString(), 302);
});

/**
 * Apple posts the result cross-site, so the browser's state cookie is not sent
 * here. The verified identity is parked on the state row, and the browser is
 * sent on to /apple/finish, a top-level GET that does carry the cookie.
 */
auth.post('/apple/callback', (c) =>
  browserFlow(c, async () => {
    const form = await c.req.parseBody();
    const state = typeof form.state === 'string' ? form.state : '';
    const db = c.var.db;
    const row = await db
      .select()
      .from(schema.oauthStates)
      .where(and(eq(schema.oauthStates.id, state), eq(schema.oauthStates.provider, 'apple')))
      .get();
    if (!row || row.expiresAt <= Date.now() || row.result) throw new HTTPException(400, { message: 'state_invalid' });
    if (typeof form.error === 'string' || typeof form.id_token !== 'string') {
      await db.delete(schema.oauthStates).where(eq(schema.oauthStates.id, state)).run();
      throw new HTTPException(400, { message: 'cancelled' });
    }
    const claims = await verifyIdToken(form.id_token, {
      provider: APPLE,
      audiences: [c.env.APPLE_SERVICES_ID],
      nonce: row.nonce,
    });
    // Apple sends the name only on the first sign-in, as a JSON form field.
    let name: string | null = null;
    if (typeof form.user === 'string') {
      try {
        const user = JSON.parse(form.user) as { name?: { firstName?: string; lastName?: string } };
        name = cleanName([user.name?.firstName, user.name?.lastName].filter(Boolean).join(' '));
      } catch {
        name = null;
      }
    }
    const identity: VerifiedIdentity = {
      provider: 'apple',
      subject: claims.sub,
      email: claims.email ?? null,
      emailVerified: isTrue(claims.email_verified),
      name,
    };
    await db
      .update(schema.oauthStates)
      .set({ result: JSON.stringify(identity) })
      .where(eq(schema.oauthStates.id, state))
      .run();
    return c.redirect(`/api/auth/apple/finish?state=${encodeURIComponent(state)}`, 303);
  }),
);

auth.get('/apple/finish', (c) =>
  browserFlow(c, async () => {
    const row = await takeBrowserState(c, 'apple');
    if (!row.result) throw new HTTPException(400, { message: 'state_invalid' });
    return finishBrowserSignIn(c, JSON.parse(row.result) as VerifiedIdentity, row);
  }),
);

// ------------------------------------------------------------ native apps (iOS now, Android later)

/** The app asks for a one-time nonce before it shows the Apple or Google sheet. */
auth.post('/native/start', async (c) => {
  const body = await jsonBody(c, z.object({ provider: z.enum(['apple', 'google']) }));
  const id = newId();
  const nonce = newToken();
  const now = Date.now();
  await c.var.db.insert(schema.oauthStates).values({
    id,
    provider: body.provider,
    nonce,
    redirectTo: '/',
    createdAt: now,
    expiresAt: now + OAUTH_TTL,
  });
  return c.json({ stateId: id, nonce });
});

const nativeBody = z.object({
  stateId: z.string().max(64),
  idToken: z.string().max(8192),
  /** Apple gives the app the name once, on the first sign-in. */
  name: z.string().max(200).optional(),
  /** Link this provider to the signed-in user (bearer) in place of signing in. */
  link: z.boolean().default(false),
});

async function nativeSignIn(c: Context<AppEnv>, provider: 'apple' | 'google') {
  const body = await jsonBody(c, nativeBody);
  if (body.link && !c.var.userId) throw new HTTPException(401, { message: 'unauthorized' });
  const rows = await c.var.db
    .delete(schema.oauthStates)
    .where(and(eq(schema.oauthStates.id, body.stateId), eq(schema.oauthStates.provider, provider)))
    .returning();
  const row = rows[0];
  if (!row || row.expiresAt <= Date.now()) throw new HTTPException(400, { message: 'state_invalid' });

  const claims =
    provider === 'apple'
      ? // The app sends Apple sha256(nonce) as hex, so that is what the token carries.
        await verifyIdToken(body.idToken, {
          provider: APPLE,
          audiences: [c.env.APPLE_BUNDLE_ID],
          nonce: await sha256Hex(row.nonce),
        })
      : // iOS (Google Sign-In SDK) signs for the iOS client. Android (Credential
        // Manager) signs for the "server client id", which is the web client.
        await verifyIdToken(body.idToken, {
          provider: GOOGLE,
          audiences: [c.env.GOOGLE_IOS_CLIENT_ID, c.env.GOOGLE_CLIENT_ID],
          nonce: row.nonce,
        });

  const userId = await resolveIdentity(
    c.var.db,
    {
      provider,
      subject: claims.sub,
      email: claims.email ?? null,
      emailVerified: isTrue(claims.email_verified),
      name: provider === 'apple' ? (cleanName(body.name) ?? null) : (claims.name ?? null),
    },
    body.link ? c.var.userId : null,
  );
  if (body.link) return c.json({ ok: true });
  return signedIn(c, userId, 'bearer');
}

auth.post('/native/apple', (c) => nativeSignIn(c, 'apple'));
auth.post('/native/google', (c) => nativeSignIn(c, 'google'));
