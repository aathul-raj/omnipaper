'use client';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import type { AuthState } from '@/app/(auth)/actions';

type Props = {
  mode: 'login' | 'signup';
  action: (state: AuthState, form: FormData) => Promise<AuthState>;
  next?: string;
};

export function AuthForm({ mode, action, next }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const [show, setShow] = useState(false);
  const [pw, setPw] = useState('');
  const signup = mode === 'signup';
  return (
    <form action={formAction} noValidate>
      {next ? <input type="hidden" name="next" value={next} /> : null}
      <div className="field">
        <label htmlFor="username">Username</label>
        <input
          id="username" name="username" className="input" autoComplete="username" autoCapitalize="none" spellCheck={false}
          defaultValue={state.username} required minLength={3} maxLength={24} autoFocus
        />
        {signup ? <span className="hint">3–24 letters, numbers or underscores.</span> : null}
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <div className="pw-wrap">
          <input
            id="password" name="password" className="input" type={show ? 'text' : 'password'}
            autoComplete={signup ? 'new-password' : 'current-password'} required minLength={signup ? 10 : 1} maxLength={200}
            value={pw} onChange={(e) => setPw(e.target.value)}
          />
          <button type="button" className="pw-toggle" onClick={() => setShow((s) => !s)} aria-pressed={show}>
            {show ? 'Hide' : 'Show'}
          </button>
        </div>
        {signup ? (
          <span className="hint">
            At least 10 characters. A short sentence works well. <span className="counter">{pw.length}</span>
          </span>
        ) : null}
      </div>
      {state.error ? (
        <p className="error-text" role="alert">
          {state.error}
        </p>
      ) : null}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginTop: 24, flexWrap: 'wrap' }}>
        <button className="btn" type="submit" disabled={pending}>
          {pending ? (signup ? 'Creating…' : 'Signing in…') : signup ? 'Create account' : 'Sign in'}
        </button>
        <span className="hint">
          {signup ? (
            <>
              Have an account? <Link href="/login">Sign in</Link>
            </>
          ) : (
            <>
              New here? <Link href="/signup">Create an account</Link>
            </>
          )}
        </span>
      </div>
    </form>
  );
}
