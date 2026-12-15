import type { UserSettings } from '../auth';
import { loadModel, saveModel } from './model';

/** Explicit controls over the model: muting topics and authors, forgetting terms. */
export async function muteTopic(userId: number, settings: UserSettings, topic: string, on: boolean) {
  const m = await loadModel(userId, settings);
  m.muteTopics = on ? [...new Set([...m.muteTopics, topic])] : m.muteTopics.filter((t) => t !== topic);
  const [a, b] = m.topics[topic] ?? [1, 2];
  m.topics[topic] = on ? [a, b + 6] : [a, Math.max(1, b - 6)];
  await saveModel(userId, m);
}

export async function muteAuthor(userId: number, settings: UserSettings, author: string, on: boolean) {
  const m = await loadModel(userId, settings);
  const key = author.trim().slice(0, 120);
  if (!key) return;
  m.muteAuthors = on ? [...new Set([...m.muteAuthors, key])].slice(-300) : m.muteAuthors.filter((a) => a !== key);
  if (on) m.au[key] = Math.min(m.au[key] ?? 0, -1);
  else delete m.au[key];
  await saveModel(userId, m);
}

export async function forgetTerm(userId: number, settings: UserSettings, term: string) {
  const m = await loadModel(userId, settings);
  delete m.lt[term];
  delete m.st[term];
  m.kwStems = m.kwStems.filter((k) => k !== term);
  await saveModel(userId, m);
}
