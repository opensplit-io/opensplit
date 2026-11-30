const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/**
 * A random id: a time prefix (so ids sort roughly by creation) and 80 random
 * bits. Lowercase letters and digits only, so ids are safe in URLs and in the
 * money core, which compares user ids as plain strings.
 */
export function newId(): string {
  const time = Date.now().toString(36).padStart(9, '0');
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let random = '';
  for (const byte of bytes) random += ALPHABET[byte % 36];
  return time + random;
}

/** A long random secret for session and invite tokens (base64url, 256 bits). */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return base64url(bytes);
}

export function base64url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return base64url(new Uint8Array(digest));
}
