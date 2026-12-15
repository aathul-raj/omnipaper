'use server';
import { redirect } from 'next/navigation';
import {
  burnPasswordCheck, clientIp, createSession, destroySession, hashPassword, recordFailure, tooManyFailures,
  validatePassword, validateUsername, verifyPassword,
} from '@/lib/auth';
import { query, queryOne, toNum } from '@/lib/db';

export type AuthState = { error?: string; username?: string };

function safeNext(v: FormDataEntryValue | null): string | null {
  const s = typeof v === 'string' ? v : '';
  return s.startsWith('/') && !s.startsWith('//') && !s.startsWith('/\\') ? s : null;
}

export async function signup(_: AuthState, form: FormData): Promise<AuthState> {
  const username = String(form.get('username') ?? '').trim();
  const password = String(form.get('password') ?? '');
  const uErr = validateUsername(username);
  if (uErr) return { error: uErr, username };
  const pErr = validatePassword(password, username);
  if (pErr) return { error: pErr, username };

  const ip = await clientIp();
  const recent = await queryOne<{ n: number }>(
    `SELECT count(*)::int AS n FROM auth_failures WHERE key = $1 AND at > now() - interval '1 hour'`,
    [`signup:${ip}`],
  );
  if (toNum(recent?.n) >= 10) return { error: 'Too many new accounts from this network. Try again later.', username };

  const hash = await hashPassword(password);
  const row = await queryOne<{ id: number }>(
    `INSERT INTO users (username, username_lower, password_hash) VALUES ($1, lower($1), $2)
     ON CONFLICT (username_lower) DO NOTHING RETURNING id`,
    [username, hash],
  );
  if (!row) return { error: 'That username is taken.', username };
  await query(`INSERT INTO auth_failures (key) VALUES ($1)`, [`signup:${ip}`]);
  await createSession(row.id);
  redirect('/welcome');
}

export async function login(_: AuthState, form: FormData): Promise<AuthState> {
  const username = String(form.get('username') ?? '').trim().slice(0, 64);
  const password = String(form.get('password') ?? '').slice(0, 200);
  if (!username || !password) return { error: 'Enter your username and password.', username };
  const ip = await clientIp();
  if (await tooManyFailures(username, ip)) {
    return { error: 'Too many attempts. Wait fifteen minutes and try again.', username };
  }
  const user = await queryOne<{ id: number; password_hash: string; onboarded: boolean }>(
    `SELECT id, password_hash, onboarded FROM users WHERE username_lower = lower($1)`,
    [username],
  );
  const ok = user ? await verifyPassword(password, user.password_hash) : (await burnPasswordCheck(password), false);
  if (!user || !ok) {
    await recordFailure(username, ip);
    return { error: 'That username and password don’t match.', username };
  }
  await createSession(user.id);
  redirect(user.onboarded ? safeNext(form.get('next')) ?? '/feed' : '/welcome');
}

export async function logout() {
  await destroySession();
  redirect('/');
}
