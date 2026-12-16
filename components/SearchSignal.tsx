'use client';
import { useEffect } from 'react';
import { track } from '@/lib/client';

/** Searches tell the feed what you're looking for right now. */
export function SearchSignal({ q, topic }: { q: string; topic?: string }) {
  useEffect(() => {
    track({ t: 'search', q, s: 'search', tp: topic || undefined });
  }, [q, topic]);
  return null;
}
