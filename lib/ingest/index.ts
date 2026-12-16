import { redactSecrets } from '../url';
import { asJson, query, queryOne, toNum } from '../db';
import { fetchArxivByIds, runArxiv } from './sources/arxiv';
import { runEuropePmc } from './sources/europepmc';
import { runHumanities, runOpenAlex } from './sources/openalex';
import { runOsf } from './sources/osf';
import { makeRxivJob } from './sources/rxiv';
import { fetchHackerNews, fetchHuggingFace } from './sources/signals';
import type { JobContext, JobResult, RawPaper } from './types';
import { HUM_SHARE, maxPapers, timeLeft } from './types';
import { applySignals, upsertPapers } from './upsert';
import { runSemantic } from '../reco/semantic';

/**
 * Ingestion scheduler. Runs are short and resumable: each job keeps a cursor
 * in app_state and the scheduler gives time to whichever jobs are most
 * overdue. Runs are triggered by Vercel Cron, by traffic (after a response is
 * sent), and once at build time.
 */

type Job = {
  id: string;
  label: string;
  every: number; // ms between runs
  share: number; // max fraction of the run's budget
  run: (ctx: JobContext, sink: (p: RawPaper[]) => Promise<number>) => Promise<JobResult>;
};

const MIN = 60_000;
const HOUR = 60 * MIN;

async function runSignals(ctx: JobContext, sink: (p: RawPaper[]) => Promise<number>): Promise<JobResult> {
  const t = Math.min(15000, Math.max(3000, timeLeft(ctx) / 3));
  const [hf, hn] = await Promise.all([
    fetchHuggingFace(t).catch(() => ({ signals: [], papers: [] as RawPaper[] })),
    fetchHackerNews(t).catch(() => []),
  ]);
  const signals = [...hf.signals, ...hn];
  // Papers trending elsewhere that we don't hold yet: fetch them from arXiv
  // (for proper categories), falling back to Hugging Face's copy.
  const wanted = [...new Set(signals.filter((s) => s.arxiv).map((s) => s.arxiv!))];
  let added = 0;
  if (wanted.length) {
    const have = await query<{ arxiv_id: string }>(`SELECT arxiv_id FROM papers WHERE arxiv_id = ANY($1::text[])`, [wanted]);
    const haveSet = new Set(have.map((r) => r.arxiv_id));
    const missing = wanted.filter((id) => !haveSet.has(id)).slice(0, 100);
    if (missing.length && timeLeft(ctx) > 10000) {
      try {
        added += await sink(await fetchArxivByIds(missing, Math.min(25000, timeLeft(ctx) - 4000)));
      } catch {
        added += await sink(hf.papers.filter((p) => missing.includes(p.arxivId!)));
      }
    }
  }
  const touched = await applySignals(signals);
  return { state: {}, added, note: `${hf.signals.length} HF, ${hn.length} HN signals; ${touched} papers updated` };
}

async function runTrending(): Promise<JobResult> {
  await recomputeTrending();
  return { state: {}, added: 0 };
}

async function runMaintenance(): Promise<JobResult> {
  const note = await prune();
  return { state: {}, added: 0, note };
}

export const JOBS: Job[] = [
  { id: 'arxiv', label: 'arXiv', every: 90 * MIN, share: 0.6, run: runArxiv },
  { id: 'signals', label: 'Hugging Face & Hacker News', every: 60 * MIN, share: 0.35, run: runSignals },
  { id: 'biorxiv', label: 'bioRxiv', every: 4 * HOUR, share: 0.4, run: makeRxivJob('biorxiv') },
  { id: 'medrxiv', label: 'medRxiv', every: 6 * HOUR, share: 0.3, run: makeRxivJob('medrxiv') },
  { id: 'osf', label: 'OSF Preprints', every: 8 * HOUR, share: 0.25, run: runOsf },
  { id: 'europepmc', label: 'Europe PMC', every: 8 * HOUR, share: 0.25, run: runEuropePmc },
  { id: 'openalex', label: 'OpenAlex', every: 12 * HOUR, share: 0.25, run: runOpenAlex },
  { id: 'humanities', label: 'OpenAlex humanities', every: 2 * HOUR, share: 0.4, run: runHumanities },
  { id: 'trending', label: 'Trending scores', every: 20 * MIN, share: 0.2, run: runTrending },
  { id: 'maintenance', label: 'Maintenance', every: 20 * HOUR, share: 0.2, run: runMaintenance },
  { id: 'semantic', label: 'Semantic index', every: 30 * MIN, share: 0.5, run: runSemantic },
];

export type SourceState = {
  lastRun?: number;
  lastOk?: number;
  lastError?: string;
  lastAdded?: number;
  totalAdded?: number;
  note?: string;
  cursor?: Record<string, unknown>;
};
export type IngestState = { lastRunAt?: number; jobs: Record<string, SourceState> };

