import { query, queryOne, toNum } from '../db';
import { embedNew } from '../reco/semantic';
import { analyze, idfFrom, normalizeTitle, termVector } from '../text';
import { safeHttpUrl } from '../url';
import type { RawPaper } from './types';

/**
 * Inserts new papers and merges duplicates. A paper is the same as an
 * existing one if it shares the canonical key, DOI, arXiv id or (for long
 * enough titles) the normalized title. New papers get TF-IDF term vectors
 * computed against corpus document frequencies, which are updated as we go.
 */

const SOURCE_RANK: Record<string, number> = { arxiv: 0, biorxiv: 1, medrxiv: 1, osf: 2, europepmc: 3, openalex: 4 };

function sanitize(p: RawPaper): RawPaper | null {
  const title = p.title.slice(0, 500).trim();
  const abstract = p.abstract.slice(0, 6000).trim();
  if (title.length < 8 || abstract.length < 80) return null;
  let published = p.publishedAt;
  if (Number.isNaN(published.getTime()) || published.getTime() > Date.now() + 86400_000) published = new Date();
  const doi = p.doi ? p.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').slice(0, 200) : null;
  const url = safeHttpUrl(p.url) ?? (doi ? `https://doi.org/${doi}` : null);
  if (!url) return null;
  return {
    ...p,
    url,
    pdfUrl: safeHttpUrl(p.pdfUrl),
    title,
    abstract,
    authors: p.authors.map((a) => a.slice(0, 120)).filter(Boolean).slice(0, 60),
    publishedAt: published,
    doi,
    topics: [...new Set(p.topics)].slice(0, 4),
  };
}

export async function upsertPapers(input: RawPaper[]): Promise<number> {
  let inserted = 0;
  for (let i = 0; i < input.length; i += 120) inserted += await upsertBatch(input.slice(i, i + 120));
  return inserted;
}

