import { brand } from '@opensplit/brand';
import { isMoneyError } from '@opensplit/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from './app-env';
import { auth } from './auth/routes';
import type { Env } from './env';
import { runScheduled } from './jobs';
import { androidCertFingerprints } from './lib/origin';
import { sessionMiddleware } from './lib/session';
import { dev } from './routes/dev';
import { comments, expenses, payments } from './routes/expenses';
import { friends } from './routes/friends';
import { fx } from './routes/fx';
import { groups, invites } from './routes/groups';
import { admin } from './routes/admin';
import { ai } from './routes/ai';
import { billing } from './routes/billing';
import { data } from './routes/data';
import { receipts } from './routes/receipts';
import { stats } from './routes/stats';
import { activity, balances, live, me, sync } from './routes/sync';

export { LiveRoom } from './live/room';

const api = new Hono<AppEnv>();
api.use('*', sessionMiddleware);
api.get('/health', (c) => c.json({ ok: true }));
api.route('/auth', auth);
api.route('/me', me);
api.route('/balances', balances);
api.route('/friends', friends);
api.route('/groups', groups);
api.route('/invites', invites);
api.route('/expenses', expenses);
api.route('/payments', payments);
api.route('/comments', comments);
api.route('/activity', activity);
api.route('/sync', sync);
api.route('/live', live);
api.route('/dev', dev);
api.route('/fx', fx);
api.route('/stats', stats);
api.route('/receipts', receipts);
api.route('/ai', ai);
api.route('/data', data);
api.route('/billing', billing);
api.route('/admin', admin);

export const app = new Hono<AppEnv>();

/**
 * Apple app-site association: lets the iOS app use this domain's passkeys
 * (webcredentials) and open invite and receipt links (applinks).
 */
app.get('/.well-known/apple-app-site-association', (c) => {
  const appId = `${c.env.APPLE_TEAM_ID}.${c.env.APPLE_BUNDLE_ID}`;
  return c.json({
    webcredentials: { apps: [appId] },
    applinks: {
      // Links the iOS app opens itself: group invites and shared receipts.
      details: [{ appIDs: [appId], components: [{ '/': '/invite/*' }, { '/': '/receipts/*' }] }],
    },
  });
});

/**
 * Android Digital Asset Links: lets the Android app use this domain's passkeys
 * (get_login_creds) and open invite and receipt links (handle_all_urls). The
 * certificate fingerprints come from ANDROID_CERT_SHA256.
 */
app.get('/.well-known/assetlinks.json', (c) => {
  const fingerprints = androidCertFingerprints(c.env);
  if (fingerprints.length === 0) return c.json([]);
  return c.json([
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: { namespace: 'android_app', package_name: brand.android.applicationId, sha256_cert_fingerprints: fingerprints },
    },
  ]);
});

app.route('/api', api);

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    // Rate limits say how long to wait, so the apps can count down.
    const retryAfter = (error.cause as { retryAfter?: unknown } | undefined)?.retryAfter;
    if (typeof retryAfter === 'number') c.header('Retry-After', String(retryAfter));
    // Purchases are rare and costly to lose: log every refused one (the code
    // only, no payload), so Workers Logs show why a store purchase failed.
    if (new URL(c.req.url).pathname.startsWith('/api/billing/')) {
      console.warn(JSON.stringify({ billingError: error.message || 'error', status: error.status, path: new URL(c.req.url).pathname }));
    }
    return c.json({ error: error.message || 'error' }, error.status);
  }
  // Money math refused the input (a split that does not add up, a bad amount):
  // the client gets the stable error code from packages/core.
  if (isMoneyError(error)) {
    return c.json({ error: error.code }, 400);
  }
  console.error(error);
  return c.json({ error: 'internal' }, 500);
});

app.notFound((c) => c.json({ error: 'not_found' }, 404));

export default {
  fetch: app.fetch,
  /** Cron triggers (wrangler.jsonc "triggers"): daily jobs. See src/jobs/index.ts. */
  scheduled: (controller, env, ctx) => {
    ctx.waitUntil(runScheduled(controller.cron, env));
  },
} satisfies ExportedHandler<Env>;
