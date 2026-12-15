/**
 * The per-reader model.
 *
 * Omnipaper learns from implicit feedback the way short-video feeds do, but
 * with signals that fit reading: how long an abstract held your attention
 * relative to its length and your own reading speed, whether you expanded it,
 * opened it, went to the PDF, saved it, annotated it, or dismissed it.
 *
 * State per reader:
 *  - lt / st:   long-term and short-term (session, ~45 min half-life) interest
 *               vectors over stemmed terms and phrases
 *  - topics:    Beta(a, b) posteriors over taxonomy topics, sampled with
 *               Thompson sampling so uncertain topics get explored
 *  - au:        author affinities
 *  - pos / neg: recent strongly-positive / negative papers (item-to-item similarity)
 *  - w:         personal offsets to the ranking model's weights, learned
 *               online by logistic regression on top of global weights that
 *               every reader's feedback trains
 */
import { asJson, query, queryOne } from '../db';
import { dict, numDict, type Dict } from '../dict';
import { DEFAULT_TOPIC, topicsOfField } from '../taxonomy';
import { queryTerms } from '../text';
import type { UserSettings } from '../auth';

export const FEATURES = [
  'bias',
  'simLong', // cosine(long-term profile, paper)
  'simShort', // cosine(session profile, paper)
  'nearPos', // max similarity to recently loved papers
  'nearNeg', // max similarity to recently dismissed papers
  'topic', // topic affinity (Thompson-sampled when ranking)
  'author', // author affinity
  'keyword', // matches an explicit keyword
  'recency',
  'trend',
  'popular',
  'collab', // co-engagement by readers with overlapping taste
  'thin', // very short abstract
  'inField', // inside the reader's chosen fields
  'semPos', // semantic (LSA) closeness to recently loved papers
  'semProfile', // semantic closeness to the reader's overall taste
] as const;
export const D = FEATURES.length;

/** Prior weights; global and personal offsets are learned on top. */
export const W0 = [-1.1, 3.4, 2.4, 2.8, -2.6, 1.7, 1.1, 1.3, 0.7, 0.9, 0.45, 1.0, -0.9, 0.6, 1.9, 1.5];

export type PosEntry = [number, number]; // [paperId, kind]: 1 saved, 2 opened, 3 read closely, 4 picked at signup
export const POS_KIND = { saved: 1, opened: 2, read: 3, picked: 4 } as const;

export type UserModel = {
  v: 1;
  lt: Record<string, number>;
  st: Record<string, number>;
  stAt: number;
  topics: Record<string, [number, number]>;
  au: Record<string, number>;
  lbl: Record<string, string>;
  w: number[];
  n: number;
  pos: PosEntry[];
  neg: number[];
  speed: number; // characters per second while reading
  eng: number; // recent engagement rate (EMA of positive outcomes per card)
  gDay?: string; // day (UTC) of gN
  gN?: number; // updates this reader made to the shared weights that day
  muteTopics: string[];
  muteAuthors: string[];
  kw: string[];
  kwStems: string[];
  fields: string[];
};

export function emptyModel(): UserModel {
  return {
    v: 1, lt: dict(), st: dict(), stAt: Date.now(), topics: dict(), au: dict(), lbl: dict(), w: new Array(D).fill(0), n: 0,
    pos: [], neg: [], speed: 22, eng: 0.25, muteTopics: [], muteAuthors: [], kw: [], kwStems: [], fields: [],
  };
}

/**
 * Beliefs from the reader's stated interests. On an empty model this is the
 * cold start; on an existing one it merges, so learned evidence survives
 * edits in Settings.
 */
export function seedFromSettings(model: UserModel, s: UserSettings, previous?: UserSettings): UserModel {
  const m = { ...model, topics: { ...model.topics } };
  m.fields = [...new Set(s.fields ?? [])];
  const chosen = new Set(s.topics ?? []);
  for (const f of m.fields) {
    const fieldTopics = topicsOfField(f);
    const anyChosenHere = fieldTopics.some((t) => chosen.has(t.id));
    for (const t of fieldTopics) {
      const cur = m.topics[t.id];
      if (chosen.has(t.id)) m.topics[t.id] = cur ? [Math.max(cur[0], 4), cur[1]] : [4, 1];
      // A field with no topic picked means "all of it".
      else if (!cur) m.topics[t.id] = anyChosenHere ? [1.6, 1.6] : [2.5, 1.5];
    }
  }
  for (const t of chosen) if (!m.topics[t]) m.topics[t] = [4, 1];
  // Topics the reader deselected lose their boost.
  for (const t of previous?.topics ?? []) {
    if (!chosen.has(t) && m.topics[t]) m.topics[t] = [Math.max(1, m.topics[t][0] - 3), m.topics[t][1]];
  }
  m.kw = (s.keywords ?? []).map((k) => k.trim()).filter(Boolean).slice(0, 20);
  m.kwStems = [];
  const lt = dict(m.lt);
  const lbl = dict(m.lbl);
  for (const k of m.kw) {
    const stems = queryTerms(k);
    // Prefer the phrase (bigram) when the keyword has several words.
    const main = stems.filter((x) => x.includes('_'));
    const use = main.length ? main : stems;
    for (const st of use) {
      m.kwStems.push(st);
      lt[st] = Math.max(lt[st] ?? 0, 0.35);
      lbl[st] = k.toLowerCase();
    }
  }
  m.kwStems = [...new Set(m.kwStems)];
  m.lt = lt;
  m.lbl = lbl;
  return m;
}

