import { apiUser } from '@/lib/auth';
import { queryOne, toNum } from '@/lib/db';
import { rankFeed } from '@/lib/reco/feed';
import { scheduleRefresh } from '@/lib/refresh';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function ids(s: string | null): number[] {
  return (s ?? '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(-400);
}

export async function GET(req: Request) {
  const user = await apiUser(req, 'feed');
  if (user instanceof Response) return user;
  const url = new URL(req.url);
  const exclude = ids(url.searchParams.get('exclude'));
  const limit = Math.min(20, Math.max(1, Number(url.searchParams.get('n')) || 8));
  const result = await rankFeed(user, { exclude, recent: exclude.slice(-6), limit });
  let indexed: number | undefined;
  if (result.empty) {
    const row = await queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM papers`);
    indexed = toNum(row?.n);
    await scheduleRefresh(indexed < 200);
  } else {
    await scheduleRefresh();
  }
  return Response.json({ ...result, indexed }, { headers: { 'Cache-Control': 'no-store' } });
}
