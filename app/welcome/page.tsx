import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Onboarding } from '@/components/Onboarding';
import { requireUser } from '@/lib/auth';

export const metadata: Metadata = { title: 'Welcome' };

export default async function WelcomePage() {
  const user = await requireUser();
  if (user.onboarded) redirect('/feed');
  return (
    <div className="auth">
      <header className="auth-top">
        <Link href="/" className="wordmark">
          <span className="o">O</span>mnipaper
        </Link>
        <span className="mono muted">About thirty seconds</span>
      </header>
      <main style={{ width: '100%', maxWidth: 760, margin: '0 auto', padding: '48px 24px 0' }}>
        <Onboarding username={user.username} />
      </main>
      <div />
    </div>
  );
}
