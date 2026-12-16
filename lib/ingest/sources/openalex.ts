import { cleanText, isEnglishRecord } from '../../text';
import { classifyText, DEFAULT_TOPIC, OPENALEX_FIELDS, OPENALEX_SUBFIELD_FIELD, topicFromOpenAlexSubfield } from '../../taxonomy';
import { queryOne, toNum } from '../../db';
import { getJson, HttpError } from '../http';
import type { JobContext, JobResult, RawPaper } from '../types';
import { daysAgo, HUM_SHARE, isoDay, maxPapers, timeLeft } from '../types';

/**
 * OpenAlex: journal articles, one discipline at a time. Works without a key
 * on a small shared quota; OPENALEX_API_KEY raises it.
 *
 *  - Sciences and social sciences: open-access articles from the last six
 *    weeks, most-cited first.
 *  - Humanities (history, literature and language, philosophy, religion,
 *    the arts): citations accrue too slowly to rank new work, so these come
 *    newest first from the journals OpenAlex marks as core.
 *  - Theology: newest first from a hand-picked list of journals (below).
 */
/** `within`: classify only among this field's topics, with a fallback, whatever OpenAlex says. */
type Slot = { id: string; filter: string; sort: string; days: number; within?: [field: string, fallback: string] };
const sci = (field: string): Slot => ({ id: field, filter: `primary_topic.field.id:${field},is_oa:true`, sort: 'cited_by_count:desc', days: 45 });
const hum = (id: string, subfields: string): Slot => ({
  id,
  filter: `primary_topic.subfield.id:${subfields},primary_location.source.is_core:true`,
  sort: 'publication_date:desc',
  days: 60,
});
// Established theology and biblical-studies journals. Most religion journals
// OpenAlex marks as core are religious studies, so theology is fetched by journal.
const THEOLOGY_JOURNALS = 'S52609742|S157763648|S4210203666|S4210173965|S70443789|S185278035|S126848956|S111681200|S82854390|S133090505|S8795719|S117099692|S55827047|S108989316|S124201077|S43703656|S149275985|S23261908|S2329919|S89953194|S53605168|S203378611|S31769938|S128470386|S192930876|S196796222|S101458791|S27349033|S105403553|S202500491|S2764564403|S2764934891|S79873615|S158144832|S35510167|S107642792|S40661788|S124399352|S81350151|S4394735752|S25607300|S181266130|S115193995|S158964946|S4387279378|S93503785|S173718193|S163562665|S103992557|S21974725';
// Specialist journals in that list, whose papers belong to one topic whatever their wording.
const JOURNAL_TOPIC: Record<string, string> = {
  ...Object.fromEntries(
    ['S111681200', 'S82854390', 'S133090505', 'S8795719', 'S55827047', 'S108989316', 'S4210173965', 'S40661788', 'S124399352', 'S163562665', 'S103992557', 'S21974725'].map((s) => [s, 'theo.bib']),
  ),
  ...Object.fromEntries(['S53605168', 'S203378611', 'S31769938'].map((s) => [s, 'theo.hist'])),
  ...Object.fromEntries(['S2329919', 'S89953194', 'S2764564403', 'S23261908', 'S4387279378', 'S93503785'].map((s) => [s, 'theo.prac'])),
};
const theology: Slot = {
  id: 'theology',
  filter: `primary_location.source.id:${THEOLOGY_JOURNALS}`,
  sort: 'publication_date:desc',
  days: 90,
  within: ['theo', 'theo.sys'],
};
const ROTATION: Slot[] = [
  sci('17'), sci('27'), sci('13'), sci('28'), sci('31'), sci('16'), sci('25'), sci('32'), sci('33'),
  sci('20'), sci('19'), sci('23'), sci('26'), sci('22'), sci('24'), sci('11'),
];

// The humanities have their own job (runHumanities). Fields take turns so each
// fills at the same pace; a field with two sources alternates between them.
const HUM_FIELDS: Slot[][] = [
  [hum('history', '1202'), hum('antiquity', '1204|1205|1207')],
  [hum('literature', '1208|1203')],
  [theology, hum('religion', '1212')],
  [hum('philosophy', '1211')],
  [hum('arts', '1213|1210|1209|1206|3316')],
];
/** How far back the humanities are filled: work there stays current for a year or more. */
const HUM_DAYS = 450;
/** Fill at least this many even while the rest of the archive is small. */
const HUM_MIN = 3000;
const SELECT = 'id,doi,title,display_name,publication_date,authorships,abstract_inverted_index,primary_location,best_oa_location,primary_topic,cited_by_count';

