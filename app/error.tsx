'use client';
import Link from 'next/link';

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const noDb = /No database configured/i.test(error.message);
  return (
    <div className="auth">
      <header className="auth-top">
        <Link href="/" className="wordmark">
          <span className="o">O</span>mnipaper
        </Link>
      </header>
      <main className="auth-main" style={{ maxWidth: 560 }}>
        <p className="mono muted">Error{error.digest ? ` · ${error.digest}` : ''}</p>
        <h1>{noDb ? 'No database is connected.' : 'Something went wrong.'}</h1>
        <p className="lede">
          {noDb
            ? 'In your Vercel project, open Storage, connect a Neon Postgres database, and redeploy. Omnipaper creates its tables on its own.'
            : 'The page failed to load. It may be a passing problem with the database connection.'}
        </p>
        <button className="btn" onClick={reset}>
          Try again
        </button>
      </main>
      <div />
    </div>
  );
}
