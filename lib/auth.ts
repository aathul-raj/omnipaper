/**
 * Username + password accounts.
 *
 * Passwords: scrypt (N=2^15, r=8, p=1) with a per-user 16-byte salt.
 * Sessions: 32 random bytes in an httpOnly, SameSite=Lax cookie; only the
 * SHA-256 of the token is stored, so a database leak does not leak sessions.
 */
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { cache } from 'react';
import { query, queryOne, asJson } from './db';

const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 64, maxmem: 96 * 1024 * 1024 };
const SESSION_DAYS = 30;

function scrypt(password: string, salt: Buffer, N: number, r: number, p: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password.normalize('NFKC'), salt, keylen, { N, r, p, maxmem: SCRYPT.maxmem }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keylen);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, keyB64] = parts;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), Number(n), Number(r), Number(p), expected.length);
  return key.length === expected.length && timingSafeEqual(key, expected);
}

// A fixed hash used to spend the same time on unknown usernames.
let dummyHash: Promise<string> | null = null;
export async function burnPasswordCheck(password: string) {
  dummyHash ??= hashPassword('omnipaper-dummy-password');
  await verifyPassword(password, await dummyHash);
}

// ---- Validation -------------------------------------------------------------

const RESERVED = new Set(['admin', 'administrator', 'root', 'api', 'omnipaper', 'support', 'system', 'null', 'undefined', 'login', 'signup', 'settings']);
const COMMON = new Set(
  'password password1 password123 123456789 1234567890 qwertyuiop qwerty123 iloveyou1 letmein123 welcome123 admin12345 abc1234567 passw0rd123 sunshine123 football123 monkey1234 dragon1234 baseball12 trustno1234 princess12 11111111111 0000000000 1q2w3e4r5t 1qaz2wsx3edc zaq12wsx qazwsxedc123 password12 p@ssw0rd123 changeme123'.split(' '),
);

export function validateUsername(u: string): string | null {
  if (u.length < 3) return 'Usernames need at least 3 characters.';
  if (u.length > 24) return 'Usernames can be at most 24 characters.';
  if (!/^[A-Za-z0-9_]+$/.test(u)) return 'Use letters, numbers and underscores only.';
  if (RESERVED.has(u.toLowerCase())) return 'That username is reserved.';
  return null;
}

export function validatePassword(pw: string, username: string): string | null {
  if (pw.length < 10) return 'Passwords need at least 10 characters.';
  if (pw.length > 200) return 'Passwords can be at most 200 characters.';
  if (new Set(pw).size < 5) return 'That password repeats too few characters.';
  if (COMMON.has(pw.toLowerCase())) return 'That password is too common.';
  if (username && pw.toLowerCase().includes(username.toLowerCase())) return 'Your password should not contain your username.';
  return null;
}

// ---- Rate limiting ------------------------------------------------------------

export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get('x-real-ip') || h.get('x-forwarded-for')?.split(',')[0] || 'local').trim().slice(0, 64);
}

export async function tooManyFailures(username: string, ip: string): Promise<boolean> {
  const row = await queryOne<{ u: number; i: number }>(
    `SELECT
       count(*) FILTER (WHERE key = $1)::int AS u,
       count(*) FILTER (WHERE key = $2)::int AS i
     FROM auth_failures WHERE at > now() - interval '15 minutes' AND key IN ($1, $2)`,
    [`u:${username.toLowerCase()}`, `ip:${ip}`],
  );
  return (row?.u ?? 0) >= 8 || (row?.i ?? 0) >= 30;
}

export async function recordFailure(username: string, ip: string) {
  await query(`INSERT INTO auth_failures (key) VALUES ($1), ($2)`, [`u:${username.toLowerCase()}`, `ip:${ip}`]);
}

// ---- Sessions --------------------------------------------------------------------

export function sessionCookieName(): string {
  // The __Host- prefix pins the cookie to this exact origin over HTTPS.
  return process.env.VERCEL ? '__Host-op_session' : 'op_session';
}

function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export async function createSession(userId: number) {
  const token = randomBytes(32).toString('base64url');
  const h = await headers();
  await query(
    `INSERT INTO sessions (token_hash, user_id, expires_at, user_agent)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, $4)`,
    [sha256(token), userId, String(SESSION_DAYS), (h.get('user-agent') || '').slice(0, 200)],
  );
  const jar = await cookies();
  jar.set(sessionCookieName(), token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL),
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (token) await query(`DELETE FROM sessions WHERE token_hash = $1`, [sha256(token)]);
  jar.delete(sessionCookieName());
}

export type UserSettings = {
  fields?: string[];
  topics?: string[];
  keywords?: string[];
  theme?: 'system' | 'light' | 'dark';
};

export type SessionUser = {
  id: number;
  username: string;
  onboarded: boolean;
  settings: UserSettings;
  createdAt: string;
};

/** The signed-in user for this request, or null. Cached per request. */
export const getUser = cache(async (): Promise<SessionUser | null> => {
  const jar = await cookies();
  const token = jar.get(sessionCookieName())?.value;
  if (!token || token.length > 100) return null;
  const row = await queryOne<{
    id: number;
    username: string;
    onboarded: boolean;
    settings: unknown;
    created_at: unknown;
    renew: boolean;
  }>(
    `SELECT u.id, u.username, u.onboarded, u.settings, u.created_at,
            (s.last_seen_at < now() - interval '1 day') AS renew
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [sha256(token)],
  );
  if (!row) return null;
  if (row.renew) {
    // Sliding expiry: active sessions stay alive; idle ones lapse after 30 days.
    await query(
      `UPDATE sessions SET last_seen_at = now(), expires_at = now() + ($2 || ' days')::interval WHERE token_hash = $1`,
      [sha256(token), String(SESSION_DAYS)],
    );
  }
  return {
    id: row.id,
    username: row.username,
    onboarded: row.onboarded,
    settings: asJson<UserSettings>(row.settings, {}),
    createdAt: String(row.created_at),
  };
});

export async function requireUser(): Promise<SessionUser> {
  const user = await getUser();
  if (!user) redirect('/login');
  return user;
}

export async function requireOnboardedUser(): Promise<SessionUser> {
  const user = await requireUser();
  if (!user.onboarded) redirect('/welcome');
  return user;
}

/** For JSON route handlers: same-origin check plus a signed-in user. */
export async function apiUser(req: Request): Promise<SessionUser | Response> {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    const origin = req.headers.get('origin');
    if (origin) {
      const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
      try {
        if (new URL(origin).host !== host) return Response.json({ error: 'Bad origin' }, { status: 403 });
      } catch {
        return Response.json({ error: 'Bad origin' }, { status: 403 });
      }
    }
  }
  const user = await getUser();
  if (!user) return Response.json({ error: 'Not signed in' }, { status: 401 });
  return user;
}
