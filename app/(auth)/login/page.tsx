import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/AuthForm';
import { getUser } from '@/lib/auth';
import { login } from '../actions';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  if (await getUser()) redirect('/feed');
  const { next } = await searchParams;
  return (
    <>
      <h1>Sign in</h1>
      <p className="lede">Pick up where you left off.</p>
      <AuthForm mode="login" action={login} next={next} />
    </>
  );
}
