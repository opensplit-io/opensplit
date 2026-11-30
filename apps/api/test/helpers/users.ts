import { env } from 'cloudflare:workers';
import { newId, newToken, sha256 } from '../../src/lib/ids';
import { uniqueEmail } from './http';

const db = (env as unknown as { DB: D1Database }).DB;

export interface TestUser {
  id: string;
  name: string;
  email: string;
  token: string;
}

/**
 * A signed-in user without the passkey ceremony: a user row and a bearer
 * session written straight to D1. The sign-in flows have their own tests
 * (auth.test.ts); the API tests only need someone to act as.
 */
export async function makeUser(name: string): Promise<TestUser> {
  const id = newId();
  const token = newToken();
  const email = uniqueEmail(name.toLowerCase().replace(/[^a-z]/g, '') || 'user');
  const now = Date.now();
  await db
    .prepare('INSERT INTO users (id, email, email_verified, name, created_at, updated_at) VALUES (?, ?, 1, ?, ?, ?)')
    .bind(id, email, name, now, now)
    .run();
  await db
    .prepare("INSERT INTO sessions (id, user_id, kind, created_at, last_seen_at, expires_at) VALUES (?, ?, 'bearer', ?, ?, ?)")
    .bind(await sha256(token), id, now, now, now + 24 * 60 * 60 * 1000)
    .run();
  return { id, name, email, token };
}
