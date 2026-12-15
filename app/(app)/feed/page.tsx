import type { Metadata } from 'next';
import { Feed } from '@/components/Feed';

export const metadata: Metadata = { title: 'For you' };

export default function FeedPage() {
  return <Feed />;
}
