import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from './app-env';
import { auth } from './auth/routes';
import { loadUser, publicMe } from './auth/users';
import type { Env } from './env';
import { currentUserId, requireUser, sessionMiddleware } from './lib/session';

const api = new Hono<AppEnv>();
api.use('*', sessionMiddleware);
api.get('/health', (c) => c.json({ ok: true }));
api.route('/auth', auth);
api.get('/me', requireUser, async (c) => c.json(publicMe(await loadUser(c.var.db, currentUserId(c)))));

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

app.onError((error, c) => {
  if (error instanceof HTTPException) {
    return c.json({ error: error.message || 'error' }, error.status);
  }
  console.error(error);
  return c.json({ error: 'internal' }, 500);
});

app.notFound((c) => c.json({ error: 'not_found' }, 404));

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
