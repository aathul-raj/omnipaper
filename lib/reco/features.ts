import { query, toDate, toNum } from '../db';
import { has, numDict } from '../dict';
import { topicField } from '../taxonomy';
import { cosine, norm, type TermVector } from '../text';
import { dotVec, unpackVec } from './lsa';
import { clamp, D, sampleBeta, topicPrior, type UserModel } from './model';
import { loadSemantic } from './semantic';

export type PaperFeat = {
  id: number;
  topics: string[];
  authors: string[];
  terms: TermVector;
  tnorm: number;
  publishedAt: number;
  /** How much slower than usual this paper ages (8 for the humanities). */
  ageScale: number;
  trend: number;
  saves: number;
  opens: number;
  hf: number;
  hn: number;
  alen: number;
  emb: Float32Array | null; // position in the semantic space, if current
};

export async function loadPaperFeats(ids: number[]): Promise<Map<number, PaperFeat>> {
  const out = new Map<number, PaperFeat>();
  if (!ids.length) return out;
  const rows = await query<{
    id: number; topics: string[]; authors: string[]; terms: unknown; published_at: unknown; trend_score: number;
    saves: number; opens: number; hf_upvotes: number; hn_points: number; alen: number; emb: string | null; emb_v: number; age_scale: number;
  }>(
    `SELECT id, topics, (authors[1:4] || CASE WHEN author_count > 4 THEN authors[author_count:author_count] ELSE '{}'::text[] END) AS authors,
            terms, published_at, trend_score, saves, opens, hf_upvotes, hn_points, length(abstract) AS alen, emb, emb_v, age_scale
       FROM papers WHERE id = ANY($1::int[])`,
    [ids],
  );
  const sem = await loadSemantic().catch(() => null);
  for (const r of rows) {
    const terms: TermVector = numDict(typeof r.terms === 'string' ? JSON.parse(r.terms) : r.terms);
    out.set(r.id, {
      id: r.id,
      topics: r.topics ?? [],
      authors: r.authors ?? [],
      terms,
      tnorm: norm(terms) || 1,
      publishedAt: toDate(r.published_at).getTime(),
      ageScale: Math.max(1, toNum(r.age_scale) || 1),
      trend: toNum(r.trend_score),
      saves: toNum(r.saves),
      opens: toNum(r.opens),
      hf: toNum(r.hf_upvotes),
      hn: toNum(r.hn_points),
      alen: toNum(r.alen),
      emb: sem && toNum(r.emb_v) === sem.version ? unpackVec(r.emb) : null,
    });
  }
  return out;
}

export type Context = {
  m: UserModel;
  ltNorm: number;
  stNorm: number;
  stDecay: number; // decay to apply to the session profile right now
  pos: { id: number; kind: number; f: PaperFeat }[];
  neg: { id: number; f: PaperFeat }[];
  cf: Map<number, number>;
  kw: Set<string>;
  muteAuthors: Set<string>;
  topicSample: Map<string, number> | null; // Thompson samples (ranking) or null (posterior means)
  now: number;
  /** The reader's distinct interests in the semantic space (see interestsOf). */
  interests: Interest[];
};

/** One of a reader's interests: a normalised centre and its share of what they engaged with. */
export type Interest = { v: Float32Array; w: number; n: number };

/**
 * Multi-interest modelling (as in MIND, ComiRec and SPARC): the papers a
 * reader loved are grouped by closeness in the semantic space, and each group
 * becomes one interest. A single average vector would sit between unrelated
 * interests (say, exoplanets and medieval history) and be close to neither.
 * Groups form greedily around the most recent, strongest anchors, then a few
 * rounds of spherical k-means settle them.
 */
