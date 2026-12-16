/** Read-side queries that turn paper ids into display cards. */
import { safeHttpUrl } from './url';
import { asJson, query, queryOne, toDate, toNum } from './db';
import { texToHtml } from './tex';
import { FIELD_BY_ID, TOPIC_BY_ID, topicsOfField } from './taxonomy';

export type PaperCard = {
  id: number;
  title: string;
  abstract: string;
  /** Typeset versions, present only when the text contains TeX. */
  titleHtml?: string | null;
  abstractHtml?: string | null;
  authors: string[];
  authorCount: number;
  publishedAt: string;
  source: string;
  venue: string | null;
  topics: string[];
  url: string;
  pdfUrl: string | null;
  doi: string | null;
  arxivId: string | null;
  hf: number;
  hn: number;
  hnc: number;
  saves: number;
  citations: number;
  trend: number;
  saved: boolean;
  reason?: string;
  reasonRef?: { id: number; title: string };
};

type CardRow = {
  id: number; title: string; abstract: string; authors: string[]; author_count: number; published_at: unknown; source: string;
  venue: string | null; topics: string[]; url: string; pdf_url: string | null; doi: string | null; arxiv_id: string | null;
  hf_upvotes: number; hn_points: number; hn_comments: number; saves: number; citations: number; trend_score: number; saved: boolean;
};

export const CARD_COLUMNS = `p.id, p.title, p.abstract, p.authors[1:16] AS authors, p.author_count, p.published_at, p.source, p.venue,
  p.topics, p.url, p.pdf_url, p.doi, p.arxiv_id, p.hf_upvotes, p.hn_points, p.hn_comments, p.saves, p.citations, p.trend_score`;

export function rowToCard(r: CardRow): PaperCard {
  return {
    id: r.id,
    title: r.title,
    abstract: r.abstract,
    titleHtml: texToHtml(r.title),
    abstractHtml: texToHtml(r.abstract),
    authors: r.authors ?? [],
    authorCount: toNum(r.author_count),
    publishedAt: toDate(r.published_at).toISOString(),
    source: r.source,
    venue: r.venue,
    topics: r.topics ?? [],
    url: safeHttpUrl(r.url) ?? (r.doi ? `https://doi.org/${r.doi}` : `/paper/${r.id}`),
    pdfUrl: safeHttpUrl(r.pdf_url),
    doi: r.doi,
    arxivId: r.arxiv_id,
    hf: toNum(r.hf_upvotes),
    hn: toNum(r.hn_points),
    hnc: toNum(r.hn_comments),
    // Small counts could single out one other reader's library, so they aren't shown.
    saves: toNum(r.saves) >= 3 ? toNum(r.saves) : 0,
    citations: toNum(r.citations),
    trend: toNum(r.trend_score),
    saved: Boolean(r.saved),
  };
}

/** Cards for the given ids, in the given order. */
export async function getCards(ids: number[], userId: number | null): Promise<PaperCard[]> {
  if (!ids.length) return [];
  const rows = await query<CardRow>(
    `SELECT ${CARD_COLUMNS},
            ${userId ? 'EXISTS (SELECT 1 FROM saves s WHERE s.user_id = $2 AND s.paper_id = p.id)' : 'false'} AS saved
       FROM papers p WHERE p.id = ANY($1::int[])`,
    userId ? [ids, userId] : [ids],
  );
  const byId = new Map(rows.map((r) => [r.id, rowToCard(r)]));
  return ids.map((id) => byId.get(id)).filter((c): c is PaperCard => Boolean(c));
}

export type PaperDetail = PaperCard & {
  note: string | null;
  isRead: boolean;
  collections: number[];
  dismissed: boolean;
  rawCategories: string[];
};

