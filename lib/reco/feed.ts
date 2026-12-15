/**
 * The For You feed: candidate generation → scoring → exploration → diversity.
 *
 * Candidates come from several independent sources so that the ranking model
 * always has something surprising to choose from:
 *   topic    newest papers in the reader's (Thompson-sampled) top topics
 *   terms    papers sharing the reader's strongest terms and phrases, and
 *            those of recently loved papers (item-to-item)
 *   collab   papers engaged with by readers who engaged with the same papers
 *   trend    papers gaining attention right now
 *   fresh    the newest papers inside the reader's fields
 *   explore  random recent papers outside the reader's topics
 *   semantic papers in the semantic clusters around the reader's taste and
 *            around each loved paper, whatever words they use
 */
import { query, toNum } from '../db';
import type { SessionUser } from '../auth';
import { getCards, type PaperCard } from '../papers';
import { topicLabel, topicsOfField } from '../taxonomy';
import { cosine, surfaceLabels } from '../text';
import { buildContext, dotW, featurize, loadPaperFeats, type Context, type Detail, type PaperFeat } from './features';
import { gaussian, loadGlobal, loadModel, sampleBeta, topicPrior, weights, type UserModel } from './model';
import { topicField } from '../taxonomy';
import { texToPlain } from '../tex';
import { dotVec } from './lsa';
import { loadSemantic, nearestClusters } from './semantic';

type Scored = { f: PaperFeat; src: string; z: number; zn: number; x: number[]; d: Detail };

function topTopics(m: UserModel, n: number): string[] {
  const muted = new Set(m.muteTopics);
  const candidates = new Set<string>([...Object.keys(m.topics), ...m.fields.flatMap((f) => topicsOfField(f).map((t) => t.id))]);
  return [...candidates]
    .filter((t) => !muted.has(t))
    .map((t) => {
      const [a, b] = topicPrior(m, t, topicField(t));
      return { t, s: sampleBeta(a, b) };
    })
    .sort((a, b) => b.s - a.s)
    .slice(0, n)
    .map((x) => x.t);
}

function topTerms(m: UserModel, ctx: Context): string[] {
  const out = new Set<string>();
  const lt = Object.entries(m.lt).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 24);
  lt.forEach(([k]) => out.add(k));
  Object.entries(m.st).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 10).forEach(([k]) => out.add(k));
  m.kwStems.forEach((k) => out.add(k));
  for (const p of ctx.pos.slice(0, 6)) {
    Object.entries(p.f.terms).sort((a, b) => b[1] - a[1]).slice(0, 5).forEach(([k]) => out.add(k));
  }
  return [...out].slice(0, 60);
}

async function semanticClusters(ctx: Context): Promise<number[]> {
  const sem = await loadSemantic().catch(() => null);
  if (!sem) return [];
  const out = new Set<number>();
  if (ctx.userEmb) nearestClusters(ctx.userEmb, sem.centroids, 4).forEach((c) => out.add(c));
  for (const q of ctx.pos.slice(0, 8)) if (q.f.emb) out.add(nearestClusters(q.f.emb, sem.centroids, 1)[0]);
  return [...out];
}

