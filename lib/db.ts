/**
 * Database access.
 *
 * On Vercel the database is Neon (Vercel Postgres), reached over HTTP with
 * @neondatabase/serverless, so no connection pooling is needed. Anywhere else
 * (local Postgres, Docker, another host) a regular `pg` pool is used.
 * Every query in the app goes through `query(text, params)` with positional
 * parameters, so both drivers behave identically.
 */
import type { Pool as PgPool } from 'pg';

type Row = Record<string, unknown>;
type Runner = (text: string, params: unknown[]) => Promise<Row[]>;

const g = globalThis as unknown as { __opRunner?: Runner; __opPool?: PgPool };

export function databaseUrl(): string | undefined {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    undefined
  );
}

export function hasDatabase(): boolean {
  return Boolean(databaseUrl());
}

function isNeon(url: string): boolean {
  if (process.env.DB_DRIVER === 'neon') return true;
  if (process.env.DB_DRIVER === 'pg') return false;
  try {
    const host = new URL(url).hostname;
    return host.endsWith('.neon.tech') || host.endsWith('.neon.build') || host.endsWith('.neon.com');
  } catch {
    return false;
  }
}

async function makeRunner(): Promise<Runner> {
  const url = databaseUrl();
  if (!url) {
    throw new Error(
      'No database configured. Set DATABASE_URL (or connect a Neon / Vercel Postgres store on Vercel).',
    );
  }
  if (isNeon(url)) {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(url);
    return async (text, params) => (await sql.query(text, params)) as Row[];
  }
  const pg = await import('pg');
  const Pool = pg.default?.Pool ?? pg.Pool;
  if (!g.__opPool) {
    const local = /localhost|127\.0\.0\.1|\/tmp/.test(url);
    g.__opPool = new Pool({
      connectionString: url,
      max: 5,
      ssl: local || /sslmode=disable/.test(url) ? undefined : { rejectUnauthorized: false },
    });
  }
  const pool = g.__opPool;
  return async (text, params) => (await pool.query(text, params as unknown[])).rows as Row[];
}

let runnerPromise: Promise<Runner> | null = null;
function runner(): Promise<Runner> {
  if (g.__opRunner) return Promise.resolve(g.__opRunner);
  if (!runnerPromise) {
    runnerPromise = makeRunner().then((r) => (g.__opRunner = r));
    runnerPromise.catch(() => (runnerPromise = null));
  }
  return runnerPromise;
}

export async function query<T = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  const run = await runner();
  await ensureSchemaOnce(run);
  return (await run(text, params)) as T[];
}

export async function queryOne<T = Row>(text: string, params: unknown[] = []): Promise<T | null> {
  const rows = await query<T>(text, params);
  return rows[0] ?? null;
}

/** Raw access without the lazy-migration guard (used by the migrator itself). */
export async function rawQuery<T = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  const run = await runner();
  return (await run(text, params)) as T[];
}

// ---------------------------------------------------------------------------
// Lazy schema guard: the first query in a fresh process makes sure the schema
// exists. This makes a fresh deployment work even if the build-time setup
// could not reach the database.
// ---------------------------------------------------------------------------
let schemaPromise: Promise<void> | null = null;
function ensureSchemaOnce(run: Runner): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = import('./migrate')
      .then((m) => m.migrate(run))
      .catch((err) => {
        schemaPromise = null;
        throw err;
      });
  }
  return schemaPromise;
}

/** Converts whatever the driver returned for a timestamp into a Date. */
export function toDate(v: unknown): Date {
  if (v instanceof Date) return v;
  if (typeof v === 'number') return new Date(v);
  if (typeof v === 'string') {
    let s = v.trim();
    if (/^\d{4}-\d{2}-\d{2} /.test(s)) s = s.replace(' ', 'T');
    if (/[+-]\d{2}$/.test(s)) s += ':00';
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date(0);
}

export function toNum(v: unknown, fallback = 0): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string') {
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  }
  if (typeof v === 'bigint') return Number(v);
  return fallback;
}

export function asJson<T>(v: unknown, fallback: T): T {
  if (v == null) return fallback;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}
