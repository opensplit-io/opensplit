import type { Context } from 'hono';
import type { AppEnv } from '../app-env';
import type { Env } from '../env';

/**
 * The origin the app is served from, and the WebAuthn relying party id.
 *
 * In production both are fixed (APP_ORIGIN, RP_ID). In local dev,
 * DEV_TRUST_REQUEST_ORIGIN="true" makes them follow the request, so the app
 * also works when it is opened through a tunnel or a tailnet name rather than
 * http://localhost:5173. Never set that flag on a deployed Worker: it would let
 * any Host header choose the origin.
 */
function trustRequest(env: Env): boolean {
  // Double guard: a deployed Worker sends real email, so it can never trust the request.
  return env.DEV_TRUST_REQUEST_ORIGIN === 'true' && env.EMAIL_TRANSPORT === 'console';
}

export function appOrigin(c: Context<AppEnv>): string {
  if (!trustRequest(c.env)) return c.env.APP_ORIGIN;
  const url = new URL(c.req.url);
  const host = c.req.header('X-Forwarded-Host')?.split(',')[0]?.trim() || c.req.header('Host') || url.host;
  // A tunnel can end TLS before the dev server, so the scheme is not always
  // known here. The browser's Origin header gives it, but only when its host
  // is the host this request was sent to. Otherwise a cross-site page could
  // name itself as the origin and pass the CSRF check.
  const sent = c.req.header('Origin');
  if (sent) {
    try {
      const parsed = new URL(sent);
      if (parsed.host === host) return parsed.origin;
    } catch {
      // Not a URL: fall through.
    }
  }
  const proto = c.req.header('X-Forwarded-Proto')?.split(',')[0]?.trim() || url.protocol.replace(':', '');
  return `${proto}://${host}`;
}

export function rpId(c: Context<AppEnv>): string {
  if (!trustRequest(c.env)) return c.env.RP_ID;
  return new URL(appOrigin(c)).hostname;
}

/** WebAuthn relying party for this request. */
export interface RelyingParty {
  id: string;
  origin: string;
  /** More origins a passkey answer may come from: the Android app. */
  appOrigins: string[];
  name: string;
}

export function relyingParty(c: Context<AppEnv>): RelyingParty {
  return { id: rpId(c), origin: appOrigin(c), appOrigins: androidCertFingerprints(c.env).map(androidOrigin), name: c.env.RP_NAME };
}

/** ANDROID_CERT_SHA256 as a list of "AB:CD:…" fingerprints; malformed entries are left out. */
export function androidCertFingerprints(env: Env): string[] {
  return (env.ANDROID_CERT_SHA256 ?? '')
    .split(',')
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(s));
}

/**
 * The origin an Android app puts in a passkey's clientDataJSON:
 * "android:apk-key-hash:" + base64url(SHA-256 of its signing certificate).
 */
export function androidOrigin(fingerprint: string): string {
  const bytes = fingerprint.split(':').map((h) => parseInt(h, 16));
  const base64 = btoa(String.fromCharCode(...bytes));
  return `android:apk-key-hash:${base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

export function isHttpsOrigin(c: Context<AppEnv>): boolean {
  return appOrigin(c).startsWith('https://');
}

/** Dev-only helpers (demo sign-in, sample data) are on only with the console email transport. */
export function devToolsEnabled(env: Env): boolean {
  return env.DEV_TOOLS === 'true' && env.EMAIL_TRANSPORT === 'console';
}
