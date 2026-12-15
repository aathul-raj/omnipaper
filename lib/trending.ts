import type { SessionUser } from './auth';
import { query } from './db';
import { getCards, paperSparkline, type PaperCard } from './papers';
import { personalScores } from './reco/feed';
import { loadModel } from './reco/model';
import { topicsOfField } from './taxonomy';

export type TrendView = 'yours' | 'all' | 'new';
export type TrendCard = PaperCard & { spark: number[] };

const NOT_DISMISSED = `NOT EXISTS (SELECT 1 FROM impressions i WHERE i.user_id = $1 AND i.paper_id = p.id AND (i.flags & 32) <> 0)`;

export async function trending(user: SessionUser, view: TrendView, limit = 40): Promise<TrendCard[]> {
  const m = await loadModel(user.id, user.settings);
  const myTopics = [
    ...new Set([...m.fields.flatMap((f) => topicsOfField(f).map((t) => t.id)), ...Object.entries(m.topics).filter(([, [a, b]]) => a / (a + b) > 0.55).map(([t]) => t)]),
  ].filter((t) => !m.muteTopics.includes(t));

  let ids: number[] = [];
  if (view === 'all') {
    const rows = await query<{ id: number }>(
      `SELECT p.id FROM papers p
        WHERE p.published_at > now() - interval '30 days' AND p.trend_score > 0 AND ${NOT_DISMISSED}
        ORDER BY p.trend_score DESC LIMIT $2`,
      [user.id, limit],
    );
    ids = rows.map((r) => r.id);
    if (ids.length < limit) {
      const more = await query<{ id: number }>(
        `SELECT p.id FROM papers p
          WHERE p.published_at > now() - interval '30 days' AND NOT (p.id = ANY($2::int[])) AND ${NOT_DISMISSED}
          ORDER BY p.attention DESC, p.published_at DESC LIMIT $3`,
        [user.id, ids, limit - ids.length],
      );
      ids.push(...more.map((r) => r.id));
    }
  } else {
    const pool =
      view === 'yours'
        ? await query<{ id: number; trend: number; att: number }>(
            `(SELECT p.id, p.trend_score AS trend, p.attention AS att FROM papers p
               WHERE p.published_at > now() - interval '30 days' AND p.trend_score > 0 AND ${NOT_DISMISSED}
               ORDER BY p.trend_score DESC LIMIT 400)
             UNION
             (SELECT p.id, p.trend_score, p.attention FROM papers p
               WHERE p.topics && $2::text[] AND p.published_at > now() - interval '14 days' AND p.attention > 0 AND ${NOT_DISMISSED}
               ORDER BY p.attention DESC LIMIT 200)`,
            [user.id, myTopics],
          )
        : await query<{ id: number; trend: number; att: number }>(
            `SELECT p.id, p.trend_score AS trend, p.attention AS att FROM papers p
              WHERE p.published_at > now() - interval '3 days'
                AND (cardinality($2::text[]) = 0 OR p.topics && $2::text[]) AND ${NOT_DISMISSED}
              ORDER BY p.published_at DESC LIMIT 600`,
            [user.id, myTopics],
          );
    const rel = await personalScores(user, pool.map((p) => p.id));
    const ranked = pool
      .map((p) => {
        const r = rel.get(p.id) ?? 0;
        const t = 1 - Math.exp(-Number(p.trend) / 8);
        const early = 1 - Math.exp(-Number(p.att) / 6);
        const score = view === 'yours' ? 0.5 * t + 0.5 * r : 0.75 * r + 0.25 * early;
        return { id: p.id, score, r };
      })
      .filter((p) => (view === 'yours' ? p.r > 0.25 : true))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
    ids = ranked.map((r) => r.id);
  }
  const [cards, sparks] = await Promise.all([getCards(ids, user.id), paperSparkline(ids)]);
  return cards.map((c) => ({ ...c, spark: sparks.get(c.id) ?? [] }));
}
