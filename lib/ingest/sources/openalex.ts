import { cleanText, isEnglishRecord } from '../../text';
import { classifyText, DEFAULT_TOPIC, OPENALEX_FIELDS, OPENALEX_SUBFIELD_FIELD, topicFromOpenAlexSubfield } from '../../taxonomy';
import { getJson, HttpError } from '../http';
import type { JobContext, JobResult, RawPaper } from '../types';
import { daysAgo, isoDay, timeLeft } from '../types';

/**
 * OpenAlex: journal articles, one discipline at a time. Works without a key
 * on a small shared quota; OPENALEX_API_KEY raises it.
 *
 *  - Sciences and social sciences: open-access articles from the last six
 *    weeks, most-cited first.
 *  - Humanities (history, literature and language, philosophy and religion,
 *    the arts): citations accrue too slowly to rank new work, so these come
 *    newest first from the journals OpenAlex marks as core.
 */
type Slot = { id: string; filter: string; sort: string; days: number };
const sci = (field: string): Slot => ({ id: field, filter: `primary_topic.field.id:${field},is_oa:true`, sort: 'cited_by_count:desc', days: 45 });
const hum = (id: string, subfields: string): Slot => ({
  id,
  filter: `primary_topic.subfield.id:${subfields},primary_location.source.is_core:true`,
  sort: 'publication_date:desc',
  days: 60,
});
const ROTATION: Slot[] = [
  sci('17'), hum('history', '1202'), sci('27'), sci('13'), hum('literature', '1208|1203'), sci('28'), sci('31'),
  hum('philosophy', '1211|1212'), sci('16'), sci('25'), hum('arts', '1213|1210|1209|1206|3316'), sci('32'), sci('33'),
  hum('antiquity', '1204|1205|1207'), sci('20'), sci('19'), sci('23'), sci('26'), sci('22'), sci('24'), sci('11'),
];

type Work = {
  id: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_date?: string;
  authorships?: { author?: { display_name?: string } }[];
  abstract_inverted_index?: Record<string, number[]> | null;
  primary_location?: { landing_page_url?: string | null; pdf_url?: string | null; source?: { display_name?: string | null } | null } | null;
  best_oa_location?: { pdf_url?: string | null; landing_page_url?: string | null } | null;
  primary_topic?: { subfield?: { id?: string; display_name?: string }; field?: { id?: string } } | null;
  cited_by_count?: number;
};

function rebuildAbstract(inv: Record<string, number[]> | null | undefined): string {
  if (!inv) return '';
  const words: string[] = [];
  for (const [w, positions] of Object.entries(inv)) for (const p of positions) words[p] = w;
  return words.filter(Boolean).join(' ');
}

function toPaper(w: Work): RawPaper | null {
  const title = cleanText(w.title || w.display_name);
  const abstract = cleanText(rebuildAbstract(w.abstract_inverted_index));
  if (!title || abstract.length < 150 || title.split(/\s+/).length < 4) return null;
  // The language filter trusts metadata that is often wrong.
  if (!isEnglishRecord(title, abstract)) return null;
  const venueName = w.primary_location?.source?.display_name ?? '';
  // Some records are journal-level placeholders; their title is the venue.
  if (venueName && title.toLowerCase().replace(/\W/g, '') === venueName.toLowerCase().replace(/\W/g, '')) return null;
  const doi = w.doi ? w.doi.replace(/^https?:\/\/doi\.org\//, '') : null;
  const fieldId = w.primary_topic?.field?.id?.split('/').pop() ?? '';
  const field = OPENALEX_FIELDS[fieldId];
  const subfieldId = w.primary_topic?.subfield?.id?.split('/').pop() ?? '';
  const broad = OPENALEX_SUBFIELD_FIELD[subfieldId];
  const mapped = broad ? undefined : topicFromOpenAlexSubfield(w.primary_topic?.subfield?.display_name);
  let topics = broad ? classifyText(title, abstract, [broad[0]], broad[1]) : mapped ? [mapped] : classifyText(title, abstract, field ? [field] : undefined);
  if (!topics.length && field) topics = [DEFAULT_TOPIC[field]];
  const oaId = w.id.split('/').pop()!;
  return {
    key: doi ? `doi:${doi.toLowerCase()}` : `openalex:${oaId}`,
    source: 'openalex',
    title,
    abstract,
    authors: (w.authorships ?? []).map((a) => cleanText(a.author?.display_name)).filter(Boolean).slice(0, 60),
    publishedAt: new Date(`${w.publication_date ?? isoDay(new Date())}T12:00:00Z`),
    topics,
    rawCategories: w.primary_topic?.subfield?.display_name ? [w.primary_topic.subfield.display_name] : [],
    venue: w.primary_location?.source?.display_name?.slice(0, 200) ?? null,
    doi,
    url: doi ? `https://doi.org/${doi}` : w.primary_location?.landing_page_url || `https://openalex.org/${oaId}`,
    pdfUrl: w.best_oa_location?.pdf_url || w.primary_location?.pdf_url || null,
    citations: w.cited_by_count ?? 0,
  };
}

export async function runOpenAlex(ctx: JobContext, sink: (p: RawPaper[]) => Promise<number>): Promise<JobResult> {
  const st = { ...(ctx.state as { next?: number }) };
  const key = process.env.OPENALEX_API_KEY?.trim();
  // With a key, three runs cover the whole rotation; crons run six times a day.
  const perRun = key ? 8 : 2;
  let next = st.next ?? 0;
  let added = 0;
  const notes: string[] = [];
  const select = 'id,doi,title,display_name,publication_date,authorships,abstract_inverted_index,primary_location,best_oa_location,primary_topic,cited_by_count';
  for (let i = 0; i < perRun && timeLeft(ctx) > 6000; i++) {
    const slot = ROTATION[next % ROTATION.length];
    next = (next + 1) % ROTATION.length;
    const filter = [
      `from_publication_date:${isoDay(daysAgo(slot.days))}`,
      `to_publication_date:${isoDay(new Date())}`,
      'has_abstract:true',
      'language:en',
      'type:article',
      'primary_location.source.type:journal',
      slot.filter,
    ].join(',');
    const params = new URLSearchParams({ filter, sort: slot.sort, per_page: key ? '100' : '50', select });
    if (key) params.set('api_key', key);
    try {
      const data = await getJson<{ results?: Work[] }>(`https://api.openalex.org/works?${params}`, Math.min(25000, timeLeft(ctx) - 2000));
      const papers = (data.results ?? []).map(toPaper).filter((p): p is RawPaper => p !== null);
      if (papers.length) added += await sink(papers);
    } catch (err) {
      notes.push(`${slot.id}: ${(err as Error).message}`);
      if (err instanceof HttpError && (err.status === 429 || err.status === 403 || err.status === 401)) break;
    }
  }
  return { state: { next }, added, note: notes.join('; ') || undefined };
}
