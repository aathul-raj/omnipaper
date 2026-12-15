import Link from 'next/link';

export default function NotFound() {
  return (
    <div className="auth">
      <header className="auth-top">
        <Link href="/" className="wordmark">
          <span className="o">O</span>mnipaper
        </Link>
      </header>
      <main className="auth-main">
        <p className="mono muted">404</p>
        <h1>No such page.</h1>
        <p className="lede">The paper may have aged out of the index, or the link is mistyped.</p>
        <Link href="/feed" className="btn">
          Back to your feed
        </Link>
      </main>
      <div />
    </div>
  );
}
