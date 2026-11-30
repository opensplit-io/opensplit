import { isCurrency } from '@opensplit/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../app-env';
import { ensureRates, getRate } from '../lib/fx';
import { requireUser } from '../lib/session';

/** Exchange rates for the apps (read only; the cron keeps them fresh). */
export const fx = new Hono<AppEnv>();
fx.use('*', requireUser);

/** GET /api/fx/rate?from=EUR&to=USD[&date=2026-11-30] */
fx.get('/rate', async (c) => {
  const from = (c.req.query('from') ?? '').toUpperCase();
  const to = (c.req.query('to') ?? '').toUpperCase();
  const date = c.req.query('date');
  if (!isCurrency(from) || !isCurrency(to)) throw new HTTPException(400, { message: 'unknown_currency' });
  if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HTTPException(400, { message: 'bad_date' });
  await ensureRates(c.var.db).catch(() => undefined);
  const rate = await getRate(c.var.db, from, to, date);
  if (!rate) throw new HTTPException(404, { message: 'no_rate' });
  return c.json(rate);
});
