import { indexStatus } from '@/lib/ingest';

export const dynamic = 'force-dynamic';

export async function GET() {
  const s = await indexStatus();
  return Response.json(
    { total: s.total, week: s.week, day: s.day, lastRunAt: s.lastRunAt, sources: s.sources, jobs: s.jobs.map(({ id, label, lastOk, lastError, lastAdded }) => ({ id, label, lastOk, lastError, lastAdded })) },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