type Work = {
  id: string;
  doi?: string | null;
  title?: string | null;
  display_name?: string | null;
  publication_date?: string;
  authorships?: { author?: { display_name?: string } }[];
  abstract_inverted_index?: Record<string, number[]> | null;
  primary_location?: { landing_page_url?: string | null; pdf_url?: string | null; source?: { id?: string | null; display_name?: string | null } | null } | null;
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

function toPaper(w: Work, slot: Slot): RawPaper | null {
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
  const journalTopic = JOURNAL_TOPIC[w.primary_location?.source?.id?.split('/').pop() ?? ''];
  let topics = journalTopic
    ? [journalTopic]
    : slot.within
    ? classifyText(title, abstract, [slot.within[0]], slot.within[1])
    : broad
      ? classifyText(title, abstract, broad[0], broad[1])
      : mapped
        ? [mapped]
        : classifyText(title, abstract, field ? [field] : undefined);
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
    const params = new URLSearchParams({ filter, sort: slot.sort, per_page: key ? '100' : '50', select: SELECT });
    if (key) params.set('api_key', key);
    try {
      const data = await getJson<{ results?: Work[] }>(`https://api.openalex.org/works?${params}`, Math.min(25000, timeLeft(ctx) - 2000));
      const papers = (data.results ?? []).map((w) => toPaper(w, slot)).filter((p): p is RawPaper => p !== null);
      if (papers.length) added += await sink(papers);
    } catch (err) {
      notes.push(`${slot.id}: ${(err as Error).message}`);
      if (err instanceof HttpError && (err.status === 429 || err.status === 403 || err.status === 401)) break;
    }
  }
  return { state: { next }, added, note: notes.join('; ') || undefined };
}

type SlotProgress = { back?: string; done?: boolean; frontAt?: number };
type HumState = { next?: number; sub?: number[]; slots?: Record<string, SlotProgress> };

/**
 * The humanities, from OpenAlex. Each area first takes its newest articles,
 * then pages back through the last fifteen months, a page per area in turn,
 * until the humanities roughly match the rest of the archive. Afterwards it
 * only checks each area for new articles about once a day.
 */
export async function runHumanities(ctx: JobContext, sink: (p: RawPaper[]) => Promise<number>): Promise<JobResult> {
  const st = { ...(ctx.state as HumState) };
  const progress: Record<string, SlotProgress> = { ...(st.slots ?? {}) };
  const key = process.env.OPENALEX_API_KEY?.trim();
  const counts = await queryOne<{ h: number; s: number }>(
    `SELECT count(*) FILTER (WHERE age_scale > 1)::int AS h, count(*) FILTER (WHERE age_scale = 1)::int AS s FROM papers`,
  );
  const target = Math.min(Math.max(toNum(counts?.s), HUM_MIN), Math.floor(maxPapers() * HUM_SHARE));
  let need = target - toNum(counts?.h);
  const today = isoDay(new Date());
  const floor = isoDay(daysAgo(HUM_DAYS));
  const pageSize = key ? 200 : 50;
  let next = st.next ?? 0;
  const sub = HUM_FIELDS.map((_, i) => st.sub?.[i] ?? 0);
  let added = 0;
  let idle = 0;
  const notes: string[] = [];
  const dueFront = (s: Slot) => {
    const at = progress[s.id]?.frontAt;
    return !at || Date.now() - at > 20 * 3600_000;
  };
  const canBack = (s: Slot) => need > 0 && !progress[s.id]?.done;
  while (timeLeft(ctx) > 6000 && idle < HUM_FIELDS.length) {
    const fi = next % HUM_FIELDS.length;
    next = (next + 1) % HUM_FIELDS.length;
    const group = HUM_FIELDS[fi];
    // New articles first, then the field's sources in turn.
    const order = group.map((_, k) => group[(sub[fi] + k) % group.length]);
    const slot = order.find(dueFront) ?? order.find(canBack);
    if (!slot) {
      idle++;
      continue;
    }
    idle = 0;
    sub[fi] = (group.indexOf(slot) + 1) % group.length;
    const pr: SlotProgress = (progress[slot.id] = { ...(progress[slot.id] ?? {}) });
    const front = dueFront(slot);
    const to = front ? today : (pr.back ?? today);
    const filter = [
      `from_publication_date:${front ? isoDay(daysAgo(45)) : floor}`,
      `to_publication_date:${to}`,
      'has_abstract:true',
      'language:en',
      'type:article',
      'primary_location.source.type:journal',
      slot.filter,
    ].join(',');
    const params = new URLSearchParams({ filter, sort: 'publication_date:desc', per_page: String(front ? 100 : pageSize), select: SELECT });
    if (key) params.set('api_key', key);
    try {
      const data = await getJson<{ results?: Work[] }>(`https://api.openalex.org/works?${params}`, Math.min(30000, timeLeft(ctx) - 2000));
      const works = data.results ?? [];
      const papers = works.map((w) => toPaper(w, slot)).filter((p): p is RawPaper => p !== null);
      const n = papers.length ? await sink(papers) : 0;
      added += n;
      need -= n;
      const oldest = works.reduce((m, w) => (w.publication_date && w.publication_date < m ? w.publication_date : m), to);
      if (front) {
        pr.frontAt = Date.now();
        pr.back ??= oldest;
      } else {
        // A page that didn't get past its first day would come back unchanged: step over that day.
        pr.back = oldest < to ? oldest : isoDay(new Date(Date.parse(`${to}T12:00:00Z`) - 86400_000));
        if (works.length < pageSize || pr.back < floor) pr.done = true;
      }
    } catch (err) {
      notes.push(`${slot.id}: ${(err as Error).message}`);
      if (err instanceof HttpError && (err.status === 429 || err.status === 403 || err.status === 401)) break;
      idle++;
    }
  }
  const status = need > 0 ? `${need} short of balance` : 'balanced';
  return { state: { next, sub, slots: progress }, added, note: [status, ...notes].join('; ') };
}