export async function getPaper(id: number, userId: number | null): Promise<PaperDetail | null> {
  const r = await queryOne<CardRow & { note: string | null; is_read: boolean | null; collections: number[] | null; dismissed: boolean; raw_categories: string[] }>(
    `SELECT ${CARD_COLUMNS}, p.raw_categories,
            (s.user_id IS NOT NULL) AS saved, s.note, s.is_read,
            (SELECT array_agg(ci.collection_id) FROM collection_items ci WHERE ci.user_id = $2 AND ci.paper_id = p.id) AS collections,
            coalesce((SELECT (i.flags & 32) <> 0 FROM impressions i WHERE i.user_id = $2 AND i.paper_id = p.id), false) AS dismissed
       FROM papers p
       LEFT JOIN saves s ON s.paper_id = p.id AND s.user_id = $2
      WHERE p.id = $1`,
    [id, userId ?? 0],
  );
  if (!r) return null;
  return {
    ...rowToCard(r),
    note: r.note,
    isRead: Boolean(r.is_read),
    collections: (r.collections ?? []).map(Number),
    dismissed: Boolean(r.dismissed),
    rawCategories: r.raw_categories ?? [],
  };
}

/** Papers that share the most distinctive terms, plus papers co-saved by readers. */
export async function relatedPapers(id: number, userId: number | null, limit = 6): Promise<PaperCard[]> {
  const base = await queryOne<{ term_keys: string[] }>(`SELECT term_keys FROM papers WHERE id = $1`, [id]);
  if (!base) return [];
  const keys = (base.term_keys ?? []).slice(0, 14);
  const rows = await query<{ id: number }>(
    `SELECT id FROM (
       SELECT p.id, (SELECT count(*) FROM unnest(p.term_keys) k WHERE k = ANY($2::text[]))::float8 AS score
         FROM papers p
        WHERE p.term_keys && $2::text[] AND p.id <> $1
        ORDER BY score DESC, p.published_at DESC LIMIT 40
     ) t
     UNION
     SELECT o.paper_id FROM impressions a
       JOIN impressions o ON o.user_id = a.user_id AND o.paper_id <> a.paper_id AND (o.flags & 16) <> 0
      WHERE a.paper_id = $1 AND (a.flags & 16) <> 0 AND a.user_id <> $3
      GROUP BY o.paper_id HAVING count(DISTINCT a.user_id) >= 3`,
    [id, keys, userId ?? 0],
  );
  const ids = rows.map((r) => r.id);
  if (!ids.length) return [];
  // Re-rank by overlap with a little preference for newer work.
  const cards = await getCards(ids, userId);
  const keySet = new Set(keys);
  const termRows = await query<{ id: number; term_keys: string[] }>(`SELECT id, term_keys FROM papers WHERE id = ANY($1::int[])`, [ids]);
  const overlap = new Map(termRows.map((t) => [t.id, (t.term_keys ?? []).filter((k) => keySet.has(k)).length]));
  return cards
    .map((c) => ({ c, s: (overlap.get(c.id) ?? 0) + Math.exp(-(Date.now() - Date.parse(c.publishedAt)) / (86400_000 * 60)) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.c);
}

export async function paperSparkline(ids: number[]): Promise<Map<number, number[]>> {
  const out = new Map<number, number[]>();
  if (!ids.length) return out;
  const rows = await query<{ paper_id: number; pts: unknown }>(
    `SELECT paper_id, json_agg(attention ORDER BY taken_at) AS pts
       FROM (
         SELECT DISTINCT ON (paper_id, date_trunc('day', taken_at) + (extract(hour FROM taken_at)::int / 6) * interval '6 hours')
                paper_id, taken_at, attention
           FROM paper_snapshots
          WHERE paper_id = ANY($1::int[]) AND taken_at > now() - interval '10 days'
          ORDER BY paper_id, date_trunc('day', taken_at) + (extract(hour FROM taken_at)::int / 6) * interval '6 hours', taken_at DESC
       ) s GROUP BY paper_id`,
    [ids],
  );
  for (const r of rows) out.set(r.paper_id, asJson<number[]>(r.pts, []).map(Number));
  return out;
}

export type SearchOptions = { limit?: number; offset?: number; field?: string; topic?: string; sort?: 'best' | 'new' };

/**
 * Search titles, abstracts and author names, or browse a field or topic.
 * Without a query, a field or topic lists its papers newest first.
 */
export async function searchPapers(q: string, userId: number | null, opts: SearchOptions = {}): Promise<{ cards: PaperCard[]; total: number }> {
  const text = q.trim().slice(0, 200);
  const limit = Math.min(Math.max(1, opts.limit ?? 30), 100);
  const offset = Math.min(Math.max(0, opts.offset ?? 0), 3000);
  const scope =
    opts.topic && TOPIC_BY_ID.has(opts.topic)
      ? [opts.topic]
      : opts.field && FIELD_BY_ID.has(opts.field)
        ? topicsOfField(opts.field).map((t) => t.id)
        : null;
  if (!text && !scope) return { cards: [], total: 0 };
  if (!text) {
    const rows = await query<{ id: number; total: number }>(
      `SELECT id, count(*) OVER ()::int AS total FROM papers WHERE topics && $1::text[]
        ORDER BY published_at DESC, id DESC LIMIT $2 OFFSET $3`,
      [scope, limit, offset],
    );
    return { cards: await getCards(rows.map((r) => r.id), userId), total: toNum(rows[0]?.total) };
  }
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await query<{ id: number; total: number }>(
    `WITH q AS (SELECT websearch_to_tsquery('english', $1) AS tsq),
     hits AS (
       (SELECT p.id FROM papers p, q WHERE to_tsvector('english', p.title || ' ' || p.abstract) @@ q.tsq LIMIT 3000)
       UNION
       (SELECT p.id FROM papers p WHERE p.title ILIKE $4 LIMIT 300)
       UNION
       (SELECT p.id FROM papers p WHERE length($1) >= 4 AND EXISTS (SELECT 1 FROM unnest(p.authors) a WHERE a ILIKE $4) LIMIT 300)
       UNION
       (SELECT p.id FROM papers p WHERE p.arxiv_id = $1 OR lower(p.doi) = lower($1))
     ),
     scoped AS (
       SELECT h.id FROM hits h JOIN papers p ON p.id = h.id WHERE $5::text[] IS NULL OR p.topics && $5::text[]
     )
     SELECT p.id, (SELECT count(*) FROM scoped)::int AS total
       FROM papers p JOIN scoped ON scoped.id = p.id, q
      ORDER BY CASE WHEN $6 = 'new' THEN extract(epoch FROM p.published_at)::float8 ELSE
                 ts_rank_cd(to_tsvector('english', p.title || ' ' || p.abstract), q.tsq, 32)
                   * (1 + 0.6 * exp(-extract(epoch FROM (now() - p.published_at)) / (86400 * 30)))
                 + CASE WHEN p.title ILIKE $4 THEN 0.5 ELSE 0 END
                 + CASE WHEN length($1) >= 4 AND EXISTS (SELECT 1 FROM unnest(p.authors) a WHERE a ILIKE $4) THEN 0.6 ELSE 0 END
                 + CASE WHEN p.arxiv_id = $1 OR lower(p.doi) = lower($1) THEN 5 ELSE 0 END
               END DESC, p.id DESC
      LIMIT $2 OFFSET $3`,
    [text, limit, offset, like, scope, opts.sort === 'new' ? 'new' : 'best'],
  );
  return { cards: await getCards(rows.map((r) => r.id), userId), total: toNum(rows[0]?.total) };
}

/** Papers per topic, for the archive directory. */
export async function topicCounts(): Promise<Map<string, number>> {
  const rows = await query<{ t: string; n: number }>(`SELECT t, count(*)::int AS n FROM papers, unnest(topics) t GROUP BY t`, []);
  return new Map(rows.map((r) => [r.t, toNum(r.n)]));
}
