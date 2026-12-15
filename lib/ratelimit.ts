import { queryOne, toNum } from './db';

/**
 * Fixed-window request limits, counted in Postgres so they hold across
 * serverless instances. Returns false once `key` has made more than `limit`
 * requests in the current window of `windowSec` seconds.
 */
export async function allow(key: string, limit: number, windowSec: number): Promise<boolean> {
  const win = Math.floor(Date.now() / 1000 / windowSec);
  const row = await queryOne<{ n: number }>(
    `INSERT INTO rate_hits (key, win, n) VALUES ($1, $2, 1)
     ON CONFLICT (key, win) DO UPDATE SET n = rate_hits.n + 1
     RETURNING n`,
    [key.slice(0, 200), win],
  );
  return toNum(row?.n) <= limit;
}

/** Per-reader limits for the JSON API, per minute unless noted. */
export const LIMITS = {
  read: { limit: 240, windowSec: 60 },
  write: { limit: 120, windowSec: 60 },
  events: { limit: 60, windowSec: 60 },
  feed: { limit: 40, windowSec: 60 },
  ingest: { limit: 4, windowSec: 600 },
} as const;
export type Bucket = keyof typeof LIMITS;
