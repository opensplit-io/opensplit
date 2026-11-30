import { Buffer } from 'node:buffer';
import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';
import { devToolsEnabled } from '../lib/origin';

/**
 * People's own AI keys are stored encrypted (AES-GCM, a fresh IV per key).
 * The encryption key comes from the AI_KEY_SECRET secret. Local dev without
 * that secret uses a fixed dev-only key; a deployed server without it
 * refuses to store keys at all.
 */
async function aesKey(env: Env): Promise<CryptoKey> {
  const secret = env.AI_KEY_SECRET ?? (devToolsEnabled(env) ? 'opensplit-local-dev-only-key' : null);
  if (!secret) throw new HTTPException(503, { message: 'keys_unavailable' });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(env: Env, plain: string): Promise<{ ciphertext: Buffer; iv: Buffer }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), new TextEncoder().encode(plain));
  return { ciphertext: Buffer.from(sealed), iv: Buffer.from(iv) };
}

export async function decryptSecret(env: Env, ciphertext: Uint8Array, iv: Uint8Array): Promise<string> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(iv) }, await aesKey(env), new Uint8Array(ciphertext));
  return new TextDecoder().decode(plain);
}

/** "sk-ant-...wxyz": enough to recognise a key, never enough to use it. */
export function keyHint(key: string): string {
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}
