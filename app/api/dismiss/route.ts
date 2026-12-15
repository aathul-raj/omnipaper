import { apiUser } from '@/lib/auth';
import { applyEvents } from '@/lib/reco/learn';
import { muteAuthor, muteTopic } from '@/lib/reco/mutes';
import { TOPIC_BY_ID } from '@/lib/taxonomy';

export const dynamic = 'force-dynamic';

type Body = { paperId?: unknown; scope?: unknown; value?: unknown };

async function handle(req: Request, on: boolean) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const b = (await req.json().catch(() => ({}))) as Body;
  const scope = b.scope === 'topic' || b.scope === 'author' ? b.scope : 'paper';
  if (scope === 'topic') {
    const topic = String(b.value ?? '');
    if (!TOPIC_BY_ID.has(topic)) return Response.json({ error: 'Unknown topic' }, { status: 400 });
    await muteTopic(user.id, user.settings, topic, on);
    return Response.json({ ok: true });
  }
  if (scope === 'author') {
    const author = String(b.value ?? '').trim();
    if (!author) return Response.json({ error: 'Author required' }, { status: 400 });
    await muteAuthor(user.id, user.settings, author, on);
    return Response.json({ ok: true });
  }
  const paperId = Number(b.paperId);
  if (!Number.isInteger(paperId) || paperId <= 0) return Response.json({ error: 'paperId required' }, { status: 400 });
  await applyEvents(user.id, [{ t: on ? 'dismiss' : 'undismiss', p: paperId }], user.settings);
  return Response.json({ ok: true });
}

/** Not interested (paper), or mute a topic / author. */
export async function POST(req: Request) {
  return handle(req, true);
}

/** Undo. */
export async function DELETE(req: Request) {
  return handle(req, false);
}
