import type { UserSettings } from './auth';
import { FIELD_BY_ID, TOPIC_BY_ID } from './taxonomy';

export type InterestInput = { fields: string[]; topics: string[]; keywords: string[] };

export function sanitizeInterests(input: InterestInput): Required<Pick<UserSettings, 'fields' | 'topics' | 'keywords'>> {
  const fields = [...new Set((input.fields ?? []).filter((f) => FIELD_BY_ID.has(f)))].slice(0, 13);
  const topics = [...new Set((input.topics ?? []).filter((t) => TOPIC_BY_ID.has(t)))].slice(0, 80);
  // Topics imply their fields.
  for (const t of topics) {
    const f = TOPIC_BY_ID.get(t)!.field;
    if (!fields.includes(f)) fields.push(f);
  }
  const keywords = [...new Set((input.keywords ?? []).map((k) => String(k).replace(/\s+/g, ' ').trim().slice(0, 60)).filter(Boolean))].slice(0, 20);
  return { fields, topics, keywords };
}
