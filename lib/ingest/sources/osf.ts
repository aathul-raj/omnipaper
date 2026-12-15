import { cleanText } from '../../text';
import { classifyText } from '../../taxonomy';
import { getJson } from '../http';
import type { JobContext, JobResult, RawPaper } from '../types';
import { daysAgo, timeLeft } from '../types';

/** OSF Preprints: PsyArXiv, SocArXiv and EdArXiv. */
const PROVIDERS: { id: string; name: string; hint: string[] }[] = [
  { id: 'psyarxiv', name: 'PsyArXiv', hint: ['social', 'neuro'] },
  { id: 'socarxiv', name: 'SocArXiv', hint: ['social', 'econ'] },
  { id: 'edarxiv', name: 'EdArXiv', hint: ['social'] },
];

type OsfPreprint = {
  id: string;
  attributes: {
    title?: string;
    description?: string;
    date_published?: string;
    is_published?: boolean;
    date_withdrawn?: string | null;
    reviews_state?: string;
    subjects?: { text: string }[][];
    tags?: string[];
  };
  links?: { html?: string; preprint_doi?: string };
  embeds?: {
    contributors?: {
      data?: {
        attributes?: { bibliographic?: boolean; index?: number };
        embeds?: { users?: { data?: { attributes?: { full_name?: string } } } };
      }[];
    };
  };
};

function toPaper(p: OsfPreprint, provider: (typeof PROVIDERS)[number]): RawPaper | null {
  const a = p.attributes;
  if (!a || a.is_published === false || a.date_withdrawn || a.reviews_state === 'rejected') return null;
  const title = cleanText(a.title);
  const abstract = cleanText(a.description);
  if (!title || abstract.length < 120) return null;
  const doi = p.links?.preprint_doi?.replace(/^https?:\/\/(dx\.)?doi\.org\//, '') || null;
  const baseId = p.id.split('_v')[0];
  const authors = (p.embeds?.contributors?.data ?? [])
    .filter((c) => c.attributes?.bibliographic !== false)
    .sort((x, y) => (x.attributes?.index ?? 0) - (y.attributes?.index ?? 0))
    .map((c) => cleanText(c.embeds?.users?.data?.attributes?.full_name))
    .filter(Boolean);
  const subjects = (a.subjects ?? []).flat().map((s) => s.text);
  return {
    key: `osf:${baseId}`,
    source: 'osf',
    title,
    abstract,
    authors,
    publishedAt: new Date(a.date_published ? `${a.date_published.replace(/Z?$/, '')}Z` : Date.now()),
    topics: classifyText(title, `${abstract} ${subjects.join(' ')}`, provider.hint),
    rawCategories: subjects.slice(0, 6),
    venue: provider.name,
    doi,
    url: p.links?.html || `https://osf.io/${baseId}`,
    pdfUrl: null,
  };
}

export async function runOsf(ctx: JobContext, sink: (p: RawPaper[]) => Promise<number>): Promise<JobResult> {
  const st = { ...(ctx.state as { since?: Record<string, string> }) };
  const since = { ...(st.since ?? {}) };
  let added = 0;
  const notes: string[] = [];
  for (const prov of PROVIDERS) {
    if (timeLeft(ctx) < 5000) break;
    const from = since[prov.id] ?? daysAgo(ctx.seed ? 10 : 14).toISOString().slice(0, 10);
    const url =
      `https://api.osf.io/v2/preprints/?filter[provider]=${prov.id}` +
      `&filter[date_published][gte]=${from.slice(0, 10)}&sort=-date_published&page[size]=50&embed=contributors`;
    try {
      const data = await getJson<{ data?: OsfPreprint[] }>(url, Math.min(25000, timeLeft(ctx) - 2000));
      const papers = (data.data ?? []).map((p) => toPaper(p, prov)).filter((p): p is RawPaper => p !== null);
      if (papers.length) {
        added += await sink(papers);
        const newest = Math.max(...papers.map((p) => p.publishedAt.getTime()));
        since[prov.id] = new Date(newest).toISOString();
      }
    } catch (err) {
      notes.push(`${prov.id}: ${(err as Error).message}`);
    }
  }
  return { state: { since }, added, note: notes.join('; ') || undefined };
}
