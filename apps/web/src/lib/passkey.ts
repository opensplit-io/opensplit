import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import { api, ApiError } from './api';
import type { Me } from './types';

export { browserSupportsWebAuthn };

/** The person closed the passkey prompt. Not an error worth showing. */
export function wasCancelled(error: unknown): boolean {
  return error instanceof Error && (error.name === 'NotAllowedError' || error.name === 'AbortError');
}

/** Sign in with a saved passkey (discoverable: no email needed). */
export async function signInWithPasskey(): Promise<Me> {
  const { challengeId, options } = await api<{ challengeId: string; options: PublicKeyCredentialRequestOptionsJSON }>(
    '/api/auth/passkey/login/options',
    { json: {} },
  );
  const response = await startAuthentication({ optionsJSON: options });
  const result = await api<{ user: Me }>('/api/auth/passkey/login/verify', {
    json: { challengeId, response, session: 'cookie' },
  });
  return result.user;
}

/** Step 1 of a new passkey: email a 6-digit code. Returns seconds until another code may be sent. */
export async function sendCode(email: string, turnstileToken?: string): Promise<number> {
  const result = await api<{ resendIn?: number }>('/api/auth/email/start', { json: { email, ...(turnstileToken ? { turnstileToken } : {}) } });
  return result.resendIn ?? 60;
}

/** 'signedIn': the App Review login, which signs in at the code step (no passkey). */
export type CodeMode = 'new' | 'claim' | 'recovery' | 'signedIn';

/** What a checked code gives back: the passkey to create, and for whom. */
export interface VerifiedCode {
  mode: CodeMode;
  challengeId: string;
  options: PublicKeyCredentialCreationOptionsJSON;
  /** A claimed placeholder's current name, to prefill the name step. */
  suggestedName: string | null;
}

/**
 * Step 2: check the code. It is used up here, and nobody is signed in yet.
 * The passkey can then be tried as often as needed for 15 minutes (a closed
 * passkey sheet does not use anything up).
 */
export async function verifyCode(email: string, code: string): Promise<VerifiedCode> {
  const result = await api<VerifiedCode>('/api/auth/email/verify', { json: { email, code } });
  return { ...result, suggestedName: result.suggestedName ?? null };
}

/** Step 3: create the passkey and sign in. `accountName` is for new accounts and claims. */
export async function finishPasskey(verified: VerifiedCode, accountName?: string): Promise<Me> {
  const response = await startRegistration({ optionsJSON: verified.options });
  const result = await api<{ user: Me }>('/api/auth/passkey/register/verify', {
    json: { challengeId: verified.challengeId, response, session: 'cookie', name: deviceLabel(), ...(accountName ? { accountName } : {}) },
  });
  return result.user;
}

/** A signed-in person adds one more passkey (another device or password manager). */
export async function addPasskey(): Promise<void> {
  const { challengeId, options } = await api<{ challengeId: string; options: PublicKeyCredentialCreationOptionsJSON }>(
    '/api/auth/passkey/register/options',
    { json: {} },
  );
  const response = await startRegistration({ optionsJSON: options });
  await api('/api/auth/passkey/register/verify', { json: { challengeId, response, session: 'cookie', name: deviceLabel() } });
}

/** A readable default name for a new passkey: "Chrome on macOS". */
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

export function isApiError(error: unknown, code: string): boolean {
  return error instanceof ApiError && error.code === code;
}
