import { createHash, timingSafeEqual } from 'node:crypto';
import { runIngest } from '@/lib/ingest';

export const dynamic = 'force-dynamic';
// Hobby functions on Fluid compute may run up to 300 s (vercel.json sets "fluid": true).
export const maxDuration = 300;

const digest = (s: string) => createHash('sha256').update(s).digest();

/**
 * Called by Vercel Cron six times a day (see vercel.json; Hobby allows each
 * cron job to run once a day, so there are six of them). One run has time
 * for every source that is due. Vercel sends CRON_SECRET as a bearer token;
 * anything else is refused. In production the secret is required, so the
 * endpoint can't be used to make the deployment do work on demand.
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    if (process.env.VERCEL_ENV === 'production') return Response.json({ error: 'CRON_SECRET is not set' }, { status: 503 });
  } else if (!timingSafeEqual(digest(req.headers.get('authorization') ?? ''), digest(`Bearer ${secret}`))) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const report = await runIngest({ budgetMs: 260_000 });
  return Response.json(report);
}
