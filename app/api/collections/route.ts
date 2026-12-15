import { apiUser } from '@/lib/auth';
import { query, queryOne, toNum } from '@/lib/db';
import { listCollections } from '@/lib/library';

export const dynamic = 'force-dynamic';

function cleanName(v: unknown): string | null {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s.length >= 1 && s.length <= 60 ? s : null;
}

export async function GET(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  return Response.json({ collections: await listCollections(user.id) });
}

export async function POST(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = cleanName(b.name);
  if (!name) return Response.json({ error: 'Group names need 1–60 characters.' }, { status: 400 });
  const count = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM collections WHERE user_id = $1`, [user.id]);
  if (toNum(count?.n) >= 200) return Response.json({ error: 'That is a lot of groups. Remove some first.' }, { status: 400 });
  const row = await queryOne<{ id: number; name: string }>(
    `INSERT INTO collections (user_id, name) VALUES ($1, $2)
     ON CONFLICT (user_id, lower(name)) DO UPDATE SET name = collections.name
     RETURNING id, name`,
    [user.id, name],
  );
  return Response.json({ collection: { id: row!.id, name: row!.name, count: 0 } });
}

export async function PATCH(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const name = cleanName(b.name);
  const id = Number(b.id);
  if (!name || !Number.isInteger(id)) return Response.json({ error: 'Invalid name' }, { status: 400 });
  try {
    await query(`UPDATE collections SET name = $3 WHERE id = $1 AND user_id = $2`, [id, user.id, name]);
  } catch {
    return Response.json({ error: 'You already have a group with that name.' }, { status: 409 });
  }
  return Response.json({ ok: true });
}

export async function DELETE(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const id = Number(new URL(req.url).searchParams.get('id'));
  if (!Number.isInteger(id)) return Response.json({ error: 'id required' }, { status: 400 });
  await query(`DELETE FROM collections WHERE id = $1 AND user_id = $2`, [id, user.id]);
  return Response.json({ ok: true });
}
