import { Buffer } from 'node:buffer';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import { and, eq, isNull } from 'drizzle-orm';
import { HTTPException } from 'hono/http-exception';
import * as schema from '../db/schema';
import type { RelyingParty } from '../lib/origin';
import type { Db } from '../lib/db';
import { newId } from '../lib/ids';

const CHALLENGE_TTL = 5 * 60 * 1000;
/**
 * A confirmed email code turns into a passkey registration that can be tried
 * again for 15 minutes: people often close the passkey sheet the first time,
 * or pick the wrong password manager. Only a successful registration uses it up.
 */
export const EMAIL_REGISTRATION_TTL = 15 * 60 * 1000;

type ChallengeRow = typeof schema.authChallenges.$inferSelect;
type PasskeyRow = typeof schema.passkeys.$inferSelect;

function transportsOf(row: Pick<PasskeyRow, 'transports'>): string[] | undefined {
  if (!row.transports) return undefined;
  try {
    const value = JSON.parse(row.transports) as unknown;
    return Array.isArray(value) ? (value as string[]) : undefined;
  } catch {
    return undefined;
  }
}

export interface RegistrationTarget {
  source: 'email' | 'session';
  /** An existing user (recovery, placeholder claim, or signed in). */
  userId: string | null;
  /** A brand-new account's id (also its WebAuthn user handle). */
  pendingUserId: string | null;
  pendingName: string | null;
  email: string | null;
  /** Shown by the passkey manager. */
  userName: string;
  displayName: string;
}

/** Start a passkey registration: store the challenge and return browser options. */
export async function startRegistration(
  db: Db,
  rp: RelyingParty,
  target: RegistrationTarget,
): Promise<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON }> {
  const handle = target.userId ?? target.pendingUserId;
  if (!handle) throw new Error('registration needs a user id');
  const existing = target.userId
    ? await db.select().from(schema.passkeys).where(eq(schema.passkeys.userId, target.userId)).all()
    : [];

  const options = await generateRegistrationOptions({
    rpName: rp.name,
    rpID: rp.id,
    userName: target.userName,
    userDisplayName: target.displayName,
    userID: Uint8Array.from(new TextEncoder().encode(handle)),
    attestationType: 'none',
    excludeCredentials: existing.map((p) => ({ id: p.id, transports: transportsOf(p) })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });

  const challengeId = newId();
  const now = Date.now();
  await db.insert(schema.authChallenges).values({
    id: challengeId,
    challenge: options.challenge,
    purpose: 'register',
    source: target.source,
    userId: target.userId,
    pendingUserId: target.pendingUserId,
    pendingName: target.pendingName,
    email: target.email,
    createdAt: now,
    expiresAt: now + (target.source === 'email' ? EMAIL_REGISTRATION_TTL : CHALLENGE_TTL),
  });
  return { challengeId, options };
}

/** Load and delete a challenge (single use). Expired or unknown is a 400. */
export async function takeChallenge(db: Db, id: string, purpose: 'register' | 'authenticate'): Promise<ChallengeRow> {
  const rows = await db
    .delete(schema.authChallenges)
    .where(and(eq(schema.authChallenges.id, id), eq(schema.authChallenges.purpose, purpose)))
    .returning();
  const row = rows[0];
  if (!row || row.expiresAt <= Date.now()) throw new HTTPException(400, { message: 'challenge_invalid' });
  return row;
}

/** Load a registration challenge without using it up (it is used up only when the passkey is saved). */
export async function peekChallenge(db: Db, id: string): Promise<ChallengeRow> {
  const row = await db
    .select()
    .from(schema.authChallenges)
    .where(and(eq(schema.authChallenges.id, id), eq(schema.authChallenges.purpose, 'register')))
    .get();
  if (!row || row.expiresAt <= Date.now()) throw new HTTPException(400, { message: 'challenge_invalid' });
  return row;
}

/**
 * Use up a challenge after its passkey was verified. Returns false when another
 * request used it first (two tabs, or a replayed answer): that request loses.
 */
export async function consumeChallenge(db: Db, id: string): Promise<boolean> {
  const rows = await db.delete(schema.authChallenges).where(eq(schema.authChallenges.id, id)).returning({ id: schema.authChallenges.id });
  return rows.length > 0;
}

export interface NewPasskey {
  id: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[] | undefined;
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
}

/** Verify a registration response against its challenge. */
export async function verifyRegistration(rp: RelyingParty, challenge: ChallengeRow, response: unknown): Promise<NewPasskey> {
  let verification;
  try {
    verification = await verifyRegistrationResponse({
      response: response as RegistrationResponseJSON,
      expectedChallenge: challenge.challenge,
      expectedOrigin: [rp.origin, ...rp.appOrigins],
      expectedRPID: rp.id,
      requireUserVerification: true,
    });
  } catch {
    throw new HTTPException(400, { message: 'passkey_invalid' });
  }
  if (!verification.verified) throw new HTTPException(400, { message: 'passkey_invalid' });
  const info = verification.registrationInfo;
  return {
    id: info.credential.id,
    publicKey: info.credential.publicKey,
    counter: info.credential.counter,
    transports: info.credential.transports,
    deviceType: info.credentialDeviceType,
    backedUp: info.credentialBackedUp,
  };
}

export function passkeyInsert(userId: string, passkey: NewPasskey, name: string | null) {
  return {
    id: passkey.id,
    userId,
    publicKey: Buffer.from(passkey.publicKey),
    counter: passkey.counter,
    transports: passkey.transports ? JSON.stringify(passkey.transports) : null,
    deviceType: passkey.deviceType,
    backedUp: passkey.backedUp,
    name,
    createdAt: Date.now(),
  };
}

/** Start a passkey sign-in. Discoverable credentials: no allow list, so no account lookup. */
export async function startAuthentication(
  db: Db,
  rp: RelyingParty,
): Promise<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }> {
  const options = await generateAuthenticationOptions({ rpID: rp.id, userVerification: 'required' });
  const challengeId = newId();
  const now = Date.now();
  await db.insert(schema.authChallenges).values({
    id: challengeId,
    challenge: options.challenge,
    purpose: 'authenticate',
    createdAt: now,
    expiresAt: now + CHALLENGE_TTL,
  });
  return { challengeId, options };
}

