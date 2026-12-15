import type { Metadata } from 'next';
import { Library } from '@/components/Library';
import { requireOnboardedUser } from '@/lib/auth';
import { libraryCounts, listCollections, savedPapers, type LibraryView } from '@/lib/library';

export const metadata: Metadata = { title: 'Library' };

export default async function LibraryPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const user = await requireOnboardedUser();
  const { view: raw = 'all' } = await searchParams;
  const groups = await listCollections(user.id);
  const v = raw === 'unread' || raw === 'unfiled' || (/^\d+$/.test(raw) && groups.some((g) => g.id === Number(raw))) ? raw : 'all';
  const view: LibraryView = v === 'unread' ? { kind: 'unread' } : v === 'unfiled' ? { kind: 'unfiled' } : v === 'all' ? { kind: 'all' } : { kind: 'group', id: Number(v) };
  const [items, counts] = await Promise.all([savedPapers(user.id, view), libraryCounts(user.id)]);
  return (
    <div className="page" style={{ maxWidth: 1080 }}>
      <div className="page-head">
        <div>
          <h1>Library</h1>
          <p className="sub">Saved papers, sorted into groups, each with a note of up to 140 characters.</p>
        </div>
      </div>
      <div style={{ marginTop: 24 }}>
        <Library key={v} items={items} groups={groups} counts={counts} view={v} />
      </div>
    </div>
  );
}
