import { cleanText } from '../../text';
import { classifyText, DEFAULT_TOPIC } from '../../taxonomy';
import { getJson } from '../http';
import type { JobContext, JobResult, RawPaper } from '../types';
import { daysAgo, isoDay, timeLeft } from '../types';

/**
 * Europe PMC: preprints from servers not covered directly (Research Square,
 * SSRN, Preprints.org, EcoEvoRxiv, MetaArXiv, ...) and the most-cited recent
 * open-access journal articles in the life sciences.
 */
const API = 'https://www.ebi.ac.uk/europepmc/webservices/rest/search';

type EpmcResult = {
  id: string;
  source: string;
  pmid?: string;
  doi?: string;
  title?: string;
  authorString?: string;
  authorList?: { author?: { fullName?: string; firstName?: string; lastName?: string; collectiveName?: string }[] };
  abstractText?: string;
  firstPublicationDate?: string;
  journalInfo?: { journal?: { title?: string } };
  bookOrReportDetails?: { publisher?: string };
  fullTextUrlList?: { fullTextUrl?: { url: string; documentStyle?: string; availabilityCode?: string }[] };
  citedByCount?: number;
  keywordList?: { keyword?: string[] };
};
type EpmcResponse = { hitCount?: number; nextCursorMark?: string; resultList?: { result?: EpmcResult[] } };

const PUBLISHER_DEFAULT: Record<string, string> = {
  ecoevorxiv: 'bio.evo',
  metaarxiv: 'social.soc',
  ssrn: 'econ.gn',
  'research square': 'med.clin',
  'preprints.org': 'bio.mol',
  'arphahub': 'bio.evo',
};

function titleCaseJournal(t: string): string {
  if (t !== t.toLowerCase() && /[A-Z].*[A-Z]/.test(t)) return t;
  return t.replace(/(^|\s)([a-z])/g, (_, s, c) => s + c.toUpperCase()).replace(/\b(Of|And|The|In|For|On)\b/g, (w) => w.toLowerCase());
}

function toPaper(r: EpmcResult, kind: 'preprint' | 'journal'): RawPaper | null {
  const title = cleanText(r.title).replace(/\.$/, '');
  const abstract = cleanText(r.abstractText);
  if (!title || abstract.length < 120) return null;
  const authors =
    r.authorList?.author
      ?.map((a) => (a.firstName && a.lastName ? `${a.firstName} ${a.lastName}` : a.fullName || a.collectiveName || ''))
      .map((s) => cleanText(s))
      .filter(Boolean) ?? (r.authorString || '').replace(/\.$/, '').split(', ').filter(Boolean);
  const publisher = r.bookOrReportDetails?.publisher?.trim();
  const journal = r.journalInfo?.journal?.title?.trim();
  const venue = kind === 'preprint' ? publisher || 'Preprint' : journal ? titleCaseJournal(journal) : null;
  const pdf = r.fullTextUrlList?.fullTextUrl?.find((u) => u.documentStyle === 'pdf' && (u.availabilityCode === 'OA' || u.availabilityCode === 'F'));
  const doi = r.doi?.trim() || null;
  const url = doi ? `https://doi.org/${doi}` : `https://europepmc.org/article/${r.source}/${r.id}`;
  const hint = kind === 'journal' ? ['med', 'bio', 'neuro'] : undefined;
  let topics = classifyText(title, `${abstract} ${(r.keywordList?.keyword ?? []).join(' ')}`, hint);
  if (!topics.length) topics = [PUBLISHER_DEFAULT[(publisher || '').toLowerCase()] ?? DEFAULT_TOPIC.bio];
  const date = r.firstPublicationDate ? new Date(`${r.firstPublicationDate}T12:00:00Z`) : new Date();
  return {
    key: doi ? `doi:${doi.toLowerCase()}` : `epmc:${r.source}:${r.id}`,
    source: 'europepmc',
    title,
    abstract,
    authors: authors.slice(0, 60),
    publishedAt: date,
    topics,
    rawCategories: (r.keywordList?.keyword ?? []).slice(0, 8),
    venue: venue?.slice(0, 200) ?? null,
    doi,
    url,
    pdfUrl: pdf?.url ?? null,
    citations: r.citedByCount ?? 0,
  };
}

async function search(q: string, sort: string, pageSize: number, timeoutMs: number): Promise<EpmcResult[]> {
  const params = new URLSearchParams({ query: q, resultType: 'core', format: 'json', pageSize: String(pageSize), sort });
  const data = await getJson<EpmcResponse>(`${API}?${params}`, timeoutMs);
  return data.resultList?.result ?? [];
}

export async function runEuropePmc(ctx: JobContext, sink: (p: RawPaper[]) => Promise<number>): Promise<JobResult> {
  const st = { ...(ctx.state as { since?: string; journalsAt?: number }) };
  let added = 0;
  const notes: string[] = [];

  // 1) Preprints from other servers since the last run.
  const from = st.since ?? isoDay(daysAgo(ctx.seed ? 4 : 7));
  const to = isoDay(new Date());
  try {
    const q =
      `FIRST_PDATE:[${from} TO ${to}] AND SRC:PPR AND HAS_ABSTRACT:y ` +
      `NOT PUBLISHER:"bioRxiv" NOT PUBLISHER:"medRxiv" NOT PUBLISHER:"arXiv" NOT PUBLISHER:"PsyArXiv" NOT PUBLISHER:"SocArXiv"`;
    const results = await search(q, 'FIRST_PDATE_D desc', ctx.seed ? 150 : 200, Math.min(30000, timeLeft(ctx) - 2000));
    const papers = results.map((r) => toPaper(r, 'preprint')).filter((p): p is RawPaper => p !== null);
    if (papers.length) added += await sink(papers);
    st.since = to;
  } catch (err) {
    notes.push(`preprints: ${(err as Error).message}`);
  }

  // 2) Once a day: the most-cited open-access articles of the last 120 days.
  if (timeLeft(ctx) > 8000 && (!st.journalsAt || Date.now() - st.journalsAt > 20 * 3600_000)) {
    try {
      const q = `FIRST_PDATE:[${isoDay(daysAgo(120))} TO ${to}] AND SRC:MED AND OPEN_ACCESS:y AND HAS_ABSTRACT:y`;
      const results = await search(q, 'CITED desc', 100, Math.min(30000, timeLeft(ctx) - 2000));
      const papers = results.map((r) => toPaper(r, 'journal')).filter((p): p is RawPaper => p !== null);
      if (papers.length) added += await sink(papers);
      st.journalsAt = Date.now();
    } catch (err) {
      notes.push(`journals: ${(err as Error).message}`);
    }
  }
  return { state: st as Record<string, unknown>, added, note: notes.join('; ') || undefined };
}
