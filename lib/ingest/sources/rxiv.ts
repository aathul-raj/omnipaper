import { cleanText } from '../../text';
import { classifyText, topicFromRxivSubject } from '../../taxonomy';
import { getJson } from '../http';
import type { JobContext, JobResult, RawPaper } from '../types';
import { daysAgo, isoDay, timeLeft } from '../types';

/** bioRxiv and medRxiv through api.biorxiv.org (date-window paging). */
type RxivItem = {
  doi: string;
  title: string;
  authors: string;
  date: string;
  version: string;
  type?: string;
  category: string;
  abstract: string;
  published?: string;
  server?: string;
};
type RxivResponse = { messages?: { status?: string; total?: string | number; count?: number }[]; collection?: RxivItem[] };

function flipName(n: string): string {
  // "Castellanos, J. G." → "J. G. Castellanos"
  const parts = n.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 2) return `${parts[1]} ${parts[0]}`;
  return n.trim();
}

function toPaper(server: 'biorxiv' | 'medrxiv', it: RxivItem): RawPaper | null {
  const title = cleanText(it.title);
  const abstract = cleanText(it.abstract);
  if (!title || abstract.length < 80 || !it.doi) return null;
  const subject = (it.category || '').trim();
  const mapped = topicFromRxivSubject(subject);
  const hint = server === 'medrxiv' ? ['med', 'neuro'] : ['bio', 'neuro'];
  const topics = mapped ? [mapped] : classifyText(title, abstract, hint);
  const base = server === 'biorxiv' ? 'https://www.biorxiv.org' : 'https://www.medrxiv.org';
  const url = `${base}/content/${it.doi}v${it.version || '1'}`;
  return {
    key: `doi:${it.doi.toLowerCase()}`,
    source: server,
    title,
    abstract,
    authors: (it.authors || '').split(';').map(flipName).filter(Boolean),
    publishedAt: new Date(`${it.date}T12:00:00Z`),
    topics,
    rawCategories: subject ? [subject] : [],
    venue: server === 'biorxiv' ? 'bioRxiv' : 'medRxiv',
    doi: it.doi,
    url,
    pdfUrl: `${url}.full.pdf`,
  };
}

type RxivState = { from?: string; to?: string; cursor?: number; doneThrough?: string };

export function makeRxivJob(server: 'biorxiv' | 'medrxiv') {
  return async function run(ctx: JobContext, sink: (p: RawPaper[]) => Promise<number>): Promise<JobResult> {
    const st = { ...(ctx.state as RxivState) };
    if (!st.from || !st.to) {
      const start = st.doneThrough ? new Date(new Date(st.doneThrough).getTime() - 86400_000) : daysAgo(ctx.seed ? 3 : 5);
      st.from = isoDay(start);
      st.to = isoDay(new Date());
      st.cursor = 0;
    }
    let added = 0;
    const fetchPage = (cursor: number) =>
      getJson<RxivResponse>(
        `https://api.biorxiv.org/details/${server}/${st.from}/${st.to}/${cursor}/json`,
        Math.max(3000, Math.min(25000, timeLeft(ctx) - 1500)),
      );
    const handle = async (data: RxivResponse) => {
      const items = data.collection ?? [];
      // Only first versions: revisions of old preprints would read as stale.
      const papers = items
        .filter((it) => String(it.version) === '1')
        .map((it) => toPaper(server, it))
        .filter((p): p is RawPaper => p !== null);
      if (papers.length) added += await sink(papers);
      return items.length;
    };
    // The first page tells us the total; the rest are fetched five at a time.
    const first = await fetchPage(st.cursor ?? 0);
    const total = Number(first.messages?.[0]?.total ?? 0);
    const pageSize = Math.max(1, (first.collection ?? []).length);
    st.cursor = (st.cursor ?? 0) + (await handle(first));
    while ((first.collection ?? []).length && st.cursor < total && timeLeft(ctx) > 6000) {
      const cursors: number[] = [];
      for (let c = st.cursor; c < total && cursors.length < 5; c += pageSize) cursors.push(c);
      const results = await Promise.allSettled(cursors.map(fetchPage));
      let advanced = 0;
      for (const r of results) {
        if (r.status !== 'fulfilled') break; // keep the cursor contiguous
        advanced += await handle(r.value);
      }
      if (!advanced) break;
      st.cursor += advanced;
    }
    if (!(first.collection ?? []).length || st.cursor >= total) {
      st.doneThrough = st.to;
      st.from = undefined;
      st.to = undefined;
      st.cursor = 0;
    }
    return { state: st as Record<string, unknown>, added };
  };
}
