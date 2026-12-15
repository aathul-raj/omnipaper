import Link from 'next/link';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth">
      <header className="auth-top">
        <Link href="/" className="wordmark">
          <span className="o">O</span>mnipaper
        </Link>
      </header>
      <main className="auth-main">{children}</main>
      <footer className="auth-foot mono">
        <span>Accounts are a username and password. No email, no tracking pixels.</span>
      </footer>
    </div>
  );
}
