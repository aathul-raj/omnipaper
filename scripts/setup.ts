/**
 * Runs before `next build` (and via `npm run setup`):
 *   1. creates or upgrades the database schema;
 *   2. if the index is empty or stale, fetches papers so the first visitor
 *      lands on a populated feed.
 * It never fails the build: without a database, or if a source is down, it
 * logs and exits cleanly; the app migrates and ingests lazily at runtime.
 */
import './env';
import { hasDatabase, queryOne, rawQuery, toNum } from '../lib/db';
import { migrate } from '../lib/migrate';
import { runIngest } from '../lib/ingest';

async function main() {
  if (!hasDatabase()) {
    console.log('[omnipaper] No DATABASE_URL / POSTGRES_URL found; skipping database setup.');
    console.log('[omnipaper] Connect a Neon (Vercel Postgres) store and redeploy, or the app will set itself up on first request.');
    return;
  }
  console.log('[omnipaper] Migrating schema…');
  await migrate((text, params) => rawQuery(text, params));
  const row = await queryOne<{ n: number; last: number | null }>(
    `SELECT (SELECT count(*)::int FROM papers) AS n,
            (SELECT (value->>'lastRunAt')::float8 FROM app_state WHERE key = 'ingest') AS last`,
  );
  const n = toNum(row?.n);
  const last = toNum(row?.last);
  const stale = !last || Date.now() - last > 3 * 3600_000;
  if (process.env.OMNIPAPER_SKIP_SEED === '1' || (!stale && n >= 500)) {
    console.log(`[omnipaper] Index holds ${n} papers and is fresh; skipping ingest.`);
    return;
  }
  const budgetMs = n < 500 ? Number(process.env.OMNIPAPER_SEED_MS || 240_000) : 90_000;
  console.log(`[omnipaper] Index holds ${n} papers; ingesting for up to ${Math.round(budgetMs / 1000)}s…`);
  const report = await runIngest({ budgetMs, force: n < 500, log: (s) => console.log(`[omnipaper] ${s}`) });
  const after = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM papers`);
  console.log(`[omnipaper] Done. ${toNum(after?.n)} papers indexed.${report.skipped ? ` (${report.skipped})` : ''}`);
}

main()
  .catch((err) => {
    console.warn('[omnipaper] Setup did not complete:', err instanceof Error ? err.message : err);
    console.warn('[omnipaper] Continuing with the build; the app will retry at runtime.');
  })
  .finally(() => setTimeout(() => process.exit(0), 50));
