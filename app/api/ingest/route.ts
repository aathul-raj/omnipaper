import { apiUser } from '@/lib/auth';
import { queryOne, toNum } from '@/lib/db';
import { scheduleRefresh } from '@/lib/refresh';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** Lets a signed-in reader nudge ingestion when the index is empty or stale. */
export async function POST(req: Request) {
  const user = await apiUser(req, 'ingest');
  if (user instanceof Response) return user;
  const row = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM papers`);
  await scheduleRefresh(toNum(row?.n) < 300);
  return Response.json({ ok: true, total: toNum(row?.n) });
}
