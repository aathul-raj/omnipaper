/**
 * The semantic index: an LSA space learned from the corpus (lib/reco/lsa.ts),
 * every paper's position in it, and a coarse clustering used for retrieval.
 *
 * Lifecycle (run as the "semantic" ingest job, resumable within any budget):
 *   train  when there is no space yet, or the corpus has grown a lot since
 *   embed  work through papers whose embedding predates the current space
 * New papers are placed in the space as they are ingested (embedNew).
 */
import { asJson, query, queryOne, toNum } from '../db';
import type { JobContext, JobResult } from '../ingest/types';
import { timeLeft } from '../ingest/types';
import { dotVec, embed, packVec, trainTermSpace, unpackVec } from './lsa';

export const SEM_DIM = 96;
const CLUSTERS = 96;
const TRAIN_DOCS = 10_000;
const MIN_DOCS = 300;

export type SemState = { version: number; dim: number; docs: number; trainedAt: number; centroids: string[]; recipe?: number };

/**
 * Bumped when the corpus changes in kind, so the space is retrained to learn
 * the new vocabulary. 2: the humanities joined the index. 3: they get a fixed share
 * of the training sample.
 */
const RECIPE = 3;
export type Semantic = { version: number; centroids: Float32Array[] };

const g = globalThis as unknown as { __opSem?: { at: number; val: Semantic | null } };

export async function loadSemantic(force = false): Promise<Semantic | null> {
  if (!force && g.__opSem && Date.now() - g.__opSem.at < 5 * 60_000) return g.__opSem.val;
  const row = await queryOne<{ value: unknown }>(`SELECT value FROM app_state WHERE key = 'semantic'`);
  const st = asJson<Partial<SemState>>(row?.value, {});
  const val = st.version && st.centroids?.length ? { version: st.version, centroids: st.centroids.map((c) => unpackVec(c)!).filter(Boolean) } : null;
  g.__opSem = { at: Date.now(), val };
  return val;
}

/** The ids of the k nearest clusters to a vector. */
export function nearestClusters(v: Float32Array, centroids: Float32Array[], k: number): number[] {
  return centroids
    .map((c, i) => [i, dotVec(v, c)] as [number, number])
    .sort((a, b) => b[1] - a[1])
    .slice(0, k)
    .map(([i]) => i);
}

async function termLookup(terms: string[]): Promise<Map<string, Float32Array>> {
  const out = new Map<string, Float32Array>();
  for (let i = 0; i < terms.length; i += 4000) {
    const rows = await query<{ term: string; v: string }>(`SELECT term, v FROM term_vecs WHERE term = ANY($1::text[])`, [terms.slice(i, i + 4000)]);
    for (const r of rows) {
      const v = decodeTermVec(r.v);
      if (v) out.set(r.term, v);
    }
  }
  return out;
}

// Term vectors are not unit length (their scale carries weight), so they are
// stored as float16-ish: int16 scaled by a per-vector maximum.
function encodeTermVec(v: Float32Array): string {
  let max = 0;
  for (const x of v) max = Math.max(max, Math.abs(x));
  const b = Buffer.alloc(4 + v.length * 2);
  b.writeFloatLE(max || 1, 0);
  for (let i = 0; i < v.length; i++) b.writeInt16LE(Math.round((v[i] / (max || 1)) * 32767), 4 + i * 2);
  return b.toString('base64');
}
function decodeTermVec(s: string): Float32Array | null {
  const b = Buffer.from(s, 'base64');
  if (b.length < 6) return null;
  const max = b.readFloatLE(0);
  const n = (b.length - 4) / 2;
  const v = new Float32Array(n);
  for (let i = 0; i < n; i++) v[i] = (b.readInt16LE(4 + i * 2) / 32767) * max;
  return v;
}

type EmbRow = { id: number; emb: string | null; keys: number[] | null };

function embedRows(rows: { id: number; terms: Record<string, number> }[], look: (t: string) => Float32Array | undefined, sem: Semantic): EmbRow[] {
  return rows.map((r) => {
    const e = embed(r.terms, look, SEM_DIM);
    return { id: r.id, emb: e ? packVec(e) : null, keys: e ? nearestClusters(e, sem.centroids, 2) : null };
  });
}

