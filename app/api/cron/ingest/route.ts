import { runIngest } from '@/lib/ingest';

export const dynamic = 'force-dynamic';
// Hobby functions on Fluid compute may run up to 300 s (vercel.json sets "fluid": true).
export const maxDuration = 300;

/**
 * Called by Vercel Cron six times a day (see vercel.json; Hobby allows each
 * cron job to run once a day, so there are six of them). One run has time
 * for every source that is due. When CRON_SECRET is set, Vercel
 * sends it as a bearer token and anything else is refused. Without it the
 * endpoint is open, which is harmless: runs are locked and only do work
 * that is due.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret && req.headers.get('authorization') !== `Bearer ${secret}`) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const report = await runIngest({ budgetMs: 260_000 });
  return Response.json(report);
}