async function candidates(userId: number, m: UserModel, ctx: Context, exclude: number[]) {
  const topics = topTopics(m, 8);
  const clusters = await semanticClusters(ctx);
  const fieldTopics = [...new Set([...m.fields.flatMap((f) => topicsOfField(f).map((t) => t.id)), ...topics])];
  const terms = topTerms(m, ctx);
  const common = `NOT EXISTS (SELECT 1 FROM impressions i WHERE i.user_id = $1 AND i.paper_id = p.id)
                  AND NOT (p.id = ANY($2::int[])) AND NOT (p.topics && $6::text[])`;
  const rows = await query<{ id: number; src: string }>(
    `(SELECT p.id, 'topic' AS src FROM papers p
        WHERE p.topics && $3::text[] AND p.published_at > now() - interval '60 days' AND ${common}
        ORDER BY p.published_at DESC LIMIT 220)
     UNION ALL
     (SELECT p.id, 'terms' FROM papers p
        WHERE cardinality($4::text[]) > 0 AND p.term_keys && $4::text[] AND p.published_at > now() - interval '240 days' AND ${common}
        ORDER BY (SELECT count(*) FROM unnest(p.term_keys) k WHERE k = ANY($4::text[])) DESC, p.published_at DESC LIMIT 220)
     UNION ALL
     (SELECT p.id, 'trend' FROM papers p
        WHERE p.trend_score > 0 AND p.published_at > now() - interval '30 days' AND ${common}
        ORDER BY p.trend_score DESC LIMIT 70)
     UNION ALL
     (SELECT p.id, 'fresh' FROM papers p
        WHERE p.topics && $5::text[] AND ${common}
        ORDER BY p.published_at DESC LIMIT 70)
     UNION ALL
     (SELECT p.id, 'semantic' FROM papers p
        WHERE cardinality($7::int[]) > 0 AND p.sem_keys && $7::int[] AND p.published_at > now() - interval '120 days' AND ${common}
        ORDER BY p.published_at DESC LIMIT 240)
     UNION ALL
     (SELECT p.id, 'explore' FROM papers p
        WHERE NOT (p.topics && $3::text[]) AND p.published_at > now() - interval '21 days' AND ${common}
        ORDER BY random() LIMIT 45)`,
    [userId, exclude, topics, terms, fieldTopics, m.muteTopics, clusters],
  );
  const cf = new Map<number, number>();
  if (m.pos.length >= 2) {
    const cfRows = await query<{ id: number; score: number }>(
      `WITH mine AS (
         SELECT paper_id FROM impressions WHERE user_id = $1 AND reward > 0.5 ORDER BY last_seen_at DESC LIMIT 150
       )
       SELECT other.paper_id AS id, sum(least(other.reward, 2))::float8 AS score
         FROM mine
         JOIN impressions peer ON peer.paper_id = mine.paper_id AND peer.user_id <> $1 AND peer.reward > 0.5
         JOIN impressions other ON other.user_id = peer.user_id AND other.reward > 0.5 AND other.paper_id <> mine.paper_id
        WHERE NOT EXISTS (SELECT 1 FROM impressions s WHERE s.user_id = $1 AND s.paper_id = other.paper_id)
          AND NOT (other.paper_id = ANY($2::int[]))
        GROUP BY other.paper_id ORDER BY score DESC LIMIT 100`,
      [userId, exclude],
    );
    for (const r of cfRows) {
      cf.set(r.id, toNum(r.score));
      rows.push({ id: r.id, src: 'collab' });
    }
  }
  const src = new Map<number, string>();
  for (const r of rows) if (!src.has(r.id)) src.set(r.id, r.src);
  return { src, cf };
}

function similarity(a: PaperFeat, b: PaperFeat): number {
  let s = cosine(a.terms, b.terms, a.tnorm, b.tnorm);
  if (a.emb && b.emb) s += 0.5 * Math.max(0, dotVec(a.emb, b.emb) - 0.3);
  if (a.topics[0] && a.topics[0] === b.topics[0]) s += 0.12;
  if (a.authors.length && b.authors.some((x) => a.authors.includes(x))) s += 0.4;
  return s;
}

export type FeedResult = { items: PaperCard[]; empty: boolean; debug?: { id: number; src: string; z: number; zn: number; x: number[] }[] };