async function writeEmbeddings(rows: EmbRow[], version: number) {
  if (!rows.length) return;
  await query(
    `UPDATE papers p SET emb = x.emb, sem_keys = x.keys, emb_v = $2
       FROM jsonb_to_recordset($1::jsonb) AS x(id int, emb text, keys int[])
      WHERE p.id = x.id`,
    [JSON.stringify(rows), version],
  );
}

/** Place freshly ingested papers in the current space (no-op before training). */
export async function embedNew(rows: { id: number; terms: Record<string, number> }[]): Promise<void> {
  if (!rows.length) return;
  const sem = await loadSemantic();
  if (!sem) return;
  const vecs = await termLookup([...new Set(rows.flatMap((r) => Object.keys(r.terms)))]);
  await writeEmbeddings(embedRows(rows, (t) => vecs.get(t), sem), sem.version);
}

/** Spherical k-means on unit vectors. */
function kmeans(X: Float32Array[], k: number, iters: number): Float32Array[] {
  const dim = X[0].length;
  // k-means++-lite: spread initial centres by picking far points greedily from a sample.
  const cents: Float32Array[] = [X[Math.floor(Math.random() * X.length)]];
  const sample = X.length > 3000 ? Array.from({ length: 3000 }, () => X[Math.floor(Math.random() * X.length)]) : X;
  const best = sample.map((x) => dotVec(x, cents[0]));
  while (cents.length < Math.min(k, sample.length)) {
    let bi = 0;
    for (let i = 1; i < sample.length; i++) if (best[i] < best[bi]) bi = i;
    const c = sample[bi];
    cents.push(Float32Array.from(c));
    for (let i = 0; i < sample.length; i++) best[i] = Math.max(best[i], dotVec(sample[i], c));
  }
  for (let it = 0; it < iters; it++) {
    const sums = cents.map(() => new Float32Array(dim));
    for (const x of X) {
      let bi = 0;
      let bv = -Infinity;
      for (let c = 0; c < cents.length; c++) {
        const v = dotVec(x, cents[c]);
        if (v > bv) [bv, bi] = [v, c];
      }
      const s = sums[bi];
      for (let d = 0; d < dim; d++) s[d] += x[d];
    }
    for (let c = 0; c < cents.length; c++) {
      const s = sums[c];
      let n = 0;
      for (let d = 0; d < dim; d++) n += s[d] * s[d];
      n = Math.sqrt(n);
      if (n > 0) for (let d = 0; d < dim; d++) cents[c][d] = s[d] / n;
    }
  }
  return cents;
}

