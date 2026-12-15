import { query, toDate, toNum } from './db';
import { CARD_COLUMNS, rowToCard, type PaperCard } from './papers';

export type Collection = { id: number; name: string; count: number };

export async function listCollections(userId: number): Promise<Collection[]> {
  const rows = await query<{ id: number; name: string; n: number }>(
    `SELECT c.id, c.name, count(ci.paper_id)::int AS n
       FROM collections c LEFT JOIN collection_items ci ON ci.collection_id = c.id
      WHERE c.user_id = $1 GROUP BY c.id ORDER BY lower(c.name)`,
    [userId],
  );
  return rows.map((r) => ({ id: r.id, name: r.name, count: toNum(r.n) }));
}

export type SavedItem = PaperCard & { note: string | null; isRead: boolean; collections: number[]; savedAt: string };

export type LibraryView = { kind: 'all' } | { kind: 'unread' } | { kind: 'unfiled' } | { kind: 'group'; id: number };

export async function savedPapers(userId: number, view: LibraryView): Promise<SavedItem[]> {
  const where =
    view.kind === 'unread'
      ? 'AND NOT s.is_read'
      : view.kind === 'unfiled'
        ? 'AND NOT EXISTS (SELECT 1 FROM collection_items ci WHERE ci.user_id = s.user_id AND ci.paper_id = s.paper_id)'
        : view.kind === 'group'
          ? 'AND EXISTS (SELECT 1 FROM collection_items ci WHERE ci.user_id = s.user_id AND ci.paper_id = s.paper_id AND ci.collection_id = $2)'
          : '';
  const rows = await query<Record<string, unknown>>(
    `SELECT ${CARD_COLUMNS}, true AS saved, s.note, s.is_read, s.created_at AS saved_at,
            (SELECT array_agg(ci.collection_id) FROM collection_items ci WHERE ci.user_id = s.user_id AND ci.paper_id = s.paper_id) AS collections
       FROM saves s JOIN papers p ON p.id = s.paper_id
      WHERE s.user_id = $1 ${where}
      ORDER BY s.created_at DESC LIMIT 1000`,
    view.kind === 'group' ? [userId, view.id] : [userId],
  );
  return rows.map((r) => ({
    ...rowToCard(r as Parameters<typeof rowToCard>[0]),
    note: (r.note as string | null) ?? null,
    isRead: Boolean(r.is_read),
    collections: ((r.collections as number[] | null) ?? []).map(Number),
    savedAt: toDate(r.saved_at).toISOString(),
  }));
}

export async function libraryCounts(userId: number) {
  const rows = await query<{ all: number; unread: number; unfiled: number }>(
    `SELECT count(*)::int AS all,
            count(*) FILTER (WHERE NOT is_read)::int AS unread,
            count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM collection_items ci WHERE ci.user_id = s.user_id AND ci.paper_id = s.paper_id))::int AS unfiled
       FROM saves s WHERE s.user_id = $1`,
    [userId],
  );
  const r = rows[0];
  return { all: toNum(r?.all), unread: toNum(r?.unread), unfiled: toNum(r?.unfiled) };
}
