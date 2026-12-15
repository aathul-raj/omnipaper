import { after } from 'next/server';
import { runIngest, shouldRefresh } from './ingest';

/**
 * Starts a background ingest after the response is sent when the index is
 * more than an hour old. This keeps the index fresh between the scheduled
 * cron runs (every four hours) when people are reading.
 */
export async function scheduleRefresh(force = false) {
  try {
    if (force || (await shouldRefresh())) {
      after(async () => {
        try {
          await runIngest({ budgetMs: 48_000 });
        } catch (err) {
          console.error('[omnipaper] background ingest failed', err);
        }
      });
    }
  } catch {
    // Never let freshness checks break a request.
  }
}
