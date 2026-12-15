import { XMLParser } from 'fast-xml-parser';
import { cleanText } from '../../text';
import { classifyText, topicsFromArxiv } from '../../taxonomy';
import { getText, sleep } from '../http';
import type { JobContext, JobResult, RawPaper } from '../types';
import { timeLeft } from '../types';

/**
 * arXiv. Daily announcements come from rss.arxiv.org; the Atom search API
 * (one request every three seconds, serialized) is used for lookups by id
 * and a one-off backfill.
 */
const API = 'https://export.arxiv.org/api/query';

// Busiest categories, used to backfill a few days on a fresh index.
const BACKFILL_QUERY = 'cat:cs.LG OR cat:cs.AI OR cat:cs.CL OR cat:cs.CV OR cat:stat.ML';

let lastCall = 0;

async function arxivGet(params: Record<string, string>, timeoutMs: number): Promise<string> {
  const wait = lastCall + 3100 - Date.now();
  if (wait > 0) await sleep(wait);
  lastCall = Date.now();
  const qs = new URLSearchParams(params).toString();
  return getText(`${API}?${qs}`, timeoutMs);
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) => ['entry', 'author', 'category', 'link'].includes(name),
});

type AtomEntry = {
  id?: string;
  title?: string;
  summary?: string;
  published?: string;
  author?: { name?: string }[];
  category?: { '@_term'?: string }[];
  primary_category?: { '@_term'?: string };
  doi?: string;
  journal_ref?: string;
};

export function parseArxivFeed(xml: string): { papers: RawPaper[]; total: number } {
  const doc = parser.parse(xml) as { feed?: { entry?: AtomEntry[]; totalResults?: string | number } };
  const feed = doc.feed ?? {};
  const out: RawPaper[] = [];
  for (const e of feed.entry ?? []) {
    const m = /arxiv\.org\/abs\/(.+?)(v\d+)?$/.exec(String(e.id ?? ''));
    if (!m) continue;
    const id = m[1];
    const title = cleanText(String(e.title ?? ''));
    const abstract = cleanText(String(e.summary ?? ''));
    if (!title || abstract.length < 80 || title.toLowerCase() === 'error') continue;
    const primary = e.primary_category?.['@_term'];
    const cats = [...new Set([primary, ...(e.category ?? []).map((c) => c['@_term'])].filter((c): c is string => Boolean(c)))];
    let topics = topicsFromArxiv(cats);
    if (!topics.length) topics = classifyText(title, abstract);
    const published = new Date(String(e.published ?? ''));
    out.push({
      key: `arxiv:${id}`,
      source: 'arxiv',
      title,
      abstract,
      authors: (e.author ?? []).map((a) => cleanText(String(a.name ?? ''))).filter(Boolean),
      publishedAt: Number.isNaN(published.getTime()) ? new Date() : published,
      topics,
      rawCategories: cats,
      venue: e.journal_ref ? cleanText(String(e.journal_ref)).slice(0, 200) : null,
      doi: e.doi ? String(e.doi).trim() : null,
      arxivId: id,
      url: `https://arxiv.org/abs/${id}`,
      pdfUrl: `https://arxiv.org/pdf/${id}`,
    });
  }
  return { papers: out, total: Number(feed.totalResults ?? 0) };
}

/** Fetches specific papers by arXiv id (used for papers trending elsewhere). */
export async function fetchArxivByIds(ids: string[], timeoutMs = 25000): Promise<RawPaper[]> {
  if (!ids.length) return [];
  const xml = await arxivGet({ id_list: ids.slice(0, 100).join(','), max_results: String(Math.min(ids.length, 100)) }, timeoutMs);
  return parseArxivFeed(xml).papers;
}

