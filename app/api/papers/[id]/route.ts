import { apiUser } from '@/lib/auth';
import { getPaper, relatedPapers } from '@/lib/papers';

export const dynamic = 'force-dynamic';

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return Response.json({ error: 'Not found' }, { status: 404 });
  const [paper, related] = await Promise.all([getPaper(id, user.id), relatedPapers(id, user.id, 6)]);
  if (!paper) return Response.json({ error: 'Not found' }, { status: 404 });
  return Response.json({ paper, related });
}
