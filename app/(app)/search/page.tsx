import type { Metadata } from 'next';
import Link from 'next/link';
import { PaperRow } from '@/components/PaperRow';
import { SearchSignal } from '@/components/SearchSignal';
import { requireOnboardedUser } from '@/lib/auth';
import { nf } from '@/lib/format';
import { searchPapers, topicCounts } from '@/lib/papers';
import { FIELD_BY_ID, FIELDS, matchTopics, TOPIC_BY_ID, topicsOfField } from '@/lib/taxonomy';

export const metadata: Metadata = { title: 'Search' };

const PER_PAGE = 30;
type Params = { q?: string | string[]; field?: string | string[]; topic?: string | string[]; sort?: string | string[]; page?: string | string[] };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';

export default async function SearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  const user = await requireOnboardedUser();
  const sp = await searchParams;
  const query = one(sp.q).trim().slice(0, 200);
  const topic = TOPIC_BY_ID.get(one(sp.topic));
  const field = topic ? FIELD_BY_ID.get(topic.field) : FIELD_BY_ID.get(one(sp.field));
  const sort: 'best' | 'new' = query && one(sp.sort) !== 'new' ? 'best' : 'new';
  const page = Math.min(Math.max(1, Number.parseInt(one(sp.page), 10) || 1), 100);
  const browsing = Boolean(topic || field);

  const res =
    query || browsing
      ? await searchPapers(query, user.id, { limit: PER_PAGE, offset: (page - 1) * PER_PAGE, topic: topic?.id, field: topic ? undefined : field?.id, sort })
      : null;
  const named = query && page === 1 && !browsing ? matchTopics(query) : null;
  const counts = res ? null : await topicCounts();

  const href = (over: Partial<Record<'q' | 'field' | 'topic' | 'sort' | 'page', string>>) => {
    const cur = { q: query, field: topic ? '' : (field?.id ?? ''), topic: topic?.id ?? '', sort: sort === 'new' && query ? 'new' : '', page: '', ...over };
    const u = new URLSearchParams(Object.entries(cur).filter(([, v]) => v) as [string, string][]);
    const s = u.toString();
    return s ? `/search?${s}` : '/search';
  };
  const pages = res ? Math.ceil(res.total / PER_PAGE) : 0;
  const signal = page === 1 ? (query || topic?.label || field?.label || '') : '';

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{topic ? topic.label : field && !query ? field.label : 'Search'}</h1>
          <p className="sub">
            {topic
              ? `${field?.label}. Every paper in the archive on this topic, newest first.`
              : field && !query
                ? `${field.blurb}. Every paper in the archive, newest first.`
                : 'Titles, abstracts and authors across the archive, or browse by topic. Quotes for phrases, a minus sign to exclude, or paste an arXiv id or DOI.'}
          </p>
        </div>
      </div>

      <form className="search-form" action="/search" role="search">
        <input
          className="input"
          name="q"
          defaultValue={query}
          placeholder={topic ? `Search within ${topic.label.toLowerCase()}` : 'e.g. “mechanistic interpretability” -vision'}
          autoFocus={!query && !browsing}
          aria-label="Search papers"
        />
        {topic ? (
          <input type="hidden" name="topic" value={topic.id} />
        ) : (
          <select className="input search-scope" name="field" defaultValue={field?.id ?? ''} aria-label="Field">
            <option value="">All fields</option>
            {FIELDS.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
          </select>
        )}
        <button className="btn" type="submit">
          Search
        </button>
      </form>
      {topic ? (
        <p className="search-scope-line">
          In <strong>{topic.label}</strong>{' '}
          <Link href={href({ topic: '', field: topic.field })}>all of {field?.label}</Link>
          {' · '}
          <Link href={href({ topic: '', field: '' })}>everything</Link>
        </p>
      ) : null}

      {signal ? <SearchSignal q={signal} topic={topic?.id} /> : null}

      {named && (named.fields.length || named.topics.length) ? (
        <div className="search-topics">
          <span className="label">Topics</span>
          <div className="chips">
            {named.fields.map((f) => (
              <Link key={f.id} className="chip" href={`/search?field=${f.id}`}>
                {f.label}
              </Link>
            ))}
            {named.topics.map((t) => (
              <Link key={t.id} className="chip" href={`/search?topic=${t.id}`}>
                {t.label}
                {named.fields.some((f) => f.id === t.field) ? null : <span className="muted">{FIELD_BY_ID.get(t.field)?.label}</span>}
              </Link>
            ))}
          </div>
        </div>
      ) : null}

      {res ? (
        <>
          <div className="search-count">
            <span className="mono muted">
              {res.total
                ? `${nf(res.total)} paper${res.total === 1 ? '' : 's'}${pages > 1 ? `, page ${page} of ${nf(pages)}` : ''}`
                : 'No results'}
            </span>
            {query && res.total > 1 ? (
              <span className="search-sort">
                <Link href={href({ sort: '', page: '' })} aria-current={sort === 'best'}>
                  Best match
                </Link>
                <Link href={href({ sort: 'new', page: '' })} aria-current={sort === 'new'}>
                  Newest
                </Link>
              </span>
            ) : null}
          </div>
          {res.cards.length ? (
            <ul className="list">
              {res.cards.map((c) => (
                <PaperRow key={c.id} paper={c} surface="search" />
              ))}
            </ul>
          ) : (
            <div className="empty-state">
              <h2>Nothing matched.</h2>
              <p>
                {browsing && query
                  ? 'Try fewer words, or search all fields.'
                  : 'Try fewer words, or a broader term. The archive covers recent work, so older classics may be missing.'}
              </p>
            </div>
          )}
          {pages > 1 ? (
            <nav className="pager" aria-label="Pages">
              {page > 1 ? <Link href={href({ page: page > 2 ? String(page - 1) : '' })}>← Previous</Link> : <span />}
              {page < pages ? <Link href={href({ page: String(page + 1) })}>Next →</Link> : null}
            </nav>
          ) : null}
        </>
      ) : (
        <Directory counts={counts!} mine={user.settings.fields ?? []} />
      )}
    </div>
  );
}

/** Every field and topic in the archive, the reader's own fields first. */
function Directory({ counts, mine }: { counts: Map<string, number>; mine: string[] }) {
  const fields = [...FIELDS].sort((a, b) => Number(mine.includes(b.id)) - Number(mine.includes(a.id)));
  return (
    <div className="directory">
      <h2 className="section-title">Browse the archive</h2>
      {fields.map((f) => {
        const topics = topicsOfField(f.id).filter((t) => (counts.get(t.id) ?? 0) > 0);
        if (!topics.length) return null;
        return (
          <section key={f.id} className="dir-field">
            <h3>
              <Link href={`/search?field=${f.id}`}>{f.label}</Link>
            </h3>
            <div className="chips">
              {topics.map((t) => (
                <Link key={t.id} className="chip" href={`/search?topic=${t.id}`}>
                  {t.label}
                  <span className="muted mono">{nf(counts.get(t.id) ?? 0)}</span>
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
