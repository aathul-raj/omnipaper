import { apiUser } from '@/lib/auth';
import { query, queryOne } from '@/lib/db';
import { applyEvents } from '@/lib/reco/learn';

export const dynamic = 'force-dynamic';

async function body(req: Request): Promise<Record<string, unknown>> {
  try {
    return (await req.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const SURFACES = new Set(['feed', 'trending', 'search', 'library', 'reader', 'paper']);

function pid(v: unknown): number | null {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

async function state(userId: number, paperId: number) {
  const row = await queryOne<{ note: string | null; is_read: boolean; collections: number[] | null }>(
    `SELECT s.note, s.is_read,
            (SELECT array_agg(collection_id) FROM collection_items ci WHERE ci.user_id = s.user_id AND ci.paper_id = s.paper_id) AS collections
       FROM saves s WHERE s.user_id = $1 AND s.paper_id = $2`,
    [userId, paperId],
  );
  if (!row) return { saved: false, note: null, isRead: false, collections: [] as number[] };
  return { saved: true, note: row.note, isRead: row.is_read, collections: (row.collections ?? []).map(Number) };
}

/** Save a paper (idempotent). */
export async function POST(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const b = await body(req);
  const paperId = pid(b.paperId);
  if (!paperId) return Response.json({ error: 'paperId required' }, { status: 400 });
  const inserted = await query(
    `INSERT INTO saves (user_id, paper_id) SELECT $1, $2 WHERE EXISTS (SELECT 1 FROM papers WHERE id = $2)
     ON CONFLICT DO NOTHING RETURNING paper_id`,
    [user.id, paperId],
  );
  if (inserted.length) await applyEvents(user.id, [{ t: 'save', p: paperId, s: SURFACES.has(String(b.surface)) ? String(b.surface) : undefined }], user.settings);
  return Response.json(await state(user.id, paperId));
}

/** Update note, read status, or group membership. */
export async function PATCH(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const b = await body(req);
  const paperId = pid(b.paperId);
  if (!paperId) return Response.json({ error: 'paperId required' }, { status: 400 });
  const current = await state(user.id, paperId);
  if (!current.saved) return Response.json({ error: 'Not saved' }, { status: 404 });

  if (b.note !== undefined) {
    const note = typeof b.note === 'string' ? b.note.replace(/\s+/g, ' ').trim() : '';
    if ([...note].length > 140) return Response.json({ error: 'Notes are limited to 140 characters.' }, { status: 400 });
    await query(`UPDATE saves SET note = $3, updated_at = now() WHERE user_id = $1 AND paper_id = $2`, [user.id, paperId, note || null]);
    if (note && !current.note) await applyEvents(user.id, [{ t: 'note', p: paperId }], user.settings);
  }
  if (typeof b.isRead === 'boolean') {
    await query(`UPDATE saves SET is_read = $3, updated_at = now() WHERE user_id = $1 AND paper_id = $2`, [user.id, paperId, b.isRead]);
  }
  if (Array.isArray(b.collections)) {
    const wanted = [...new Set(b.collections.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 50);
    await query(`DELETE FROM collection_items WHERE user_id = $1 AND paper_id = $2 AND NOT (collection_id = ANY($3::int[]))`, [user.id, paperId, wanted]);
    if (wanted.length) {
      await query(
        `INSERT INTO collection_items (collection_id, user_id, paper_id)
         SELECT c.id, $1, $2 FROM collections c WHERE c.user_id = $1 AND c.id = ANY($3::int[])
         ON CONFLICT DO NOTHING`,
        [user.id, paperId, wanted],
      );
    }
  }
  return Response.json(await state(user.id, paperId));
}

/** Remove from library. */
export async function DELETE(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const paperId = pid(new URL(req.url).searchParams.get('paperId'));
  if (!paperId) return Response.json({ error: 'paperId required' }, { status: 400 });
  const removed = await query(`DELETE FROM saves WHERE user_id = $1 AND paper_id = $2 RETURNING paper_id`, [user.id, paperId]);
  if (removed.length) await applyEvents(user.id, [{ t: 'unsave', p: paperId }], user.settings);
  return Response.json({ saved: false });
}