// ---- Daily announcements via RSS ---------------------------------------------
// rss.arxiv.org serves each day's full announcement in a single request, which
// is far faster and gentler than paging the search API.
const FEEDS = [
  'cs',
  'stat+eess',
  'math',
  'cond-mat',
  'quant-ph',
  'physics+nlin+math-ph',
  'astro-ph',
  'hep-th+hep-ph+hep-ex+hep-lat+gr-qc+nucl-th+nucl-ex',
  'q-bio+q-fin+econ',
];

type RssItem = {
  title?: string;
  link?: string;
  description?: string;
  category?: string[];
  pubDate?: string;
  announce_type?: string;
  creator?: string;
};

const rssParser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ['item', 'category'].includes(name),
});

export function parseArxivRss(xml: string): RawPaper[] {
  const doc = rssParser.parse(xml) as { rss?: { channel?: { item?: RssItem[] } } };
  const out: RawPaper[] = [];
  for (const it of doc.rss?.channel?.item ?? []) {
    if (it.announce_type && it.announce_type !== 'new') continue;
    const m = /arxiv\.org\/abs\/(.+?)(v\d+)?$/.exec(String(it.link ?? ''));
    if (!m) continue;
    const id = m[1];
    const title = cleanText(String(it.title ?? ''));
    const abstract = cleanText(String(it.description ?? '').replace(/^[\s\S]*?Abstract:\s*/i, ''));
    if (!title || abstract.length < 80) continue;
    const cats = (it.category ?? []).map((c) => String(c).trim()).filter(Boolean);
    let topics = topicsFromArxiv(cats);
    if (!topics.length) topics = classifyText(title, abstract);
    const authors = String(it.creator ?? '')
      .split(/,\s*|\s+and\s+/)
      .map((a) => cleanText(a))
      .filter(Boolean);
    const published = it.pubDate ? new Date(it.pubDate) : new Date();
    out.push({
      key: `arxiv:${id}`,
      source: 'arxiv',
      title,
      abstract,
      authors,
      publishedAt: Number.isNaN(published.getTime()) ? new Date() : published,
      topics,
      rawCategories: cats,
      arxivId: id,
      url: `https://arxiv.org/abs/${id}`,
      pdfUrl: `https://arxiv.org/pdf/${id}`,
    });
  }
  return out;
}

type ArxivState = { feeds?: Record<string, number>; backfill?: Record<string, string>; next?: number };

/**
 * Pulls each archive's latest announcement (refreshed at most every 3 hours
 * per feed). On a fresh index it also pages the search API once for the
 * busiest group so the first feed has a few days of depth.
 */
export async function runArxiv(ctx: JobContext, sink: (papers: RawPaper[]) => Promise<number>): Promise<JobResult> {
  const st = ctx.state as ArxivState;
  const feeds = { ...(st.feeds ?? {}) };
  let next = st.next ?? 0;
  let added = 0;
  const notes: string[] = [];
  for (let i = 0; i < FEEDS.length && timeLeft(ctx) > 7000; i++) {
    const feed = FEEDS[next % FEEDS.length];
    next = (next + 1) % FEEDS.length;
    if (feeds[feed] && Date.now() - feeds[feed] < 3 * 3600_000) continue;
    try {
      const xml = await getText(`https://rss.arxiv.org/rss/${feed}`, Math.min(30000, timeLeft(ctx) - 3000));
      const papers = parseArxivRss(xml);
      added += await sink(papers);
      feeds[feed] = Date.now();
    } catch (err) {
      notes.push(`${feed}: ${(err as Error).message}`);
    }
  }
  if (ctx.seed && timeLeft(ctx) > 25000) {
    try {
      const xml = await arxivGet(
        { search_query: BACKFILL_QUERY, sortBy: 'submittedDate', sortOrder: 'descending', start: '0', max_results: '150' },
        Math.min(40000, timeLeft(ctx) - 3000),
      );
      added += await sink(parseArxivFeed(xml).papers);
    } catch (err) {
      notes.push(`backfill: ${(err as Error).message}`);
    }
  }
  return { state: { feeds, next }, added, note: notes.join('; ') || undefined };
}