function interestsOf(pos: { kind: number; f: PaperFeat }[]): Interest[] {
  const items = pos.flatMap((q, i) => (q.f.emb ? [{ e: q.f.emb, w: (KIND_WEIGHT[q.kind] ?? 0.75) * Math.pow(0.95, i) }] : []));
  if (!items.length) return [];
  const SAME = 0.42;
  const MAX = 6;
  let cents: Float32Array[] = [];
  for (const it of items) {
    let best = -Infinity;
    for (const c of cents) best = Math.max(best, dotVec(it.e, c));
    if (!cents.length || (best < SAME && cents.length < MAX)) cents.push(Float32Array.from(it.e));
  }
  let weights: number[] = [];
  let counts: number[] = [];
  for (let round = 0; round < 3; round++) {
    const sums = cents.map((c) => new Float32Array(c.length));
    weights = cents.map(() => 0);
    counts = cents.map(() => 0);
    for (const it of items) {
      let k = 0;
      let best = -Infinity;
      cents.forEach((c, j) => {
        const s = dotVec(it.e, c);
        if (s > best) [best, k] = [s, j];
      });
      weights[k] += it.w;
      counts[k] += 1;
      for (let d = 0; d < it.e.length; d++) sums[k][d] += it.w * it.e[d];
    }
    const keep = cents.map((_, k) => weights[k] > 0);
    cents = sums.filter((_, k) => keep[k]).map(unit);
    weights = weights.filter((_, k) => keep[k]);
    counts = counts.filter((_, k) => keep[k]);
  }
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  return cents.map((v, k) => ({ v, w: weights[k] / total, n: counts[k] })).sort((a, b) => b.w - a.w);
}

function unit(v: Float32Array): Float32Array {
  let n = 0;
  for (let d = 0; d < v.length; d++) n += v[d] * v[d];
  n = Math.sqrt(n) || 1;
  for (let d = 0; d < v.length; d++) v[d] /= n;
  return v;
}

const KIND_WEIGHT: Record<number, number> = { 1: 1, 2: 0.8, 3: 0.75, 4: 0.85 };

/** LSA cosine → feature scale: unrelated ≈ -0.3, same topic ≈ 0, close neighbour ≈ 1. */
const semScale = (c: number) => clamp((c - 0.2) / 0.4, -0.5, 1.5);

export function sessionDecay(m: UserModel, now = Date.now()): number {
  const halfLifeMs = 45 * 60_000;
  return Math.pow(0.5, Math.max(0, now - (m.stAt || now)) / halfLifeMs);
}

export async function buildContext(m: UserModel, opts: { sample: boolean; cf?: Map<number, number> }): Promise<Context> {
  const now = Date.now();
  const posIds = m.pos.slice(0, 30).map((p) => p[0]);
  const negIds = m.neg.slice(0, 30);
  const feats = await loadPaperFeats([...new Set([...posIds, ...negIds])]);
  const decay = sessionDecay(m, now);
  const pos = m.pos.slice(0, 30).flatMap(([id, kind]) => (feats.has(id) ? [{ id, kind, f: feats.get(id)! }] : []));
  const neg = negIds.flatMap((id) => (feats.has(id) ? [{ id, f: feats.get(id)! }] : []));
  return {
    m,
    ltNorm: norm(m.lt) || 1,
    stNorm: (norm(m.st) || 1) * 1,
    stDecay: decay,
    pos,
    neg,
    interests: interestsOf(pos),
    cf: opts.cf ?? new Map(),
    kw: new Set(m.kwStems),
    muteAuthors: new Set(m.muteAuthors.map((a) => a.toLowerCase())),
    topicSample: opts.sample ? new Map() : null,
    now,
  };
}

function topicValue(ctx: Context, topic: string): number {
  const [a, b] = topicPrior(ctx.m, topic, topicField(topic));
  if (!ctx.topicSample) return a / (a + b);
  let v = ctx.topicSample.get(topic);
  if (v === undefined) {
    v = sampleBeta(a, b);
    ctx.topicSample.set(topic, v);
  }
  return v;
}

export type Detail = {
  nearPosId?: number;
  nearStrength?: number;
  nearPosKind?: number;
  topTerm?: string;
  topTermShort?: string;
  topic?: string;
  author?: string;
  keyword?: string;
};

