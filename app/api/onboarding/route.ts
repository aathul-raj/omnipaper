import { apiUser } from '@/lib/auth';
import { query, toDate } from '@/lib/db';
import { TOPIC_BY_ID, topicsOfField } from '@/lib/taxonomy';
import { texToHtml } from '@/lib/tex';

export const dynamic = 'force-dynamic';

/** A spread of recent, well-received papers for the "pick a few" step. */
export async function GET(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const url = new URL(req.url);
  const topics = (url.searchParams.get('topics') ?? '').split(',').filter((t) => TOPIC_BY_ID.has(t));
  const fields = (url.searchParams.get('fields') ?? '').split(',').filter(Boolean);
  const pool = topics.length ? topics : fields.flatMap((f) => topicsOfField(f).map((t) => t.id));
  if (!pool.length) return Response.json({ papers: [] });
  const per = pool.length >= 10 ? 1 : pool.length >= 5 ? 2 : 4;
  const rows = await query<{ id: number; title: string; source: string; venue: string | null; published_at: unknown; topic: string }>(
    `SELECT p.id, p.title, p.source, p.venue, p.published_at, t AS topic
       FROM unnest($1::text[]) AS t
       JOIN LATERAL (
         SELECT id, title, source, venue, published_at FROM papers
          WHERE topics[1] = t AND published_at > now() - interval '45 days' * age_scale AND length(title) < 180
          ORDER BY attention DESC, random() LIMIT $2
       ) p ON true`,
    [pool, per],
  );
  // Interleave topics so the grid isn't blocky, then cap.
  const byTopic = new Map<string, typeof rows>();
  for (const r of rows) byTopic.set(r.topic, [...(byTopic.get(r.topic) ?? []), r]);
  const out: typeof rows = [];
  const seen = new Set<number>();
  for (let round = 0; out.length < 12 && round < 4; round++) {
    for (const list of byTopic.values()) {
      const r = list[round];
      if (r && !seen.has(r.id) && out.length < 12) {
        seen.add(r.id);
        out.push(r);
      }
    }
  }
  return Response.json({
    papers: out.map((r) => ({ id: r.id, title: r.title, titleHtml: texToHtml(r.title), source: r.source, venue: r.venue, publishedAt: toDate(r.published_at).toISOString(), topic: r.topic })),
  });
}
