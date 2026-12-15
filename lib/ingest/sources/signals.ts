import { cleanText } from '../../text';
import { classifyText } from '../../taxonomy';
import { getJson } from '../http';
import type { RawPaper } from '../types';
import { daysAgo, isoDay } from '../types';

/**
 * Attention signals from outside Omnipaper:
 *  - Hugging Face Daily Papers upvotes (curated, mostly ML)
 *  - Hacker News stories linking to arXiv / bioRxiv / medRxiv
 */
export type Signal = { arxiv?: string; doi?: string; hf?: number; hn?: number; hnc?: number };

type HfDaily = {
  paper?: {
    id?: string;
    title?: string;
    summary?: string;
    upvotes?: number;
    publishedAt?: string;
    authors?: { name?: string }[];
  };
  numComments?: number;
};

export async function fetchHuggingFace(timeoutMs: number): Promise<{ signals: Signal[]; papers: RawPaper[] }> {
  const urls = [
    'https://huggingface.co/api/daily_papers?limit=100',
    ...[1, 2, 3].map((d) => `https://huggingface.co/api/daily_papers?date=${isoDay(daysAgo(d))}&limit=100`),
  ];
  const settled = await Promise.allSettled(urls.map((u) => getJson<HfDaily[]>(u, timeoutMs)));
  const byId = new Map<string, { s: Signal; p: RawPaper | null }>();
  for (const r of settled) {
    if (r.status !== 'fulfilled' || !Array.isArray(r.value)) continue;
    for (const item of r.value) {
      const p = item.paper;
      const id = p?.id?.trim();
      if (!id || !/^\d{4}\.\d{4,5}$/.test(id)) continue;
      const prev = byId.get(id);
      const upvotes = Math.max(p?.upvotes ?? 0, prev?.s.hf ?? 0);
      const title = cleanText(p?.title);
      const abstract = cleanText(p?.summary);
      const raw: RawPaper | null =
        title && abstract.length > 80
          ? {
              key: `arxiv:${id}`,
              source: 'arxiv',
              title,
              abstract,
              authors: (p?.authors ?? []).map((a) => cleanText(a.name)).filter(Boolean),
              publishedAt: p?.publishedAt ? new Date(p.publishedAt) : new Date(),
              topics: classifyText(title, abstract, ['cs']),
              rawCategories: [],
              arxivId: id,
              url: `https://arxiv.org/abs/${id}`,
              pdfUrl: `https://arxiv.org/pdf/${id}`,
              hfUpvotes: upvotes,
            }
          : null;
      byId.set(id, { s: { arxiv: id, hf: upvotes }, p: prev?.p ?? raw });
    }
  }
  return { signals: [...byId.values()].map((v) => v.s), papers: [...byId.values()].map((v) => v.p).filter((p): p is RawPaper => p !== null) };
}

type HnHit = { objectID?: string; url?: string | null; points?: number | null; num_comments?: number | null };

const ARXIV_RE = /arxiv\.org\/(?:abs|pdf|html)\/((?:\d{4}\.\d{4,5})|(?:[a-z-]+(?:\.[A-Z]{2})?\/\d{7}))/i;
const RXIV_RE = /(?:bio|med)rxiv\.org\/content\/(10\.\d{4,9}\/\d{4}\.\d{2}\.\d{2}\.\d+)/i;

export async function fetchHackerNews(timeoutMs: number): Promise<Signal[]> {
  const since = Math.floor(daysAgo(10).getTime() / 1000);
  const recent = Math.floor(daysAgo(2).getTime() / 1000);
  const base = 'https://hn.algolia.com/api/v1';
  const urls = [
    `${base}/search?query=arxiv.org&restrictSearchableAttributes=url&tags=story&numericFilters=created_at_i>${since},points>2&hitsPerPage=300`,
    `${base}/search_by_date?query=arxiv.org&restrictSearchableAttributes=url&tags=story&numericFilters=created_at_i>${recent}&hitsPerPage=200`,
    `${base}/search?query=biorxiv.org&restrictSearchableAttributes=url&tags=story&numericFilters=created_at_i>${since}&hitsPerPage=100`,
    `${base}/search?query=medrxiv.org&restrictSearchableAttributes=url&tags=story&numericFilters=created_at_i>${since}&hitsPerPage=100`,
  ];
  const settled = await Promise.allSettled(urls.map((u) => getJson<{ hits?: HnHit[] }>(u, timeoutMs)));
  const agg = new Map<string, Signal>();
  const seenStory = new Set<string>();
  for (const r of settled) {
    if (r.status !== 'fulfilled') continue;
    for (const h of r.value.hits ?? []) {
      const url = h.url || '';
      const storyKey = h.objectID || url;
      if (seenStory.has(storyKey)) continue;
      seenStory.add(storyKey);
      let key: string | null = null;
      let sig: Signal | null = null;
      const a = ARXIV_RE.exec(url);
      if (a) {
        key = `a:${a[1]}`;
        sig = agg.get(key) ?? { arxiv: a[1], hn: 0, hnc: 0 };
      } else {
        const d = RXIV_RE.exec(url);
        if (d) {
          key = `d:${d[1].toLowerCase()}`;
          sig = agg.get(key) ?? { doi: d[1], hn: 0, hnc: 0 };
        }
      }
      if (!key || !sig) continue;
      sig.hn = (sig.hn ?? 0) + Math.max(0, h.points ?? 0);
      sig.hnc = (sig.hnc ?? 0) + Math.max(0, h.num_comments ?? 0);
      agg.set(key, sig);
    }
  }
  return [...agg.values()];
}
