import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { Env } from './env';

export type AppEnv = { Bindings: Env };

export const app = new Hono<AppEnv>().basePath('/api');

app.get('/health', (c) => c.json({ ok: true }));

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
