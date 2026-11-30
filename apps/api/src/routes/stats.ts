import { and, eq, gte, isNull, lte, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { AppEnv } from '../app-env';
import * as schema from '../db/schema';
import { requireGroupMember } from '../lib/access';
import { currentUserId, requireUser } from '../lib/session';

/**
 * Charts: what the viewer spent (their share, not what they paid) by
 * category and by month, and paid vs share. Payments are not spending, so
 * they are left out. Amounts stay per currency; the apps show one currency
 * at a time.
 */
export const stats = new Hono<AppEnv>();
stats.use('*', requireUser);

const DATE = /^\d{4}-\d{2}-\d{2}$/;

stats.get('/', async (c) => {
  const me = currentUserId(c);
  const db = c.var.db;
  const from = c.req.query('from');
  const to = c.req.query('to');
  const groupId = c.req.query('groupId') || null;
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) throw new HTTPException(400, { message: 'bad_date' });
  if (groupId) await requireGroupMember(db, groupId, me);

  const conditions: SQL[] = [
    eq(schema.expenseShares.userId, me),
    isNull(schema.expenses.deletedAt),
    eq(schema.expenses.isPayment, false),
  ];
  if (from) conditions.push(gte(schema.expenses.date, from));
  if (to) conditions.push(lte(schema.expenses.date, to));
  if (groupId) conditions.push(eq(schema.expenses.groupId, groupId));

  const rows = await db
    .select({
      currency: schema.expenses.currency,
      category: schema.expenses.category,
      date: schema.expenses.date,
      groupId: schema.expenses.groupId,
      paid: schema.expenseShares.paid,
      owed: schema.expenseShares.owed,
    })
    .from(schema.expenseShares)
    .innerJoin(schema.expenses, eq(schema.expenses.id, schema.expenseShares.expenseId))
    .where(and(...conditions))
    .all();

  type Totals = { currency: string; share: number; paid: number; count: number };
  const byCurrency = new Map<string, Totals>();
  const byCategory = new Map<string, Map<string, number>>();
  const byMonth = new Map<string, Map<string, number>>();
  const byGroup = new Map<string, Map<string, number>>();
  const add = (map: Map<string, Map<string, number>>, currency: string, key: string, amount: number) => {
    const inner = map.get(currency) ?? new Map<string, number>();
    inner.set(key, (inner.get(key) ?? 0) + amount);
    map.set(currency, inner);
  };
  for (const r of rows) {
    const t = byCurrency.get(r.currency) ?? { currency: r.currency, share: 0, paid: 0, count: 0 };
    t.share += r.owed;
    t.paid += r.paid;
    t.count += 1;
    byCurrency.set(r.currency, t);
    if (r.owed > 0) {
      add(byCategory, r.currency, r.category, r.owed);
      add(byMonth, r.currency, r.date.slice(0, 7), r.owed);
      add(byGroup, r.currency, r.groupId ?? '', r.owed);
    }
  }

  const list = (map: Map<string, Map<string, number>>, currency: string, sort: 'amount' | 'key') =>
    [...(map.get(currency) ?? new Map<string, number>()).entries()]
      .map(([key, amount]) => ({ key, amount }))
      .sort((a, b) => (sort === 'amount' ? b.amount - a.amount : a.key < b.key ? -1 : 1));

  return c.json({
    currencies: [...byCurrency.values()]
      .sort((a, b) => b.share - a.share)
      .map((t) => ({
        ...t,
        byCategory: list(byCategory, t.currency, 'amount'),
        byMonth: list(byMonth, t.currency, 'key'),
        byGroup: list(byGroup, t.currency, 'amount').map((g) => ({ groupId: g.key || null, amount: g.amount })),
      })),
  });
});
