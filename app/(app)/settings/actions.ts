'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { confirmPassword, createSession, destroySession, hashPassword, requireUser, validatePassword, type UserSettings } from '@/lib/auth';
import { TOPIC_BY_ID } from '@/lib/taxonomy';
import { query } from '@/lib/db';
import { sanitizeInterests, type InterestInput } from '@/lib/interests';
import { resetModel } from '@/lib/reco/learn';
import { loadModel, saveModel, seedFromSettings } from '@/lib/reco/model';
import { forgetTerm, muteAuthor, muteTopic } from '@/lib/reco/mutes';

export async function updateInterests(input: InterestInput): Promise<{ ok?: boolean; error?: string }> {
  const user = await requireUser();
  const clean = sanitizeInterests(input);
  if (!clean.fields.length) return { error: 'Keep at least one field.' };
  const settings: UserSettings = { ...user.settings, ...clean };
  await query(`UPDATE users SET settings = $2::jsonb WHERE id = $1`, [user.id, JSON.stringify(settings)]);
  const m = await loadModel(user.id, settings);
  await saveModel(user.id, seedFromSettings(m, settings, user.settings));
  revalidatePath('/settings');
  return { ok: true };
}

export async function resetRecommendations() {
  const user = await requireUser();
  await resetModel(user.id, user.settings);
  await query(`DELETE FROM impressions WHERE user_id = $1 AND (flags & (16 | 32)) = 0`, [user.id]);
  revalidatePath('/settings');
}

export async function forgetTermAction(term: string) {
  const user = await requireUser();
  await forgetTerm(user.id, user.settings, String(term).slice(0, 80));
  revalidatePath('/settings');
}

export async function unmuteTopicAction(topic: string) {
  const user = await requireUser();
  if (!TOPIC_BY_ID.has(String(topic))) return;
  await muteTopic(user.id, user.settings, String(topic), false);
  revalidatePath('/settings');
}

export async function unmuteAuthorAction(author: string) {
  const user = await requireUser();
  await muteAuthor(user.id, user.settings, String(author).slice(0, 120), false);
  revalidatePath('/settings');
}

export type FormState = { error?: string; ok?: string };

export async function changePassword(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const current = String(form.get('current') ?? '');
  const next = String(form.get('next') ?? '');
  const check = await confirmPassword(user, current);
  if (check === 'locked') return { error: 'Too many attempts. Wait fifteen minutes and try again.' };
  if (check === 'wrong') return { error: 'Your current password is incorrect.' };
  const err = validatePassword(next, user.username);
  if (err) return { error: err };
  await query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [user.id, await hashPassword(next)]);
  // Changing the password signs out every other session.
  await query(`DELETE FROM sessions WHERE user_id = $1`, [user.id]);
  await createSession(user.id);
  return { ok: 'Password changed. Other sessions were signed out.' };
}

export async function signOutEverywhere() {
  const user = await requireUser();
  await query(`DELETE FROM sessions WHERE user_id = $1`, [user.id]);
  await destroySession();
  redirect('/login');
}

export async function deleteAccount(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const confirm = String(form.get('confirm') ?? '').trim();
  const password = String(form.get('password') ?? '');
  if (confirm.toLowerCase() !== user.username.toLowerCase()) return { error: 'Type your username exactly to confirm.' };
  const check = await confirmPassword(user, password);
  if (check === 'locked') return { error: 'Too many attempts. Wait fifteen minutes and try again.' };
  if (check === 'wrong') return { error: 'Password is incorrect.' };
  // Counters on papers keep their history; the person's own data is removed.
  // Sessions, reading history, the model, groups and notes go with the user row.
  await query(`DELETE FROM collection_items WHERE user_id = $1`, [user.id]);
  await query(`DELETE FROM saves WHERE user_id = $1`, [user.id]);
  await query(`DELETE FROM users WHERE id = $1`, [user.id]);
  await query(`DELETE FROM auth_failures WHERE key = $1`, [`u:${user.username.toLowerCase()}`]);
  await query(`DELETE FROM rate_hits WHERE key LIKE $1`, [`%:${user.id}`]);
  await destroySession().catch(() => {});
  redirect('/');
}