export function featurize(p: PaperFeat, ctx: Context): { x: number[]; d: Detail } {
  const x = new Array(D).fill(0);
  const d: Detail = {};
  const { m } = ctx;
  x[0] = 1;

  // Profile similarity, with the strongest shared term kept for explanations.
  let best = 0;
  let bestS = 0;
  let dl = 0;
  let ds = 0;
  for (const k in p.terms) {
    const w = p.terms[k];
    const a = has(m.lt, k) ? m.lt[k] : undefined;
    if (a !== undefined) {
      dl += a * w;
      if (a * w > best) [best, d.topTerm] = [a * w, k];
    }
    const s = has(m.st, k) ? m.st[k] : undefined;
    if (s !== undefined) {
      const sv = s * ctx.stDecay;
      ds += sv * w;
      if (sv * w > bestS) [bestS, d.topTermShort] = [sv * w, k];
    }
  }
  x[1] = clamp(dl / (ctx.ltNorm * p.tnorm) / 0.22, -1, 1.5);
  x[2] = ctx.stDecay > 0.02 ? clamp(ds / ((ctx.stNorm * ctx.stDecay || 1) * p.tnorm) / 0.25, -1, 1.5) * Math.min(1, ctx.stDecay * 2) : 0;

  // Item-to-item: closeness to papers the reader loved or dismissed, both in
  // shared vocabulary and in the semantic space.
  let np = 0;
  let sp = -1;
  let best3 = 0;
  for (const q of ctx.pos) {
    if (q.id === p.id) continue;
    const kw = KIND_WEIGHT[q.kind] ?? 0.75;
    const c = cosine(p.terms, q.f.terms, p.tnorm, q.f.tnorm) * kw;
    const sc = p.emb && q.f.emb ? semScale(dotVec(p.emb, q.f.emb)) * kw : -1;
    np = Math.max(np, c);
    sp = Math.max(sp, sc);
    // The anchor named in explanations: whichever closeness is stronger.
    const strength = Math.max(c / 0.3, sc * 0.6);
    if (strength > best3) [best3, d.nearPosId, d.nearPosKind] = [strength, q.id, q.kind];
  }
  x[3] = clamp(np / 0.3, 0, 1.5);
  x[14] = p.emb && sp > -1 ? sp : 0;
  // Closeness to the nearest of the reader's interests; small interests count a little less.
  let si = -Infinity;
  if (p.emb) for (const it of ctx.interests) si = Math.max(si, dotVec(p.emb, it.v) - 0.06 * (1 - it.w));
  x[15] = si > -Infinity ? semScale(si) : 0;
  d.nearStrength = best3;
  let nn = 0;
  for (const q of ctx.neg) {
    if (q.id === p.id) continue;
    nn = Math.max(nn, cosine(p.terms, q.f.terms, p.tnorm, q.f.tnorm));
  }
  x[4] = clamp(nn / 0.3, 0, 1.5);

  // Topics: primary topic counts fully, secondary ones a little less.
  let tv = -1;
  p.topics.forEach((t, i) => {
    const v = topicValue(ctx, t) * (i === 0 ? 1 : 0.9);
    if (v > tv) [tv, d.topic] = [v, t];
  });
  x[5] = p.topics.length ? (tv - 0.5) * 2 : -0.3;

  let au = 0;
  let bestAu = 0;
  for (const a of p.authors) {
    const v = has(m.au, a) ? m.au[a] : 0;
    au += v;
    if (v > bestAu) [bestAu, d.author] = [v, a];
  }
  x[6] = Math.tanh(au);

  let kwHits = 0;
  for (const k of ctx.kw) {
    if (has(p.terms, k)) {
      kwHits++;
      d.keyword = k;
    }
  }
  x[7] = Math.min(1, kwHits / 1.5);

  const ageDays = Math.max(0, (ctx.now - p.publishedAt) / 86400_000) / p.ageScale;
  x[8] = Math.exp(-ageDays / 5);
  x[9] = 1 - Math.exp(-p.trend / 8);
  x[10] = Math.tanh(Math.log1p(p.saves * 3 + p.opens + p.hf * 0.5 + p.hn * 0.2) / 4);
  x[11] = Math.tanh((ctx.cf.get(p.id) ?? 0) / 2.5);
  x[12] = p.alen < 400 ? 1 : 0;
  x[13] = p.topics.some((t) => m.fields.includes(topicField(t) ?? '')) ? 1 : 0;
  return { x, d };
}

export function dotW(w: number[], x: number[]): number {
  let z = 0;
  for (let k = 0; k < x.length; k++) z += w[k] * x[k];
  return z;
}
