import type { Env } from '../env';
import { getDb } from '../lib/db';
import { refreshRates } from '../lib/fx';
import { expireLapsed } from '../routes/billing';
import { runDigest, runMonthlySummary } from './digest';
import { runRecurring } from './recurring';

/**
 * Scheduled work. wrangler.jsonc "triggers.crons" runs this once a day
 * ("17 6 * * *": 06:17 UTC, after Frankfurter publishes the morning rates).
 * Each job is safe to run twice: it records what it already did. A job that
 * fails logs and lets the others run.
 */
export async function runScheduled(cron: string, env: Env, now = new Date()): Promise<Record<string, unknown>> {
  const db = getDb(env.DB);
  const today = now.toISOString().slice(0, 10);
  const origin = env.APP_ORIGIN;
  const jobs: [string, () => Promise<unknown>][] = [
    ['fx', () => refreshRates(db)],
    ['recurring', () => runRecurring(db, env, today)],
    ['digest', () => runDigest(db, env, origin, now.getTime())],
    ['billing', () => expireLapsed(env, now.getTime())],
  ];
  if (today.endsWith('-01')) jobs.push(['monthly_summary', () => runMonthlySummary(db, env, origin, today)]);

  const results: Record<string, unknown> = {};
  for (const [name, job] of jobs) {
    try {
      results[name] = await job();
      console.log(`[cron ${cron}] ${name}: ${JSON.stringify(results[name])}`);
    } catch (error) {
      results[name] = { error: error instanceof Error ? error.message : 'failed' };
      console.error(`[cron ${cron}] ${name} failed`, error);
    }
  }
  return results;
}
