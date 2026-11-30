import { and, eq, gte, isNull, lte, type SQL } from 'drizzle-orm';
import * as schema from '../db/schema';
import type { Db } from './db';

export interface Bucket {
  key: string;
  amount: number;
}

export interface CurrencyStats {
  currency: string;
  /** The viewer's share of the expenses (what they really spent). */
  share: number;
  /** What the viewer paid. */
  paid: number;
  count: number;
  byCategory: Bucket[];
  byMonth: Bucket[];
  byGroup: { groupId: string | null; amount: number }[];
}

export interface StatsOptions {
  from?: string | undefined;
  to?: string | undefined;
  groupId?: string | null | undefined;
}

/**
 * Spending for one user, per currency: their share by category, month and
 * group. Payments are not spending, so they are left out. Used by the charts
 * route and the monthly summary email.
 */
export async function spendingStats(db: Db, userId: string, options: StatsOptions = {}): Promise<CurrencyStats[]> {
  const conditions: SQL[] = [eq(schema.expenseShares.userId, userId), isNull(schema.expenses.deletedAt), eq(schema.expenses.isPayment, false)];
  if (options.from) conditions.push(gte(schema.expenses.date, options.from));
  if (options.to) conditions.push(lte(schema.expenses.date, options.to));
  if (options.groupId) conditions.push(eq(schema.expenses.groupId, options.groupId));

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

  const totals = new Map<string, { currency: string; share: number; paid: number; count: number }>();
  const byCategory = new Map<string, Map<string, number>>();
  const byMonth = new Map<string, Map<string, number>>();
  const byGroup = new Map<string, Map<string, number>>();
  const add = (map: Map<string, Map<string, number>>, currency: string, key: string, amount: number) => {
    const inner = map.get(currency) ?? new Map<string, number>();
    inner.set(key, (inner.get(key) ?? 0) + amount);
    map.set(currency, inner);
  };
  for (const r of rows) {
    const t = totals.get(r.currency) ?? { currency: r.currency, share: 0, paid: 0, count: 0 };
    t.share += r.owed;
    t.paid += r.paid;
    t.count += 1;
    totals.set(r.currency, t);
    if (r.owed > 0) {
      add(byCategory, r.currency, r.category, r.owed);
      add(byMonth, r.currency, r.date.slice(0, 7), r.owed);
      add(byGroup, r.currency, r.groupId ?? '', r.owed);
    }
  }

  const list = (map: Map<string, Map<string, number>>, currency: string, sort: 'amount' | 'key'): Bucket[] =>
    [...(map.get(currency) ?? new Map<string, number>()).entries()]
      .map(([key, amount]) => ({ key, amount }))
      .sort((a, b) => (sort === 'amount' ? b.amount - a.amount : a.key < b.key ? -1 : 1));

  return [...totals.values()]
    .sort((a, b) => b.share - a.share)
    .map((t) => ({
      ...t,
      byCategory: list(byCategory, t.currency, 'amount'),
      byMonth: list(byMonth, t.currency, 'key'),
      byGroup: list(byGroup, t.currency, 'amount').map((g) => ({ groupId: g.key || null, amount: g.amount })),
    }));
}
