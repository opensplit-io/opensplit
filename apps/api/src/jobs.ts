import type { Env } from './env';
import { getDb } from './lib/db';
import { refreshRates } from './lib/fx';

/**
 * Scheduled work. wrangler.jsonc "triggers.crons" decides when each runs:
 *   "17 6 * * *"  daily: exchange rates (Frankfurter publishes in the morning, CET)
 * A job that fails logs and lets the others run.
 */
export async function runScheduled(cron: string, env: Env): Promise<void> {
  const db = getDb(env.DB);
  const jobs: [string, () => Promise<unknown>][] = [['fx', () => refreshRates(db)]];
  for (const [name, job] of jobs) {
    try {
      const result = await job();
      console.log(`[cron ${cron}] ${name}: ${JSON.stringify(result)}`);
    } catch (error) {
      console.error(`[cron ${cron}] ${name} failed`, error);
    }
  }
}
