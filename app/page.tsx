import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getUser } from '@/lib/auth';
import { hasDatabase, query, queryOne, toNum } from '@/lib/db';
import { longDate, nf, sourceName } from '@/lib/format';
import { topicLabel } from '@/lib/taxonomy';
import { Rich } from '@/components/Rich';
import { texToHtml } from '@/lib/tex';

export const dynamic = 'force-dynamic';

async function liveIndex() {
  if (!hasDatabase()) return null;
  try {
    const [counts, top] = await Promise.all([
      queryOne<{ week: number; total: number }>(
        `SELECT count(*) FILTER (WHERE published_at > now() - interval '7 days')::int AS week, count(*)::int AS total FROM papers`,
      ),
      query<{ title: string; source: string; venue: string | null; topics: string[]; hf_upvotes: number; hn_points: number }>(
        `SELECT title, source, venue, topics, hf_upvotes, hn_points FROM papers
          WHERE published_at > now() - interval '14 days' AND trend_score > 0
          ORDER BY trend_score DESC LIMIT 6`,
      ),
    ]);
    return { week: toNum(counts?.week), total: toNum(counts?.total), top };
  } catch {
    return null;
  }
}

export default async function Home() {
  const user = await getUser().catch(() => null);
  if (user) redirect(user.onboarded ? '/feed' : '/welcome');
  const live = await liveIndex();
  const today = new Date();
  const dayOfYear = Math.floor((today.getTime() - Date.UTC(today.getUTCFullYear(), 0, 0)) / 86400_000);
  return (
    <div className="cover">
      <header className="cover-head">
        <span className="wordmark" style={{ fontSize: 28 }}>
          <span className="o">O</span>mnipaper
        </span>
        <nav style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <Link href="/login" className="btn ghost small">
            Sign in
          </Link>
          <Link href="/signup" className="btn small">
            Create an account
          </Link>
        </nav>
      </header>
      <div className="cover-rule mono">
        <span>No. {dayOfYear}</span>
        <span>{longDate(today)}</span>
        <span>{live ? `${nf(live.week)} papers this week` : 'Index pending'}</span>
      </div>

      <section className="cover-hero">
        <div>
          <h1>
            The literature, <em>one abstract</em> at a time.
          </h1>
          <p className="lede">
            New papers from the sciences to the humanities, from arXiv, bioRxiv, medRxiv, OSF Preprints, Europe PMC and OpenAlex, one abstract to a screen. Keep what you mean to read,
            pass on what you don’t, and the ordering adapts to how long each abstract holds your attention.
          </p>
          <div className="cover-cta">
            <Link href="/signup" className="btn">
              Create an account
            </Link>
            <Link href="/login" className="btn ghost">
              Sign in
            </Link>
          </div>
        </div>
        <div className="contents">
          <h2>Drawing attention this week</h2>
          {live?.top.length ? (
            <ol>
              {live.top.map((p) => (
                <li key={p.title}>
                  <div>
                    <div className="t">
                      <Rich text={p.title} html={texToHtml(p.title)} />
                    </div>
                    <div className="m mono muted">
                      {sourceName(p.source, p.venue)}
                      {p.topics[0] ? ` · ${topicLabel(p.topics[0])}` : ''}
                      {p.hf_upvotes ? ` · ${p.hf_upvotes} HF` : ''}
                      {p.hn_points ? ` · ${p.hn_points} HN` : ''}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted" style={{ borderTop: '1px solid var(--rule)', paddingTop: 12 }}>
              The index is still being assembled. Trending papers appear here once attention data has been gathered.
            </p>
          )}
        </div>
      </section>

      <section className="colophon">
        <div>
          <h3>How it reads you</h3>
          <p>
            Time spent on an abstract, measured against its length and your own reading pace, along with what you expand, open, save or
            dismiss, trains a ranking model of your own. Every recommendation carries a footnote saying why it was chosen.
          </p>
        </div>
        <div>
          <h3>Where papers come from</h3>
          <p>
            arXiv’s daily announcements; bioRxiv and medRxiv; PsyArXiv, SocArXiv and EdArXiv; other preprint servers and well-cited open-access
            articles via Europe PMC and OpenAlex, including history, literature and language, philosophy, theology and religion, and the arts. Trending also draws on Hugging Face and Hacker News.
          </p>
        </div>
        <div>
          <h3>What you keep</h3>
          <p>
            Saved papers go into groups you name, each with a note of up to 140 characters. Any group exports to BibTeX.
            {live ? ` ${nf(live.total)} papers indexed so far.` : ''}
          </p>
        </div>
      </section>
    </div>
  );
}