export function fieldDefaultTopics(fields: string[]): string[] {
  return fields.map((f) => DEFAULT_TOPIC[f]).filter(Boolean);
}

export async function loadModel(userId: number, settings?: UserSettings): Promise<UserModel> {
  const row = await queryOne<{ model: unknown }>(`SELECT model FROM user_models WHERE user_id = $1`, [userId]);
  if (row) {
    const m = { ...emptyModel(), ...asJson<Partial<UserModel>>(row.model, {}) } as UserModel;
    // Models saved before a feature was added keep what they learned.
    m.w = padWeights(m.w);
    return cleanMaps(m);
  }
  return seedFromSettings(emptyModel(), settings ?? {});
}

export async function saveModel(userId: number, m: UserModel) {
  await query(
    `INSERT INTO user_models (user_id, model, updated_at) VALUES ($1, $2::jsonb, now())
     ON CONFLICT (user_id) DO UPDATE SET model = EXCLUDED.model, updated_at = now()`,
    [userId, JSON.stringify(m)],
  );
}

// ---- Global ranking weights (shared across readers) --------------------------

type Global = { w: number[]; n: number };
const g = globalThis as unknown as { __opGlobal?: { at: number; val: Global } };

export async function loadGlobal(): Promise<Global> {
  if (g.__opGlobal && Date.now() - g.__opGlobal.at < 5 * 60_000) return g.__opGlobal.val;
  const row = await queryOne<{ value: unknown }>(`SELECT value FROM app_state WHERE key = 'ranker'`);
  const v = asJson<Partial<Global>>(row?.value, {});
  const val: Global = { w: padWeights(v.w), n: v.n ?? 0 };
  g.__opGlobal = { at: Date.now(), val };
  return val;
}

export async function saveGlobal(val: Global) {
  g.__opGlobal = { at: Date.now(), val };
  await query(
    `INSERT INTO app_state (key, value) VALUES ('ranker', $1::jsonb)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify(val)],
  );
}

export function weights(m: UserModel, global: Global): number[] {
  return W0.map((w0, k) => clamp(w0 + (global.w[k] ?? 0) + (m.w[k] ?? 0), -9, 9));
}

// ---- Small math helpers -------------------------------------------------------

function padWeights(w: unknown): number[] {
  const arr = Array.isArray(w) ? w.map(Number).filter(Number.isFinite) : [];
  return [...arr, ...new Array(D).fill(0)].slice(0, D);
}

export function clamp(x: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, x));
}
export function sigmoid(z: number) {
  return 1 / (1 + Math.exp(-z));
}

function gaussian(): number {
  let u = 0;
  while (u === 0) u = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * Math.random());
}
export { gaussian };

// Marsaglia–Tsang gamma sampler, used for Beta sampling.
function gamma(k: number): number {
  if (k < 1) return gamma(k + 1) * Math.pow(Math.random(), 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = gaussian();
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = Math.random();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
export function sampleBeta(a: number, b: number): number {
  const x = gamma(Math.max(0.05, a));
  const y = gamma(Math.max(0.05, b));
  return x / (x + y);
}

/** Keeps the n entries with the largest magnitude. */
export function topN(v: Record<string, number>, n: number, minAbs = 1e-4): Dict<number> {
  const entries = Object.entries(v).filter(([, x]) => Number.isFinite(x) && Math.abs(x) >= minAbs);
  if (entries.length > n) entries.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const out = dict<number>();
  for (const [k, x] of entries.slice(0, n)) out[k] = round(x);
  return out;
}

/**
 * Word-keyed maps come back from JSON as ordinary objects; rebuild them
 * without a prototype and drop any value that isn't a finite number.
 */
function cleanMaps(m: UserModel): UserModel {
  m.lt = numDict(m.lt);
  m.st = numDict(m.st);
  m.au = numDict(m.au);
  const lbl = dict<string>();
  for (const [k, v] of Object.entries(m.lbl ?? {})) if (typeof v === 'string') lbl[k] = v;
  m.lbl = lbl;
  const topics = dict<[number, number]>();
  for (const [k, v] of Object.entries(m.topics ?? {})) {
    if (Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === 'number' && Number.isFinite(x) && x > 0)) topics[k] = [v[0], v[1]];
  }
  m.topics = topics;
  for (const key of ['pos', 'neg', 'muteTopics', 'muteAuthors', 'kw', 'kwStems', 'fields'] as const) if (!Array.isArray(m[key])) (m as Record<string, unknown>)[key] = [];
  if (!Number.isFinite(m.n)) m.n = 0;
  if (!Number.isFinite(m.eng)) m.eng = 0.25;
  if (!Number.isFinite(m.speed)) m.speed = 22;
  return m;
}
function round(x: number) {
  return Math.round(x * 1e5) / 1e5;
}

/** Topic prior for topics the model has no evidence on yet. */
export function topicPrior(m: UserModel, topic: string, field: string | undefined): [number, number] {
  return m.topics[topic] ?? (field && m.fields.includes(field) ? [1.6, 1.6] : [1, 2.2]);
}
