/**
 * Online learning from reading behaviour. Every batch of events from the
 * client (or from save / dismiss actions) updates, in order:
 *   1. the ranking model (logistic regression, SGD) with features computed
 *      from the model *before* this event, so there is no label leakage;
 *   2. the reader's interest profiles, topic posteriors and author affinities;
 *   3. impression records (so papers are not shown twice) and paper counters.
 */
import { query, toNum } from '../db';
import { dict } from '../dict';
import { queryTerms, surfaceLabels } from '../text';
import { buildContext, dotW, featurize, loadPaperFeats, sessionDecay } from './features';
import {
  clamp, D, loadGlobal, loadModel, POS_KIND, saveGlobal, saveModel, sigmoid, topicPrior, topN, weights, type UserModel,
} from './model';
import { matchTopics, TOPIC_BY_ID, topicField } from '../taxonomy';
import type { UserSettings } from '../auth';

export type EventKind =
  | 'view' // left a card: d = dwell ms, c = characters visible, x = 1 if expanded
  | 'expand'
  | 'open' // opened the reader / paper page
  | 'read' // closed the reader: d = time spent
  | 'pdf'
  | 'revisit'
  | 'cite' // copied BibTeX or link
  | 'save'
  | 'unsave'
  | 'note'
  | 'dismiss'
  | 'undismiss'
  | 'pick' // chosen during onboarding
  | 'search'; // q = query text

/** tp: on a search, the topic the reader browsed. */
export type LearnEvent = { t: EventKind; p?: number; d?: number; c?: number; x?: number; q?: string; s?: string; tp?: string };

// arXiv ids and DOIs look things up; they say nothing about taste.
const ID_QUERY = /^(arxiv:)?\d{4}\.\d{4,5}(v\d+)?$|^(doi:)?10\.\d{4,9}\//i;

export const FLAG = { viewed: 1, expanded: 2, opened: 4, pdf: 8, saved: 16, dismissed: 32, cited: 64, picked: 128 } as const;

type Outcome = { r: number; label: 0 | 1 | null; weight: number; flag: number; counter?: 'views' | 'opens' | 'saves' | 'dismissals'; delta?: number; log?: boolean };

function outcome(e: LearnEvent, m: UserModel): Outcome {
  switch (e.t) {
    case 'view': {
      const d = clamp(e.d ?? 0, 0, 30 * 60_000);
      const chars = clamp(e.c ?? 900, 120, 4000);
      const expected = Math.max(2500, (chars / clamp(m.speed, 8, 60)) * 1000);
      const ratio = d / expected;
      const base = { flag: FLAG.viewed | (e.x ? FLAG.expanded : 0), counter: 'views' as const, delta: 1 };
      if (d < 350) return { ...base, r: -0.05, label: 0, weight: 0.12 };
      if (d > 5 * 60_000) return { ...base, r: 0.15, label: null, weight: 0 }; // probably walked away
      if (ratio < 0.12) return { ...base, r: -0.25, label: 0, weight: 0.55 };
      if (ratio < 0.3) return { ...base, r: -0.06, label: 0, weight: 0.25 };
      if (ratio < 0.6) return { ...base, r: 0.15, label: 1, weight: 0.3 };
      if (ratio < 1.2) return { ...base, r: 0.35, label: 1, weight: 0.6 };
      return { ...base, r: 0.45, label: 1, weight: 0.7 };
    }
    case 'expand':
      return { r: 0.3, label: 1, weight: 0.5, flag: FLAG.expanded };
    case 'open':
      return { r: 0.6, label: 1, weight: 1.0, flag: FLAG.opened, counter: 'opens', delta: 1, log: true };
    case 'read': {
      const d = e.d ?? 0;
      if (d > 45_000) return { r: 0.5, label: 1, weight: 0.6, flag: 0, log: true };
      if (d < 4000) return { r: -0.1, label: null, weight: 0, flag: 0 };
      return { r: 0.15, label: null, weight: 0, flag: 0 };
    }
    case 'pdf':
      return { r: 0.8, label: 1, weight: 1.2, flag: FLAG.pdf, log: true };
    case 'revisit':
      return { r: 0.3, label: 1, weight: 0.4, flag: 0 };
    case 'cite':
      return { r: 0.6, label: 1, weight: 0.8, flag: FLAG.cited, log: true };
    case 'save':
      return { r: 1.0, label: 1, weight: 1.5, flag: FLAG.saved, counter: 'saves', delta: 1, log: true };
    case 'unsave':
      return { r: -0.4, label: 0, weight: 0.5, flag: 0, counter: 'saves', delta: -1, log: true };
    case 'note':
      return { r: 0.3, label: null, weight: 0, flag: 0 };
    case 'dismiss':
      return { r: -1.0, label: 0, weight: 2.0, flag: FLAG.dismissed, counter: 'dismissals', delta: 1, log: true };
    case 'undismiss':
      return { r: 1.0, label: null, weight: 0, flag: 0, counter: 'dismissals', delta: -1 };
    case 'pick':
      return { r: 0.9, label: null, weight: 0, flag: FLAG.picked };
    default:
      return { r: 0, label: null, weight: 0, flag: 0 };
  }
}