export async function rankFeed(user: SessionUser, opts: { exclude: number[]; recent: number[]; limit: number; debug?: boolean }): Promise<FeedResult> {
  const m = await loadModel(user.id, user.settings);
  const global = await loadGlobal();
  const ctx0 = await buildContext(m, { sample: true });
  const { src, cf } = await candidates(user.id, m, ctx0, opts.exclude);
  ctx0.cf = cf;
  const ids = [...src.keys()];
  const feats = await loadPaperFeats([...ids, ...opts.recent.slice(-6)]);
  const muteAuthors = ctx0.muteAuthors;
  const w = weights(m, global);
  // Exploration adapts to engagement: a reader who keeps skipping gets wider,
  // more varied batches until something lands; one who is engaged gets focus.
  const eng = m.eng ?? 0.25;
  // (Tuned by simulation: readers with hidden niche tastes, see README.)
  const searching = m.pos.length < 2 || eng < 0.12;
  const sigma = (0.35 / Math.sqrt(1 + m.n / 60) + 0.08) * (eng < 0.12 ? 1.8 : 1);

  const scored: Scored[] = [];
  for (const id of ids) {
    const f = feats.get(id);
    if (!f) continue;
    if (muteAuthors.size && f.authors.some((a) => muteAuthors.has(a.toLowerCase()))) continue;
    const { x, d } = featurize(f, ctx0);
    const z = dotW(w, x);
    scored.push({ f, src: src.get(id)!, z, zn: z + gaussian() * sigma, x, d });
  }
  if (!scored.length) return { items: [], empty: true };

  // Diversity: maximal marginal relevance against what's chosen and what the
  // reader just saw.
  scored.sort((a, b) => b.zn - a.zn);
  const pool = scored.slice(0, 140);
  const recentF = opts.recent.slice(-6).map((id) => feats.get(id)).filter((f): f is PaperFeat => Boolean(f));
  const chosen: Scored[] = [];
  const lambda = searching ? 1.6 : 0.9;
  // Saturation: one loved paper, or one topic, shouldn't take over a batch.
  const perAnchor = new Map<number, number>();
  const perTopic = new Map<string, number>();
  const anchorOf = (c: Scored) => (c.d.nearPosId && (c.d.nearStrength ?? 0) >= 0.45 ? c.d.nearPosId : 0);
  for (const r of recentF) if (r.topics[0]) perTopic.set(r.topics[0], (perTopic.get(r.topics[0]) ?? 0) + 0.5);
  while (chosen.length < opts.limit && pool.length) {
    let bi = 0;
    let bv = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      const c = pool[i];
      let maxSim = 0;
      for (const s of chosen) maxSim = Math.max(maxSim, similarity(c.f, s.f));
      for (const r of recentF) maxSim = Math.max(maxSim, similarity(c.f, r) * 0.8);
      const anchor = anchorOf(c);
      const sameAnchor = anchor ? perAnchor.get(anchor) ?? 0 : 0;
      const sameTopic = Math.max(0, (perTopic.get(c.f.topics[0] ?? '') ?? 0) - 2);
      const v = c.zn - lambda * maxSim - 0.3 * sameAnchor - 0.15 * sameTopic;
      if (v > bv) [bv, bi] = [v, i];
    }
    const pick = pool.splice(bi, 1)[0];
    chosen.push(pick);
    const anchor = anchorOf(pick);
    if (anchor) perAnchor.set(anchor, (perAnchor.get(anchor) ?? 0) + 1);
    if (pick.f.topics[0]) perTopic.set(pick.f.topics[0], (perTopic.get(pick.f.topics[0]) ?? 0) + 1);
  }

  // Exploration: keep a paper or two from outside the usual topics in a
  // batch, provided they aren't hopeless for this reader.
  const slots = opts.limit >= 6 ? (eng < 0.12 ? 2 : 1) - chosen.filter((c) => c.src === 'explore').length : 0;
  if (slots > 0) {
    const floor = Math.min(...chosen.map((c) => c.z)) - 2.5;
    const explore = scored.filter((s) => s.src === 'explore' && s.z > floor && !chosen.includes(s)).sort((a, b) => b.zn - a.zn).slice(0, slots);
    explore.forEach((e, i) => chosen.splice(Math.min(i === 0 ? 4 : 7, chosen.length - 1), 1, e));
  }

  const cards = await getCards(chosen.map((c) => c.f.id), user.id);
  const titles = await refTitles(chosen, ctx0);
  const byId = new Map(chosen.map((c) => [c.f.id, c]));
  const used = new Map<string, number>();
  for (const card of cards) {
    const c = byId.get(card.id)!;
    Object.assign(card, explain(card, c, w, m, titles, used));
  }
  const debug = opts.debug ? scored.map((c) => ({ id: c.f.id, src: c.src, z: c.z, zn: c.zn, x: c.x })) : undefined;
  return { items: cards, empty: false, debug };
}

async function refTitles(chosen: Scored[], ctx: Context): Promise<Map<number, string>> {
  const ids = [...new Set(chosen.map((c) => c.d.nearPosId).filter((x): x is number => Boolean(x)))];
  if (!ids.length) return new Map();
  const rows = await query<{ id: number; title: string }>(`SELECT id, title FROM papers WHERE id = ANY($1::int[])`, [ids]);
  void ctx;
  return new Map(rows.map((r) => [r.id, r.title]));
}

const KIND_SHORT: Record<number, string> = { 1: 'one you saved', 2: 'one you opened', 3: 'one you read closely', 4: 'your pick' };
const KIND_VERB: Record<number, string> = { 1: 'saved', 2: 'opened', 3: 'read closely', 4: 'picked when you joined' };

function signalsText(card: PaperCard): string {
  const parts: string[] = [];
  if (card.hf >= 3) parts.push(`${card.hf} upvotes on Hugging Face`);
  if (card.hn >= 5) parts.push(`${card.hn} points on Hacker News`);
  if (card.saves >= 2) parts.push(`saved by ${card.saves} readers here`);
  if (card.citations >= 3) parts.push(`${card.citations} citations already`);
  return parts.slice(0, 2).join(', ');
}

