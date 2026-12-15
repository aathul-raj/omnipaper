import { apiUser } from '@/lib/auth';
import { toBibtex } from '@/lib/bibtex';
import { savedPapers, type LibraryView } from '@/lib/library';
import { getCards } from '@/lib/papers';

export const dynamic = 'force-dynamic';

/** BibTeX for one paper (?paper=ID) or a library view (?view=all|unread|unfiled|<groupId>). */
export async function GET(req: Request) {
  const user = await apiUser(req);
  if (user instanceof Response) return user;
  const url = new URL(req.url);
  const paper = Number(url.searchParams.get('paper'));
  let entries: string[];
  let name = 'omnipaper';
  if (Number.isInteger(paper) && paper > 0) {
    entries = (await getCards([paper], user.id)).map(toBibtex);
    name = `omnipaper-${paper}`;
  } else {
    const raw = url.searchParams.get('view') ?? 'all';
    const v = /^(all|unread|unfiled|\d{1,10})$/.test(raw) ? raw : 'all';
    const view: LibraryView =
      v === 'unread' ? { kind: 'unread' } : v === 'unfiled' ? { kind: 'unfiled' } : /^\d+$/.test(v) ? { kind: 'group', id: Number(v) } : { kind: 'all' };
    entries = (await savedPapers(user.id, view)).map(toBibtex);
    name = `omnipaper-${v}`;
  }
  const text = entries.join('\n\n') + '\n';
  const download = url.searchParams.get('download') !== '0';
  return new Response(text, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      ...(download ? { 'Content-Disposition': `attachment; filename="${name}.bib"` } : {}),
      'Cache-Control': 'no-store',
    },
  });
}