/** Verify a sign-in response. Returns the user id; updates the counter. */
export async function verifyAuthentication(db: Db, rp: RelyingParty, challenge: ChallengeRow, response: unknown): Promise<string> {
  const json = response as AuthenticationResponseJSON;
  if (!json || typeof json.id !== 'string') throw new HTTPException(400, { message: 'passkey_invalid' });

  const row = await db
    .select({ passkey: schema.passkeys })
    .from(schema.passkeys)
    .innerJoin(schema.users, eq(schema.users.id, schema.passkeys.userId))
    .where(and(eq(schema.passkeys.id, json.id), isNull(schema.users.deletedAt)))
    .get();
  if (!row) throw new HTTPException(401, { message: 'passkey_unknown' });
  const passkey = row.passkey;

  // The user handle, when the authenticator sends one, must belong to the passkey's user.
  const handle = json.response?.userHandle;
  if (handle) {
    let decoded: string;
    try {
      decoded = Buffer.from(handle, 'base64url').toString('utf8');
    } catch {
      throw new HTTPException(401, { message: 'passkey_invalid' });
    }
    if (decoded !== passkey.userId) throw new HTTPException(401, { message: 'passkey_invalid' });
  }

  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: json,
      expectedChallenge: challenge.challenge,
      expectedOrigin: [rp.origin, ...rp.appOrigins],
      expectedRPID: rp.id,
      credential: {
        id: passkey.id,
        publicKey: new Uint8Array(passkey.publicKey),
        counter: passkey.counter,
        transports: transportsOf(passkey),
      },
      requireUserVerification: true,
    });
  } catch {
    throw new HTTPException(401, { message: 'passkey_invalid' });
  }
  if (!verification.verified) throw new HTTPException(401, { message: 'passkey_invalid' });

  await db
    .update(schema.passkeys)
    .set({
      counter: verification.authenticationInfo.newCounter,
      backedUp: verification.authenticationInfo.credentialBackedUp,
      lastUsedAt: Date.now(),
    })
    .where(eq(schema.passkeys.id, passkey.id))
    .run();
  return passkey.userId;
}
