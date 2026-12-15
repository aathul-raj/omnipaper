import Link from 'next/link';
import { GearSix, MagnifyingGlass, SignOut } from '@/components/icons';
import { NavLinks } from '@/components/NavLinks';
import { ReaderHost } from '@/components/Reader';
import { Toaster } from '@/components/Toaster';
import { requireOnboardedUser } from '@/lib/auth';
import { queryOne, toNum } from '@/lib/db';
import { longDate, nf, relativeTime } from '@/lib/format';
import { logout } from '../(auth)/actions';

async function indexNote() {
  try {
    const r = await queryOne<{ week: number; last: number | null }>(
      `SELECT (SELECT count(*)::int FROM papers WHERE published_at > now() - interval '7 days') AS week,
              (SELECT (value->>'lastRunAt')::float8 FROM app_state WHERE key = 'ingest') AS last`,
    );
    return { week: toNum(r?.week), last: r?.last ? toNum(r.last) : null };
  } catch {
    return { week: 0, last: null };
  }
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireOnboardedUser();
  const note = await indexNote();
  const today = new Date();
  return (
    <Toaster>
      <ReaderHost>
        <div className="shell">
          <aside className="side">
            <Link href="/feed" className="wordmark">
              <span className="o">O</span>mnipaper
            </Link>
            <div className="dateline">
              <span className="mono">{longDate(today)}</span>
            </div>
            <nav className="nav" aria-label="Main">
              <NavLinks variant="side" />
            </nav>
            <div className="side-foot">
              <p className="index-note mono">
                {nf(note.week)} papers this week
                <br />
                {note.last ? `index updated ${relativeTime(note.last)}` : 'index not built yet'}
              </p>
              <hr className="rule" />
              <div className="who">
                <Link href="/settings">
                  <GearSix size={18} /> {user.username}
                </Link>
                <form action={logout}>
                  <button className="link-btn" type="submit" title="Sign out" aria-label="Sign out">
                    <SignOut size={18} />
                  </button>
                </form>
              </div>
            </div>
          </aside>
          <header className="topbar">
            <Link href="/feed" className="wordmark">
              <span className="o">O</span>mnipaper
            </Link>
            <div className="actions">
              <Link href="/search" className="icon-btn" aria-label="Search">
                <MagnifyingGlass size={21} />
              </Link>
              <Link href="/settings" className="icon-btn" aria-label="Settings">
                <GearSix size={21} />
              </Link>
            </div>
          </header>
          <main className="main">{children}</main>
          <nav className="tabbar" aria-label="Main">
            <NavLinks variant="tabs" />
          </nav>
        </div>
      </ReaderHost>
    </Toaster>
  );
}
