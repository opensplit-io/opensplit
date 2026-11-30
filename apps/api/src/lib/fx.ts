import { crossRate, isCurrency, rateFromNumber } from '@opensplit/core';
import { and, desc, eq, lte, sql } from 'drizzle-orm';
import * as schema from '../db/schema';
import { insertRows, runBatch } from './batch';
import type { Db } from './db';

/**
 * Exchange rates from Frankfurter (frankfurter.dev: free, no key, blended
 * central bank reference rates). Everything is stored against one base (EUR)
 * as decimal strings; other pairs are crossed through it.
 */
export const FX_BASE = 'EUR';
const FEED = 'https://api.frankfurter.dev/v2/rates';

interface FeedRow {
  date: string;
  base: string;
  quote: string;
  rate: number;
}

/** Fetch the latest rates and store them. Returns how many rates were stored. */
export async function refreshRates(db: Db, fetcher: typeof fetch = fetch): Promise<number> {
  const response = await fetcher(`${FEED}?base=${FX_BASE}`, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`fx feed returned ${response.status}`);
  const rows = (await response.json()) as FeedRow[];
  if (!Array.isArray(rows)) throw new Error('fx feed returned an unexpected shape');
  const values = rows.flatMap((row) => {
    const rate = rateFromNumber(row.rate);
    if (!rate || row.base !== FX_BASE || !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !/^[A-Z]{3,4}$/.test(row.quote)) return [];
    return [{ date: row.date, base: FX_BASE, quote: row.quote, rate }];
  });
  const stmts = insertRows(db, schema.fxRates, values, (query) =>
    query.onConflictDoUpdate({
      target: [schema.fxRates.date, schema.fxRates.base, schema.fxRates.quote],
      // SQLite's `excluded` row: the value that failed to insert.
      set: { rate: sql`excluded.rate` },
    }),
  );
  await runBatch(db, stmts);
  return values.length;
}

/** The newest stored rate for 1 EUR in `quote`, on or before `date`. */
async function baseRate(db: Db, quote: string, date: string): Promise<{ rate: string; date: string } | null> {
  if (quote === FX_BASE) return { rate: '1', date };
  const row = await db
    .select({ rate: schema.fxRates.rate, date: schema.fxRates.date })
    .from(schema.fxRates)
    .where(and(eq(schema.fxRates.base, FX_BASE), eq(schema.fxRates.quote, quote), lte(schema.fxRates.date, date)))
    .orderBy(desc(schema.fxRates.date))
    .limit(1)
    .get();
  return row ?? null;
}

export interface Rate {
  from: string;
  to: string;
  /** 1 `from` = rate `to`. */
  rate: string;
  /** The day the rate is from (the older of the two legs). */
  date: string;
}

/**
 * The rate from one currency to another on a day (default: today), using the
 * newest rate on or before that day. Null when there is no rate stored yet.
 */
export async function getRate(db: Db, from: string, to: string, date = new Date().toISOString().slice(0, 10)): Promise<Rate | null> {
  if (!isCurrency(from) || !isCurrency(to)) return null;
  if (from === to) return { from, to, rate: '1', date };
  const [a, b] = await Promise.all([baseRate(db, from, date), baseRate(db, to, date)]);
  if (!a || !b) return null;
  return { from, to, rate: crossRate(a.rate, b.rate), date: a.date < b.date ? a.date : b.date };
}

/** Rates are refreshed by the daily cron; this fills an empty table on first use. */
export async function ensureRates(db: Db, fetcher: typeof fetch = fetch): Promise<void> {
  const any = await db.select({ date: schema.fxRates.date }).from(schema.fxRates).limit(1).get();
  if (!any) await refreshRates(db, fetcher);
}