async function train(ctx: JobContext): Promise<{ note: string; trained?: SemState; vecs?: Map<string, Float32Array> }> {
  // Most recent papers: they are what readers see, and the vocabulary drifts.
  // The humanities get their share of the sample even though their papers are older.
  const docs: { id: number; terms: Record<string, number> }[] = [];
  const take = async (side: string, cap: number) => {
    let before = '9999-12-31';
    let lastId = 2147483647;
    let got = 0;
    while (got < cap) {
      const rows = await query<{ id: number; terms: unknown; published_at: string }>(
        `SELECT id, terms, published_at::text FROM papers
          WHERE ${side} AND (published_at, id) < ($1::timestamptz, $2::int)
          ORDER BY published_at DESC, id DESC LIMIT $3`,
        [before, lastId, Math.min(2000, cap - got)],
      );
      if (!rows.length) break;
      for (const r of rows) docs.push({ id: r.id, terms: asJson<Record<string, number>>(r.terms, {}) });
      got += rows.length;
      const last = rows[rows.length - 1];
      before = last.published_at;
      lastId = last.id;
      if (rows.length < 2000) break;
    }
  };
  await take('age_scale > 1', Math.floor(TRAIN_DOCS * 0.4));
  await take('age_scale = 1', TRAIN_DOCS - docs.length);
  if (docs.length < MIN_DOCS) return { note: `waiting for ${MIN_DOCS} papers` };
  if (timeLeft(ctx) < 15_000) return { note: 'training deferred to a longer run' };

  const space = trainTermSpace(docs.map((d) => d.terms), { dim: SEM_DIM, minDf: 3, power: 2 });
  const vecs = new Map<string, Float32Array>();
  space.terms.forEach((t, i) => vecs.set(t, space.vecs.subarray(i * SEM_DIM, (i + 1) * SEM_DIM)));
  const look = (t: string) => vecs.get(t);
  const E = docs.map((d) => embed(d.terms, look, SEM_DIM)).filter((e): e is Float32Array => Boolean(e));
  const centroids = kmeans(E, CLUSTERS, 6);

  // Swap in the new term vectors, then publish the new version.
  const prev = await queryOne<{ value: unknown }>(`SELECT value FROM app_state WHERE key = 'semantic'`);
  const version = (asJson<Partial<SemState>>(prev?.value, {}).version ?? 0) + 1;
  await query(`DELETE FROM term_vecs`);
  const entries = [...vecs.entries()];
  for (let i = 0; i < entries.length; i += 3000) {
    const chunk = entries.slice(i, i + 3000).map(([term, v]) => ({ term, v: encodeTermVec(v) }));
    await query(
      `INSERT INTO term_vecs (term, v) SELECT x.term, x.v FROM jsonb_to_recordset($1::jsonb) AS x(term text, v text)
       ON CONFLICT (term) DO UPDATE SET v = EXCLUDED.v`,
      [JSON.stringify(chunk)],
    );
  }
  const st: SemState = { version, dim: SEM_DIM, docs: docs.length, trainedAt: Date.now(), centroids: centroids.map(packVec), recipe: RECIPE };
  await query(
    `INSERT INTO app_state (key, value) VALUES ('semantic', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(st)],
  );
  g.__opSem = { at: Date.now(), val: { version, centroids } };
  return { note: `trained on ${docs.length} papers, ${vecs.size} terms`, trained: st, vecs };
}

export async function runSemantic(ctx: JobContext): Promise<JobResult> {
  const total = toNum((await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM papers`))?.n);
  const row = await queryOne<{ value: unknown }>(`SELECT value FROM app_state WHERE key = 'semantic'`);
  const st = asJson<Partial<SemState>>(row?.value, {});
  const ageDays = st.trainedAt ? (Date.now() - st.trainedAt) / 86400_000 : Infinity;
  const grown = st.docs ? Math.min(total, TRAIN_DOCS) / st.docs : Infinity;
  // A new kind of paper retrains the space once there are enough of them to learn from.
  const newKind =
    st.version && st.recipe !== RECIPE
      ? toNum((await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM papers WHERE age_scale > 1`))?.n) >= 300
      : false;
  const needTrain = !st.version || newKind || (grown >= 1.5 && ageDays >= 1) || ageDays >= 21;

  let vecs: Map<string, Float32Array> | undefined;
  const notes: string[] = [];
  if (needTrain && total >= MIN_DOCS) {
    const t = await train(ctx);
    notes.push(t.note);
    vecs = t.vecs;
  }
  const sem = await loadSemantic(true);
  if (!sem) return { state: {}, added: 0, note: notes.join('; ') || `waiting for ${MIN_DOCS} papers` };

  // Work through papers that predate the current space.
  let done = 0;
  while (timeLeft(ctx) > 5000) {
    const rows = await query<{ id: number; terms: unknown }>(
      `SELECT id, terms FROM papers WHERE emb_v <> $1 ORDER BY published_at DESC LIMIT 800`,
      [sem.version],
    );
    if (!rows.length) break;
    const docs = rows.map((r) => ({ id: r.id, terms: asJson<Record<string, number>>(r.terms, {}) }));
    let look: (t: string) => Float32Array | undefined;
    if (vecs) look = (t) => vecs!.get(t);
    else {
      const m = await termLookup([...new Set(docs.flatMap((d) => Object.keys(d.terms)))]);
      look = (t) => m.get(t);
    }
    await writeEmbeddings(embedRows(docs, look, sem), sem.version);
    done += rows.length;
    if (rows.length < 800) break;
  }
  const left = toNum((await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM papers WHERE emb_v <> $1`, [sem.version]))?.n);
  if (done) notes.push(`placed ${done} papers`);
  notes.push(left ? `${left} waiting` : 'up to date');
  return { state: {}, added: 0, note: notes.join('; ') };
}
