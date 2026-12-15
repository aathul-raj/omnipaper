import type { Metadata } from 'next';
import Link from 'next/link';
import { PaperRow } from '@/components/PaperRow';
import { requireOnboardedUser } from '@/lib/auth';
import { trending, type TrendView } from '@/lib/trending';

export const metadata: Metadata = { title: 'Trending' };

const VIEWS: { id: TrendView; label: string; blurb: string }[] = [
  { id: 'yours', label: 'In your fields', blurb: 'Papers gaining attention fastest, weighed by how well they fit your reading.' },
  { id: 'all', label: 'Everywhere', blurb: 'The fastest risers across every field, regardless of your interests.' },
  { id: 'new', label: 'Just in', blurb: 'Posted in the last three days in your fields, best fits first.' },
];

export default async function TrendingPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const user = await requireOnboardedUser();
  const { view: v } = await searchParams;
  const view = VIEWS.find((x) => x.id === v) ?? VIEWS[0];
  const cards = await trending(user, view.id, 40);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Trending</h1>
          <p className="sub">Measured from Hugging Face upvotes, Hacker News discussion, citations, and what readers here save and open.</p>
        </div>
      </div>
      <nav className="tabs" aria-label="Trending views">
        {VIEWS.map((x) => (
          <Link key={x.id} href={`/trending?view=${x.id}`} aria-current={x.id === view.id ? 'true' : undefined} scroll={false}>
            {x.label}
          </Link>
        ))}
      </nav>
      <p className="hint" style={{ margin: '10px 0 0' }}>
        {view.blurb}
      </p>
      {cards.length ? (
        <ol className="list">
          {cards.map((c, i) => (
            <PaperRow key={c.id} paper={c} rank={i + 1} surface="trending" />
          ))}
        </ol>
      ) : (
        <div className="empty-state">
          <h2>Nothing here yet.</h2>
          <p>Trending needs a little history. Attention signals are gathered hourly; check back soon.</p>
        </div>
      )}
    </div>
  );
}
