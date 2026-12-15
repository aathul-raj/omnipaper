import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { PaperArticle } from '@/components/Reader';
import { getUser } from '@/lib/auth';
import { getPaper, relatedPapers } from '@/lib/papers';
import { texToPlain } from '@/lib/tex';

type Params = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return { title: 'Paper' };
  const p = await getPaper(id, null).catch(() => null);
  return { title: p ? texToPlain(p.title) : 'Paper' };
}

export default async function PaperPage({ params }: Params) {
  const id = Number((await params).id);
  const user = await getUser();
  if (!user) redirect(`/login?next=/paper/${id}`);
  if (!user.onboarded) redirect('/welcome');
  if (!Number.isInteger(id) || id <= 0) notFound();
  const [paper, related] = await Promise.all([getPaper(id, user.id), relatedPapers(id, user.id, 6)]);
  if (!paper) notFound();
  return (
    <div className="page narrow" style={{ maxWidth: 780 }}>
      <PaperArticle paper={paper} related={related} surface="paper" />
    </div>
  );
}
