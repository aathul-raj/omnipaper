import { apiUser } from '@/lib/auth';
import { applyEvents, type LearnEvent } from '@/lib/reco/learn';
import { TOPIC_BY_ID } from '@/lib/taxonomy';

export const dynamic = 'force-dynamic';

const CLIENT_KINDS = new Set(['view', 'expand', 'open', 'read', 'pdf', 'revisit', 'cite', 'search']);
const SURFACES = new Set(['feed', 'trending', 'search', 'library', 'reader', 'paper']);

export async function POST(req: Request) {
  const user = await apiUser(req, 'events');
  if (user instanceof Response) return user;
  let body: { events?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const raw = Array.isArray(body.events) ? body.events.slice(0, 120) : [];
  const events: LearnEvent[] = [];
  for (const e of raw as Record<string, unknown>[]) {
    if (!e || typeof e !== 'object' || !CLIENT_KINDS.has(String(e.t))) continue;
    const ev: LearnEvent = { t: e.t as LearnEvent['t'] };
    if (e.p !== undefined) {
      const p = Number(e.p);
      if (!Number.isInteger(p) || p <= 0) continue;
      ev.p = p;
    }
    if (ev.t !== 'search' && !ev.p) continue;
    if (e.d !== undefined) ev.d = Math.max(0, Math.min(3_600_000, Number(e.d) || 0));
    if (e.c !== undefined) ev.c = Math.max(0, Math.min(10_000, Number(e.c) || 0));
    if (e.x) ev.x = 1;
    if (typeof e.q === 'string') ev.q = e.q.slice(0, 200);
    if (typeof e.s === 'string' && SURFACES.has(e.s)) ev.s = e.s;
    if (ev.t === 'search' && typeof e.tp === 'string' && TOPIC_BY_ID.has(e.tp)) ev.tp = e.tp;
    events.push(ev);
  }
  if (events.length) await applyEvents(user.id, events, user.settings);
  return Response.json({ ok: true, accepted: events.length });
}