function explain(
  card: PaperCard,
  c: Scored,
  w: number[],
  m: UserModel,
  titles: Map<number, string>,
  used: Map<string, number>,
): Pick<PaperCard, 'reason' | 'reasonRef'> {
  const contrib = c.x.map((x, k) => x * w[k]);
  let labels: Map<string, string> | null = null;
  const label = (stem: string | undefined) => {
    if (!stem) return null;
    if (m.lbl[stem]) return m.lbl[stem];
    labels ??= surfaceLabels(`${card.title}. ${card.abstract}`);
    return labels.get(stem) ?? null;
  };
  const topic = c.d.topic ? topicLabel(c.d.topic) : card.topics[0] ? topicLabel(card.topics[0]) : null;
  const options: { v: number; reason: string; ref?: { id: number; title: string } }[] = [];

  if (c.src === 'explore' && c.x[5] < 0.2 && topic) {
    options.push({ v: 99, reason: `A step outside your usual reading, into ${topic.toLowerCase()}.` });
  }
  if (c.d.nearPosId && titles.has(c.d.nearPosId) && (c.d.nearStrength ?? 0) >= 0.45) {
    options.push({
      v: contrib[3] + Math.max(0, contrib[14]) + 0.3,
      reason: `Close to a paper you ${KIND_VERB[c.d.nearPosKind ?? 3] ?? 'read'}:`,
      ref: { id: c.d.nearPosId, title: texToPlain(titles.get(c.d.nearPosId)!) },
    });
  }
  const lt = label(c.d.topTerm);
  if (lt && c.x[1] > 0.25) options.push({ v: contrib[1], reason: `On ${lt}, a thread running through your reading.` });
  const st = label(c.d.topTermShort);
  if (st && c.x[2] > 0.25) options.push({ v: contrib[2] + 0.2, reason: `Follows on from your reading about ${st} today.` });
  if (c.d.author && c.x[6] > 0.2) options.push({ v: contrib[6] + 0.2, reason: `New work by ${c.d.author}, whose papers you return to.` });
  if (c.d.keyword && c.x[7] > 0) options.push({ v: contrib[7] + 0.1, reason: `Matches your keyword “${m.lbl[c.d.keyword] ?? label(c.d.keyword) ?? c.d.keyword}”.` });
  const sig = signalsText(card);
  if (sig && c.x[9] > 0.3) options.push({ v: contrib[9] + 0.15, reason: `Drawing attention: ${sig}.` });
  if (c.x[11] > 0.2) options.push({ v: contrib[11], reason: 'Saved by readers whose shelves overlap with yours.' });
  if (c.x[15] > 0.8) options.push({ v: contrib[15], reason: 'Close to the centre of what you’ve been reading.' });
  if (topic && c.x[5] > 0.2) options.push({ v: contrib[5], reason: `From ${topic.toLowerCase()}, one of your topics.` });
  if (topic && c.x[8] > 0.6) options.push({ v: contrib[8] * 0.8, reason: `Just out in ${topic.toLowerCase()}.` });
  // The same footnote three times in a row reads like a machine; prefer a
  // reason not yet given in this batch when it is nearly as strong.
  const key = (o: { reason: string; ref?: { id: number } }) => o.reason + (o.ref?.id ?? '');
  options.sort((a, b) => b.v - 0.6 * (used.get(key(b)) ?? 0) - (a.v - 0.6 * (used.get(key(a)) ?? 0)));
  const best = options[0];
  if (!best) return { reason: topic ? `From ${topic.toLowerCase()}.` : undefined };
  used.set(key(best), (used.get(key(best)) ?? 0) + 1);
  if (best.ref && (used.get(key(best)) ?? 0) > 1) {
    // Same anchor again: say it more briefly.
    return { reason: `Also close to ${KIND_SHORT[c.d.nearPosKind ?? 3] ?? 'a paper you read'}:`, reasonRef: best.ref };
  }
  return { reason: best.reason, reasonRef: best.ref };
}

/** Personal relevance in [0, 1] for arbitrary papers (used by Trending). */
export async function personalScores(user: SessionUser, ids: number[]): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  if (!ids.length) return out;
  const m = await loadModel(user.id, user.settings);
  const global = await loadGlobal();
  const ctx = await buildContext(m, { sample: false });
  const feats = await loadPaperFeats(ids);
  const w = weights(m, global);
  // Trending is ranked separately, so leave trend/popularity out here.
  const wp = w.map((v, k) => (k === 9 || k === 10 ? 0 : v));
  for (const [id, f] of feats) {
    const { x } = featurize(f, ctx);
    out.set(id, 1 / (1 + Math.exp(-dotW(wp, x))));
  }
  return out;
}