export async function loadIngestState(): Promise<IngestState> {
  const row = await queryOne<{ value: unknown }>(`SELECT value FROM app_state WHERE key = 'ingest'`);
  const v = asJson<Partial<IngestState>>(row?.value, {});
  return { lastRunAt: v.lastRunAt, jobs: v.jobs ?? {} };
}

async function saveIngestState(s: IngestState) {
  await query(
    `INSERT INTO app_state (key, value) VALUES ('ingest', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(s)],
  );
}

async function acquireLock(ms: number): Promise<boolean> {
  const row = await queryOne(
    `INSERT INTO app_state (key, value, locked_until) VALUES ('ingest_lock', '{}'::jsonb, now() + ($1 || ' milliseconds')::interval)
     ON CONFLICT (key) DO UPDATE SET locked_until = EXCLUDED.locked_until, updated_at = now()
       WHERE app_state.locked_until IS NULL OR app_state.locked_until < now()
     RETURNING key`,
    [String(Math.round(ms))],
  );
  return Boolean(row);
}

async function releaseLock() {
  await query(`UPDATE app_state SET locked_until = NULL WHERE key = 'ingest_lock'`);
}

export type IngestReport = {
  ran: { id: string; added: number; ms: number; error?: string; note?: string }[];
  skipped?: string;
};

export async function runIngest(opts: { budgetMs: number; force?: boolean; only?: string[]; log?: (s: string) => void } = { budgetMs: 50_000 }): Promise<IngestReport> {
  const start = Date.now();
  const deadline = start + opts.budgetMs;
  const log = opts.log ?? (() => {});
  if (!(await acquireLock(opts.budgetMs + 30_000))) return { ran: [], skipped: 'another run is in progress' };
  const report: IngestReport = { ran: [] };
  try {
    const state = await loadIngestState();
    const countRow = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM papers`);
    const seed = toNum(countRow?.n) < 500;
    const now = Date.now();
    const due = JOBS.filter((j) => !opts.only || opts.only.includes(j.id))
      .map((j) => {
        const s = state.jobs[j.id] ?? {};
        const overdue = s.lastRun ? (now - s.lastRun) / j.every : 10;
        return { j, overdue };
      })
      .filter((x) => opts.force || x.overdue >= 1)
      .sort((a, b) => b.overdue - a.overdue);
    // The semantic index and trending run last so they see everything this run added.
    // (A semantic retrain that was deferred for lack of time goes first instead.)
    const semDeferred = /deferred/.test(String(state.jobs.semantic?.note ?? ''));
    const lastRank = (id: string) => (id === 'trending' ? 2 : id === 'semantic' ? (semDeferred ? -1 : 1) : 0);
    due.sort((a, b) => lastRank(a.j.id) - lastRank(b.j.id));

    let addedTotal = 0;
    for (const { j } of due) {
      const remaining = deadline - Date.now();
      if (remaining < 6000) break;
      const jobDeadline = Date.now() + Math.max(6000, Math.min(remaining - 2000, opts.budgetMs * j.share));
      const s = state.jobs[j.id] ?? {};
      const t0 = Date.now();
      log(`→ ${j.label}`);
      try {
        const res = await j.run({ deadline: jobDeadline, state: s.cursor ?? {}, seed }, upsertPapers);
        addedTotal += res.added;
        state.jobs[j.id] = {
          ...s,
          cursor: res.state,
          lastRun: Date.now(),
          lastOk: Date.now(),
          lastAdded: res.added,
          totalAdded: (s.totalAdded ?? 0) + res.added,
          lastError: undefined,
          note: res.note,
        };
        report.ran.push({ id: j.id, added: res.added, ms: Date.now() - t0, note: res.note });
        log(`  ${j.label}: +${res.added} in ${Date.now() - t0}ms${res.note ? ` (${res.note})` : ''}`);
      } catch (err) {
        const msg = redactSecrets((err as Error).message ?? '').slice(0, 300) || 'failed';
        state.jobs[j.id] = { ...s, lastRun: Date.now(), lastError: msg };
        report.ran.push({ id: j.id, added: 0, ms: Date.now() - t0, error: msg });
        log(`  ${j.label}: error ${msg}`);
      }
      state.lastRunAt = Date.now();
      await saveIngestState(state);
    }
    // Fresh papers deserve fresh trending scores even if the job isn't due.
    if (addedTotal > 0 && !due.some((d) => d.j.id === 'trending')) {
      await recomputeTrending().catch(() => {});
    }
  } finally {
    await releaseLock().catch(() => {});
  }
  return report;
}

/**
 * Attention = external signals + Omnipaper engagement. Trend score = how much
 * attention a paper gained over the last 48 hours, discounted by age, so new
 * papers that are taking off rise above old papers that are merely popular.
 */