async function upsertBatch(input: RawPaper[]): Promise<number> {
  // 1) Clean, then dedupe within the batch.
  const batch: (RawPaper & { titleNorm: string })[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const p = sanitize(raw);
    if (!p) continue;
    const titleNorm = normalizeTitle(p.title);
    const ids = [p.key, p.doi && `doi:${p.doi.toLowerCase()}`, p.arxivId && `ax:${p.arxivId}`, titleNorm.length >= 25 && `t:${titleNorm}`].filter(
      Boolean,
    ) as string[];
    if (ids.some((x) => seen.has(x))) continue;
    ids.forEach((x) => seen.add(x));
    batch.push({ ...p, titleNorm });
  }
  if (!batch.length) return 0;

  // 2) Find papers we already have.
  const existing = await query<{ id: number; key: string; doi: string | null; arxiv_id: string | null; title_norm: string; source: string }>(
    `SELECT id, key, lower(doi) AS doi, arxiv_id, title_norm, source FROM papers
      WHERE key = ANY($1::text[]) OR lower(doi) = ANY($2::text[]) OR arxiv_id = ANY($3::text[]) OR title_norm = ANY($4::text[])`,
    [
      batch.map((p) => p.key),
      batch.map((p) => p.doi?.toLowerCase()).filter(Boolean),
      batch.map((p) => p.arxivId).filter(Boolean),
      batch.map((p) => p.titleNorm).filter((t) => t.length >= 25),
    ],
  );
  const byKey = new Map<string, (typeof existing)[number]>();
  for (const e of existing) {
    byKey.set(e.key, e);
    if (e.doi) byKey.set(`doi:${e.doi}`, e);
    if (e.arxiv_id) byKey.set(`ax:${e.arxiv_id}`, e);
    if (e.title_norm.length >= 25) byKey.set(`t:${e.title_norm}`, e);
  }
  const fresh: typeof batch = [];
  const merges: { id: number; doi: string | null; pdf: string | null; venue: string | null; cit: number; hf: number; hn: number; hnc: number }[] = [];
  for (const p of batch) {
    const match =
      byKey.get(p.key) ||
      (p.doi && byKey.get(`doi:${p.doi.toLowerCase()}`)) ||
      (p.arxivId && byKey.get(`ax:${p.arxivId}`)) ||
      (p.titleNorm.length >= 25 && byKey.get(`t:${p.titleNorm}`));
    if (match) {
      merges.push({
        id: match.id,
        doi: p.doi ?? null,
        pdf: p.pdfUrl ?? null,
        // A journal version of a preprint lends its venue to the preprint.
        venue: (SOURCE_RANK[p.source] ?? 9) > (SOURCE_RANK[match.source] ?? 9) ? p.venue ?? null : null,
        cit: p.citations ?? 0,
        hf: p.hfUpvotes ?? 0,
        hn: p.hnPoints ?? 0,
        hnc: p.hnComments ?? 0,
      });
    } else {
      fresh.push(p);
    }
  }

  if (merges.length) {
    await query(
      `UPDATE papers p SET
          doi = coalesce(p.doi, x.doi),
          pdf_url = coalesce(p.pdf_url, x.pdf),
          venue = CASE WHEN x.venue IS NOT NULL AND (p.venue IS NULL OR p.source IN ('arxiv','biorxiv','medrxiv','osf')) THEN x.venue ELSE p.venue END,
          citations = greatest(p.citations, x.cit),
          hf_upvotes = greatest(p.hf_upvotes, x.hf),
          hn_points = greatest(p.hn_points, x.hn),
          hn_comments = greatest(p.hn_comments, x.hnc),
          updated_at = now()
        FROM jsonb_to_recordset($1::jsonb) AS x(id int, doi text, pdf text, venue text, cit int, hf int, hn int, hnc int)
       WHERE p.id = x.id`,
      [JSON.stringify(merges)],
    );
  }
  if (!fresh.length) return 0;

  // 3) Update document frequencies with this batch, then weight terms.
  const analyzed = fresh.map((p) => analyze(p.title, p.abstract));
  const dfDelta = new Map<string, number>();
  for (const a of analyzed) for (const u of a.unigrams) dfDelta.set(u, (dfDelta.get(u) ?? 0) + 1);
  const terms = [...dfDelta.keys()];
  const dfRows = await query<{ term: string; df: number }>(
    `INSERT INTO term_stats (term, df)
       SELECT t, c FROM unnest($1::text[], $2::int[]) AS x(t, c)
     ON CONFLICT (term) DO UPDATE SET df = term_stats.df + EXCLUDED.df
     RETURNING term, df`,
    [terms, terms.map((t) => dfDelta.get(t)!)],
  );
  const df = new Map(dfRows.map((r) => [r.term, toNum(r.df)]));
  const corpus = await queryOne<{ docs: number }>(
    `INSERT INTO app_state (key, value) VALUES ('corpus', jsonb_build_object('docs', $1::int))
     ON CONFLICT (key) DO UPDATE SET value = jsonb_build_object('docs', coalesce((app_state.value->>'docs')::int, 0) + $1::int), updated_at = now()
     RETURNING (value->>'docs')::int AS docs`,
    [fresh.length],
  );
  const n = Math.max(toNum(corpus?.docs), fresh.length);
  const idf = (t: string) => idfFrom(df.get(t) ?? 1, n);

  const rows = fresh.map((p, i) => {
    const { terms: vec, keys } = termVector(analyzed[i], idf);
    return {
      key: p.key,
      source: p.source,
      title: p.title,
      title_norm: p.titleNorm,
      abstract: p.abstract,
      authors: p.authors,
      author_count: p.authors.length,
      published_at: p.publishedAt.toISOString(),
      topics: p.topics,
      raw_categories: p.rawCategories.slice(0, 12),
      venue: p.venue ?? null,
      doi: p.doi ?? null,
      arxiv_id: p.arxivId ?? null,
      url: p.url,
      pdf_url: p.pdfUrl ?? null,
      terms: vec,
      term_keys: keys,
      hf_upvotes: p.hfUpvotes ?? 0,
      hn_points: p.hnPoints ?? 0,
      hn_comments: p.hnComments ?? 0,
      citations: p.citations ?? 0,
    };
  });

  const res = await query<{ id: number; key: string }>(
    `INSERT INTO papers (key, source, title, title_norm, abstract, authors, author_count, published_at, topics, raw_categories,
                         venue, doi, arxiv_id, url, pdf_url, terms, term_keys, hf_upvotes, hn_points, hn_comments, citations)
     SELECT x.key, x.source, x.title, x.title_norm, x.abstract, x.authors, x.author_count, x.published_at, x.topics, x.raw_categories,
            x.venue, x.doi, x.arxiv_id, x.url, x.pdf_url, x.terms, x.term_keys, x.hf_upvotes, x.hn_points, x.hn_comments, x.citations
       FROM jsonb_to_recordset($1::jsonb) AS x(
            key text, source text, title text, title_norm text, abstract text, authors text[], author_count int,
            published_at timestamptz, topics text[], raw_categories text[], venue text, doi text, arxiv_id text,
            url text, pdf_url text, terms jsonb, term_keys text[], hf_upvotes int, hn_points int, hn_comments int, citations int)
     ON CONFLICT (key) DO NOTHING
     RETURNING id, key`,
    [JSON.stringify(rows)],
  );
  // Place the new papers in the semantic space right away (when one exists).
  const termsByKey = new Map(rows.map((r) => [r.key, r.terms as Record<string, number>]));
  await embedNew(res.map((r) => ({ id: r.id, terms: termsByKey.get(r.key) ?? {} }))).catch(() => {});
  return res.length;
}

/** Applies external attention signals to papers we hold. */
export async function applySignals(signals: { arxiv?: string; doi?: string; hf?: number; hn?: number; hnc?: number }[]): Promise<number> {
  const ax = signals.filter((s) => s.arxiv).map((s) => ({ k: s.arxiv, hf: s.hf ?? 0, hn: s.hn ?? 0, hnc: s.hnc ?? 0 }));
  const dois = signals.filter((s) => s.doi).map((s) => ({ k: s.doi!.toLowerCase(), hf: s.hf ?? 0, hn: s.hn ?? 0, hnc: s.hnc ?? 0 }));
  let n = 0;
  const sql = (col: string) => `
    UPDATE papers p SET
      hf_upvotes = greatest(p.hf_upvotes, x.hf),
      hn_points = greatest(p.hn_points, x.hn),
      hn_comments = greatest(p.hn_comments, x.hnc),
      updated_at = now()
    FROM jsonb_to_recordset($1::jsonb) AS x(k text, hf int, hn int, hnc int)
    WHERE ${col} = x.k
    RETURNING p.id`;
  if (ax.length) n += (await query(sql('p.arxiv_id'), [JSON.stringify(ax)])).length;
  if (dois.length) n += (await query(sql('lower(p.doi)'), [JSON.stringify(dois)])).length;
  return n;
}