/** How many updates one reader may make to the shared ranking weights per day. */
const GLOBAL_DAILY_CAP = 300;

export async function applyEvents(userId: number, events: LearnEvent[], settings?: UserSettings): Promise<void> {
  if (!events.length) return;
  const m = await loadModel(userId, settings);
  const global = await loadGlobal();
  const paperIds = [...new Set(events.map((e) => e.p).filter((p): p is number => Number.isInteger(p) && p! > 0))];
  const feats = await loadPaperFeats(paperIds);
  const texts = new Map<number, string>();
  if (paperIds.length) {
    const rows = await query<{ id: number; title: string; abstract: string }>(
      `SELECT id, title, left(abstract, 1500) AS abstract FROM papers WHERE id = ANY($1::int[])`,
      [paperIds],
    );
    for (const r of rows) texts.set(r.id, `${r.title}. ${r.abstract}`);
  }
  // Terms seen in only one or two papers (model names, acronyms) can't
  // generalise to other papers, so they barely move the interest profile.
  const allTerms = [...new Set([...feats.values()].flatMap((f) => Object.keys(f.terms)))];
  const generality = new Map<string, number>();
  if (allTerms.length) {
    const dfs = await query<{ term: string; df: number }>(`SELECT term, df FROM term_stats WHERE term = ANY($1::text[])`, [allTerms]);
    for (const r of dfs) generality.set(r.term, clamp((Number(r.df) - 1) / 5, 0, 1));
  }
  const ctx = await buildContext(m, { sample: false });

  // What this reader had already done with each paper. A signal counts towards
  // the shared ranking weights and the public counters only the first time,
  // so replaying events can't push a paper up or skew everyone's ranking.
  const flagsNow = new Map<number, number>();
  if (paperIds.length) {
    const prior = await query<{ paper_id: number; flags: number }>(
      `SELECT paper_id, flags FROM impressions WHERE user_id = $1 AND paper_id = ANY($2::int[])`,
      [userId, paperIds],
    );
    for (const r of prior) flagsNow.set(r.paper_id, toNum(r.flags));
  }
  const today = new Date().toISOString().slice(0, 10);
  if (m.gDay !== today) [m.gDay, m.gN] = [today, 0];
  const repeat = new Set<string>();

  // Bring the session profile up to date before adding to it.
  const decay = sessionDecay(m);
  for (const k in m.st) m.st[k] *= decay;
  m.stAt = Date.now();
  ctx.stDecay = 1;

  const imp = new Map<number, { dwell: number; views: number; reward: number; flags: number; clear: number; surface?: string }>();
  const counters: { id: number; col: string; delta: number }[] = [];
  const logs: { p: number; k: string; v: number }[] = [];
  let globalTouched = false;
  const positiveInBatch = new Set(events.filter((e) => ['expand', 'open', 'save', 'pdf'].includes(e.t)).map((e) => e.p));

  for (const e of events) {
    if (e.t === 'search') {
      const q = (e.q ?? '').slice(0, 200).trim();
      const key = `search:${q.toLowerCase()}:${e.tp ?? ''}`;
      if (repeat.has(key) || ID_QUERY.test(q)) continue;
      repeat.add(key);
      // What the reader is looking for now: a strong, short-lived session
      // signal and a faint long-term one.
      const terms = queryTerms(q);
      const labels = surfaceLabels(q);
      for (const t of terms) {
        m.st[t] = (m.st[t] ?? 0) + 0.4;
        m.lt[t] = (m.lt[t] ?? 0) + 0.05;
        if (labels.has(t) && !m.lbl[t]) m.lbl[t] = labels.get(t)!;
      }
      // Topics the search names, or the one browsed, count as mild interest.
      const bump = new Map<string, number>();
      if (e.tp && TOPIC_BY_ID.has(e.tp)) bump.set(e.tp, 0.5);
      for (const t of matchTopics(q).topics.slice(0, 3)) if (!bump.has(t.id)) bump.set(t.id, 0.3);
      for (const [t, wt] of bump) {
        const [a, b] = topicPrior(m, t, topicField(t));
        m.topics[t] = [a + wt, b];
      }
      continue;
    }
    const p = e.p ? feats.get(e.p) : undefined;
    if (!p) continue;
    // One request can't repeat the same action on the same paper.
    if (e.t !== 'view') {
      const key = `${e.t}:${p.id}`;
      if (repeat.has(key)) continue;
      repeat.add(key);
    }
    const o = outcome(e, m);
    const before = flagsNow.get(p.id) ?? 0;
    const mark = e.t === 'view' ? FLAG.viewed : o.flag;
    const firstTime = mark !== 0 && (before & mark) === 0;

    // 1) Ranker update (features from the model as it stood before this event).
    // Papers found through search were picked by the reader's query, not by the
    // ranker: they tell the reader's own ranker a little, the shared one nothing.
    const fromSearch = e.s === 'search';
    if (o.label !== null && o.weight > 0) {
      const shared = firstTime && !fromSearch && (m.gN ?? 0) < GLOBAL_DAILY_CAP;
      const { x } = featurize(p, ctx);
      const w = weights(m, global);
      const pr = sigmoid(dotW(w, x));
      const grad = (pr - o.label) * o.weight * (fromSearch ? 0.5 : 1);
      const lrU = 0.12 / Math.sqrt(1 + m.n / 40);
      const lrG = 0.01 / Math.sqrt(1 + global.n / 2000);
      for (let k = 0; k < D; k++) {
        m.w[k] = clamp(m.w[k] - lrU * (grad * x[k] + 0.01 * m.w[k]), -4, 4);
        if (shared) global.w[k] = clamp(global.w[k] - lrG * grad * x[k], -3, 3);
      }
      m.n += 1;
      if (shared) {
        global.n += 1;
        m.gN = (m.gN ?? 0) + 1;
        globalTouched = true;
      }
    }

    // 2) Profile updates.
    if (o.r !== 0) {
      const ltDecay = 1 - 0.003 * Math.min(1, Math.abs(o.r) + 0.3);
      for (const k in m.lt) m.lt[k] *= ltDecay;
      const labels = Math.abs(o.r) >= 0.3 ? surfaceLabels(texts.get(p.id) ?? '') : null;
      // A quick skip is a weak, noisy signal: it shares generic vocabulary with
      // papers the reader does like, so it moves the term profile only a little.
      const termR = e.t === 'view' && o.r < 0 ? o.r * 0.3 : o.r;
      for (const k in p.terms) {
        const w = p.terms[k] * (generality.get(k) ?? 0.2);
        m.lt[k] = (m.lt[k] ?? 0) + 0.12 * termR * w;
        m.st[k] = (m.st[k] ?? 0) + 0.35 * termR * w;
        if (labels?.has(k) && !m.lbl[k]) m.lbl[k] = labels.get(k)!;
      }
      p.topics.forEach((t, i) => {
        const [a, b] = topicPrior(m, t, topicField(t));
        const wt = (i === 0 ? 1 : 0.6) * Math.abs(o.r);
        // Slow forgetting lets interests drift over months.
        const keep = 0.997;
        m.topics[t] = o.r > 0 ? [Math.max(1, a * keep) + wt, Math.max(1, b * keep)] : [Math.max(1, a * keep), Math.max(1, b * keep) + wt];
      });
      if (Math.abs(o.r) >= 0.3) {
        for (const a of p.authors) m.au[a] = clamp((m.au[a] ?? 0) + 0.25 * o.r, -2, 3);
      }
      // Strong signals, including an abstract read to the end, become anchors
      // for item-to-item recommendations.
      if (o.r >= 0.55 || (e.t === 'view' && o.r >= 0.35)) {
        const kind = e.t === 'save' ? POS_KIND.saved : e.t === 'pick' ? POS_KIND.picked : e.t === 'open' || e.t === 'pdf' ? POS_KIND.opened : POS_KIND.read;
        const prevKind = m.pos.find((x) => x[0] === p.id)?.[1];
        m.pos = [[p.id, prevKind === POS_KIND.saved ? prevKind : kind] as [number, number], ...m.pos.filter((x) => x[0] !== p.id)].slice(0, 40);
        m.neg = m.neg.filter((id) => id !== p.id);
      } else if (o.r <= -0.5) {
        m.neg = [p.id, ...m.neg.filter((id) => id !== p.id)].slice(0, 40);
        m.pos = m.pos.filter((x) => x[0] !== p.id);
      }
      if (e.t === 'unsave') m.pos = m.pos.filter((x) => x[0] !== p.id);
      if (e.t === 'undismiss') m.neg = m.neg.filter((id) => id !== p.id);
    }

    // Engagement rate: when it falls, the feed explores more widely.
    if (e.t === 'view') m.eng = 0.9 * (m.eng ?? 0.25) + 0.1 * (o.r > 0.1 ? 1 : 0);
    else if (e.t === 'save' || e.t === 'open') m.eng = Math.min(1, (m.eng ?? 0.25) + 0.05);

    // Reading speed: learned from dwells on abstracts that were then engaged with.
    if (e.t === 'view' && e.d && e.c && e.d > 4000 && e.d < 120_000 && (positiveInBatch.has(e.p) || e.x)) {
      const observed = clamp(e.c / (e.d / 1000), 8, 60);
      m.speed = clamp(m.speed * 0.9 + observed * 0.1, 8, 60);
    }

    // 3) Bookkeeping.
    const cur = imp.get(p.id) ?? { dwell: 0, views: 0, reward: 0, flags: 0, clear: 0, surface: e.s };
    if (e.t === 'view') {
      cur.dwell += Math.round(clamp(e.d ?? 0, 0, 30 * 60_000));
      cur.views += 1;
    }
    cur.reward += o.r;
    cur.flags |= o.flag;
    cur.clear &= ~o.flag;
    const cleared = e.t === 'unsave' ? FLAG.saved : e.t === 'undismiss' ? FLAG.dismissed : 0;
    cur.clear |= cleared;
    cur.flags &= ~cleared;
    imp.set(p.id, cur);
    flagsNow.set(p.id, (before | o.flag | (e.t === 'view' ? FLAG.viewed : 0)) & ~cleared);
    // Counters move once per reader: up when a flag is first set, down only
    // when one that was set is cleared.
    const counted = o.delta && o.delta > 0 ? firstTime : (e.t === 'unsave' && (before & FLAG.saved) !== 0) || (e.t === 'undismiss' && (before & FLAG.dismissed) !== 0);
    if (o.counter && o.delta && counted) counters.push({ id: p.id, col: o.counter, delta: o.delta });
    if (o.log) logs.push({ p: p.id, k: e.t, v: o.r });
  }

  // Compact the profiles.
  m.lt = topN(m.lt, 450);
  m.st = topN(m.st, 160);
  m.au = topN(m.au, 250, 0.01);
  const keep = new Set([...Object.keys(m.lt), ...Object.keys(m.st), ...m.kwStems]);
  m.lbl = dict(Object.fromEntries(Object.entries(m.lbl).filter(([k]) => keep.has(k))));

  const writes: Promise<unknown>[] = [saveModel(userId, m)];
  if (imp.size) {
    const rows = [...imp.entries()].map(([id, v]) => ({ id, ...v }));
    const payload = JSON.stringify(rows);
    writes.push(
      (async () => {
        await query(
          `INSERT INTO impressions (user_id, paper_id, dwell_ms, views, reward, flags, surface)
           SELECT $1, x.id, x.dwell, x.views, x.reward, x.flags, x.surface
             FROM jsonb_to_recordset($2::jsonb) AS x(id int, dwell int, views int, reward real, flags int, surface text)
            WHERE EXISTS (SELECT 1 FROM papers WHERE papers.id = x.id)
           ON CONFLICT (user_id, paper_id) DO UPDATE SET
             dwell_ms = impressions.dwell_ms + EXCLUDED.dwell_ms,
             views = impressions.views + EXCLUDED.views,
             reward = impressions.reward + EXCLUDED.reward,
             flags = impressions.flags | EXCLUDED.flags,
             last_seen_at = now()`,
          [userId, payload],
        );
        if (rows.some((r) => r.clear)) {
          await query(
            `UPDATE impressions i SET flags = i.flags & ~x.clear
               FROM jsonb_to_recordset($2::jsonb) AS x(id int, clear int)
              WHERE i.user_id = $1 AND i.paper_id = x.id AND x.clear <> 0`,
            [userId, payload],
          );
        }
      })(),
    );
  }
  if (counters.length) {
    writes.push(
      query(
        `UPDATE papers p SET
           views = greatest(0, p.views + coalesce(x.views, 0)),
           opens = greatest(0, p.opens + coalesce(x.opens, 0)),
           saves = greatest(0, p.saves + coalesce(x.saves, 0)),
           dismissals = greatest(0, p.dismissals + coalesce(x.dismissals, 0))
         FROM (
           SELECT (c->>'id')::int AS id,
                  sum(CASE WHEN c->>'col' = 'views' THEN (c->>'delta')::int END) AS views,
                  sum(CASE WHEN c->>'col' = 'opens' THEN (c->>'delta')::int END) AS opens,
                  sum(CASE WHEN c->>'col' = 'saves' THEN (c->>'delta')::int END) AS saves,
                  sum(CASE WHEN c->>'col' = 'dismissals' THEN (c->>'delta')::int END) AS dismissals
             FROM jsonb_array_elements($1::jsonb) AS c GROUP BY 1
         ) x WHERE p.id = x.id`,
        [JSON.stringify(counters)],
      ),
    );
  }
  if (logs.length) {
    writes.push(
      query(
        `INSERT INTO events (user_id, paper_id, kind, value)
         SELECT $1, x.p, x.k, x.v FROM jsonb_to_recordset($2::jsonb) AS x(p int, k text, v real)
          WHERE EXISTS (SELECT 1 FROM papers WHERE papers.id = x.p)`,
        [userId, JSON.stringify(logs)],
      ),
    );
  }
  if (globalTouched) writes.push(saveGlobal(global));
  await Promise.all(writes);
}

/** Rebuilds the model from scratch (settings only), keeping mutes. */
export async function resetModel(userId: number, settings: UserSettings) {
  const { emptyModel, seedFromSettings, loadModel } = await import('./model');
  const old = await loadModel(userId, settings);
  const fresh = seedFromSettings(emptyModel(), settings);
  fresh.muteTopics = old.muteTopics;
  fresh.muteAuthors = old.muteAuthors;
  await saveModel(userId, fresh);
}
