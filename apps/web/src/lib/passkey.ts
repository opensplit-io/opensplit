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

/** Step 1 of a new passkey: email a 6-digit code. */
export async function sendCode(email: string, turnstileToken?: string): Promise<void> {
  await api('/api/auth/email/start', { json: { email, ...(turnstileToken ? { turnstileToken } : {}) } });
}

export type CodeMode = 'new' | 'claim' | 'recovery';

/** Step 2: check the code, then create the passkey and sign in. */
export async function createPasskeyWithCode(email: string, code: string, name: string | undefined): Promise<{ user: Me; mode: CodeMode }> {
  const { mode, challengeId, options } = await api<{
    mode: CodeMode;
    challengeId: string;
    options: PublicKeyCredentialCreationOptionsJSON;
  }>('/api/auth/email/verify', { json: { email, code, ...(name ? { name } : {}) } });
  const response = await startRegistration({ optionsJSON: options });
  const result = await api<{ user: Me }>('/api/auth/passkey/register/verify', {
    json: { challengeId, response, session: 'cookie', name: deviceLabel() },
  });
  return { user: result.user, mode };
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
