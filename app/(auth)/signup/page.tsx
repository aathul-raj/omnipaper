import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AuthForm } from '@/components/AuthForm';
import { getUser } from '@/lib/auth';
import { signup } from '../actions';

export const metadata: Metadata = { title: 'Create an account' };

export default async function SignupPage() {
  if (await getUser()) redirect('/feed');
  return (
    <>
      <h1>Create an account</h1>
      <p className="lede">Choose a username and password. Three short questions follow, then your feed.</p>
      <AuthForm mode="signup" action={signup} />
    </>
  );
}
