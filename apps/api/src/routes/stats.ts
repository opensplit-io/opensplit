import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../app-env';
import { requireGroupMember } from '../lib/access';
import { currentUserId, requireUser } from '../lib/session';
import { spendingStats } from '../lib/stats';

/**
 * Charts: what the viewer spent (their share, not what they paid) by
 * category and by month, and paid vs share. Amounts stay per currency; the
 * apps show one currency at a time.
 */
export const stats = new Hono<AppEnv>();
stats.use('*', requireUser);

const DATE = /^\d{4}-\d{2}-\d{2}$/;

stats.get('/', async (c) => {
  const me = currentUserId(c);
  const from = c.req.query('from');
  const to = c.req.query('to');
  const groupId = c.req.query('groupId') || null;
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) throw new HTTPException(400, { message: 'bad_date' });
  if (groupId) await requireGroupMember(c.var.db, groupId, me);
  return c.json({ currencies: await spendingStats(c.var.db, me, { from, to, groupId }) });
});
