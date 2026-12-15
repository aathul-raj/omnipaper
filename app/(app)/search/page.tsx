import type { Metadata } from 'next';
import { PaperRow } from '@/components/PaperRow';
import { SearchSignal } from '@/components/SearchSignal';
import { requireOnboardedUser } from '@/lib/auth';
import { nf } from '@/lib/format';
import { searchPapers } from '@/lib/papers';

export const metadata: Metadata = { title: 'Search' };

export default async function SearchPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const user = await requireOnboardedUser();
  const { q = '' } = await searchParams;
  const query = q.trim().slice(0, 200);
  const res = query ? await searchPapers(query, user.id, 40) : null;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Search</h1>
          <p className="sub">Titles and abstracts across the index. Quotes for phrases, a minus sign to exclude, or paste an arXiv id or DOI.</p>
        </div>
      </div>
      <form className="search-form" action="/search" role="search">
        <input className="input" name="q" defaultValue={query} placeholder="e.g. “mechanistic interpretability” -vision" autoFocus={!query} aria-label="Search papers" />
        <button className="btn" type="submit">
          Search
        </button>
      </form>
      {query ? <SearchSignal q={query} /> : null}
      {res ? (
        <>
          <p className="mono muted" style={{ marginTop: 14 }}>
            {res.total ? `${nf(res.total)} result${res.total === 1 ? '' : 's'}${res.total > 40 ? ', best 40 shown' : ''}` : 'No results'}
          </p>
          {res.cards.length ? (
            <ul className="list">
              {res.cards.map((c) => (
                <PaperRow key={c.id} paper={c} surface="search" />
              ))}
            </ul>
          ) : (
            <div className="empty-state">
              <h2>Nothing matched.</h2>
              <p>Try fewer words, or a broader term. The index covers recent work, so older classics may be missing.</p>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
