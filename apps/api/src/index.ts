import { isMoneyError } from '@opensplit/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from './app-env';
import { auth } from './auth/routes';
import type { Env } from './env';
import { sessionMiddleware } from './lib/session';
import { dev } from './routes/dev';
import { comments, expenses, payments } from './routes/expenses';
import { friends } from './routes/friends';
import { groups, invites } from './routes/groups';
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
      details: [{ appIDs: [appId], components: [{ '/': '/invite/*' }, { '/': '/r/*' }] }],
    },
  });
});

app.route('/api', api);

/**
 * A plain status page until the web app exists (M2). Once the Vite build is
 * served as static assets, the assets answer "/" first and this is not reached.
 */
app.get('/', (c) =>
  c.html(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>OpenSplit API</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#1f2933}code{background:#f0f2f5;padding:.1rem .3rem;border-radius:4px}</style>
</head>
<body>
<h1>OpenSplit API is running</h1>
<p>This is the local API Worker with a local D1 database. The web app comes in milestone M2.</p>
<ul>
<li><a href="/api/health"><code>/api/health</code></a>: health check</li>
<li><a href="/.well-known/apple-app-site-association"><code>/.well-known/apple-app-site-association</code></a>: iOS passkeys and links</li>
</ul>
<p>Every other route under <code>/api</code> needs a signed-in session.</p>
</body>
</html>`),
);

app.onError((error, c) => {
  if (error instanceof HTTPException) {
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
} satisfies ExportedHandler<Env>;