export async function recomputeTrending() {
  await query(`
    WITH a AS (
      SELECT id, published_at,
             (hf_upvotes * 1.0 + hn_points * 0.5 + hn_comments * 0.4 + least(citations, 60) * 0.8
              + saves * 4.0 + opens * 1.5 + views * 0.05 - dismissals * 0.5)::real AS att
        FROM papers
       WHERE published_at > now() - interval '75 days' OR attention > 0
    ),
    prev AS (
      SELECT DISTINCT ON (paper_id) paper_id, attention
        FROM paper_snapshots
       WHERE taken_at <= now() - interval '48 hours'
       ORDER BY paper_id, taken_at DESC
    )
    UPDATE papers p SET
      attention = greatest(a.att, 0),
      trend_score = CASE
        WHEN a.att <= 0 OR p.published_at < now() - interval '75 days' THEN 0
        ELSE (ln(1 + greatest(0, a.att - coalesce(prev.attention,
                CASE WHEN p.published_at > now() - interval '7 days' THEN 0 ELSE a.att * 0.6 END))) * 10
              / power(extract(epoch FROM (now() - p.published_at)) / 86400.0 + 1.5, 0.6))::real
      END
    FROM a LEFT JOIN prev ON prev.paper_id = a.id
    WHERE p.id = a.id`);
  await query(`
    INSERT INTO paper_snapshots (paper_id, taken_at, attention)
    SELECT id, date_trunc('hour', now()), attention FROM papers
     WHERE attention > 0 AND published_at > now() - interval '60 days'
    ON CONFLICT (paper_id, taken_at) DO UPDATE SET attention = EXCLUDED.attention`);
}

export async function prune(): Promise<string> {
  const max = maxPapers();
  const c = await queryOne<{ h: number; s: number }>(
    `SELECT count(*) FILTER (WHERE age_scale > 1)::int AS h, count(*) FILTER (WHERE age_scale = 1)::int AS s FROM papers`,
  );
  const h = toNum(c?.h);
  const s = toNum(c?.s);
  let removed = 0;
  if (h + s > max) {
    // Each side keeps its share of the cap, and may use whatever the other leaves free.
    const allowH = Math.max(Math.floor(max * HUM_SHARE), max - s);
    const allowS = max - Math.min(h, allowH);
    for (const [side, over] of [['p.age_scale > 1', h - allowH], ['p.age_scale = 1', s - allowS]] as const) {
      if (over <= 0) continue;
      const rows = await query(
        `DELETE FROM papers WHERE id IN (
           SELECT p.id FROM papers p
            WHERE ${side} AND NOT EXISTS (SELECT 1 FROM saves s WHERE s.paper_id = p.id)
            ORDER BY p.published_at + make_interval(days => least(p.attention, 90)::int) ASC
            LIMIT $1::int
         ) RETURNING id`,
        [over],
      );
      removed += rows.length;
    }
  }
  await query(`DELETE FROM events WHERE at < now() - interval '45 days'`);
  await query(`DELETE FROM paper_snapshots WHERE taken_at < now() - interval '45 days'`);
  await query(`DELETE FROM auth_failures WHERE at < now() - interval '1 day'`);
  await query(`DELETE FROM rate_hits WHERE at < now() - interval '1 day'`);
  await query(`DELETE FROM sessions WHERE expires_at < now()`);
  const terms = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM term_stats`);
  if (toNum(terms?.n) > 400_000) await query(`DELETE FROM term_stats WHERE df <= 1`);
  return `removed ${removed} papers over the cap of ${max}`;
}

// ---- Opportunistic refresh ---------------------------------------------------

const g = globalThis as unknown as { __opLastCheck?: number; __opLastRunAt?: number };

/** True when the index is stale enough that a background run should start. */
export async function shouldRefresh(): Promise<boolean> {
  const now = Date.now();
  if (g.__opLastCheck && now - g.__opLastCheck < 2 * MIN) return false;
  g.__opLastCheck = now;
  const row = await queryOne<{ last: number | null; locked: boolean }>(
    `SELECT (SELECT (value->>'lastRunAt')::float8 FROM app_state WHERE key = 'ingest') AS last,
            coalesce((SELECT locked_until > now() FROM app_state WHERE key = 'ingest_lock'), false) AS locked`,
  );
  if (row?.locked) return false;
  const last = toNum(row?.last, 0);
  return !last || now - last > 60 * MIN;
}

export async function indexStatus() {
  const [counts, state] = await Promise.all([
    queryOne<{ total: number; week: number; day: number }>(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE published_at > now() - interval '7 days')::int AS week,
              count(*) FILTER (WHERE ingested_at > now() - interval '24 hours')::int AS day
         FROM papers`,
    ),
    loadIngestState(),
  ]);
  const bySource = await query<{ source: string; n: number }>(`SELECT source, count(*)::int AS n FROM papers GROUP BY source ORDER BY n DESC`);
  return {
    total: toNum(counts?.total),
    week: toNum(counts?.week),
    day: toNum(counts?.day),
    lastRunAt: state.lastRunAt ?? null,
    sources: bySource.map((r) => ({ source: r.source, n: toNum(r.n) })),
    jobs: JOBS.map((j) => ({ id: j.id, label: j.label, ...state.jobs[j.id], cursor: undefined })),
  };
}
