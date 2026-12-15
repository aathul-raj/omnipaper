'use server';
import { redirect } from 'next/navigation';
import { requireUser, type UserSettings } from '@/lib/auth';
import { query } from '@/lib/db';
import { applyEvents } from '@/lib/reco/learn';
import { emptyModel, saveModel, seedFromSettings } from '@/lib/reco/model';
import { sanitizeInterests, type InterestInput } from '@/lib/interests';

export async function completeOnboarding(input: InterestInput & { picks: number[] }) {
  const user = await requireUser();
  const clean = sanitizeInterests(input);
  if (!clean.fields.length) return { error: 'Choose at least one field.' };
  const settings: UserSettings = { ...user.settings, ...clean };
  await query(`UPDATE users SET settings = $2::jsonb, onboarded = true WHERE id = $1`, [user.id, JSON.stringify(settings)]);
  await saveModel(user.id, seedFromSettings(emptyModel(), settings));
  const picks = [...new Set((input.picks ?? []).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 20);
  if (picks.length) await applyEvents(user.id, picks.map((p) => ({ t: 'pick' as const, p, s: 'onboarding' })), settings);
  redirect('/feed');
}
