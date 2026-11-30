import { HTTPException } from 'hono/http-exception';
import type { Env } from '../env';

/**
 * Check a Cloudflare Turnstile token. When TURNSTILE_SECRET is not set (local
 * dev, tests, a self-hosted copy without Turnstile) the check is skipped.
 */
export async function checkTurnstile(env: Env, token: string | undefined, ip: string | null): Promise<void> {
  if (!env.TURNSTILE_SECRET) return;
  if (!token) throw new HTTPException(400, { message: 'turnstile_required' });
  const form = new FormData();
  form.set('secret', env.TURNSTILE_SECRET);
  form.set('response', token);
  if (ip) form.set('remoteip', ip);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
  const result = (await response.json().catch(() => ({}))) as { success?: boolean };
  if (!result.success) throw new HTTPException(400, { message: 'turnstile_failed' });
}
