'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '@/lib/client';
import { authorLine, formatDate, sourceName } from '@/lib/format';
import type { Collection, SavedItem } from '@/lib/library';
import { topicLabel } from '@/lib/taxonomy';
import { Check, Circle, DownloadSimple, PencilSimple, Plus, Trash } from './icons';
import { useReader } from './Reader';
import { NOTE_LIMIT, noteLength } from './SaveButton';
import { useToast } from './Toaster';
import { Rich } from './Rich';

type Props = {
  items: SavedItem[];
  groups: Collection[];
  counts: { all: number; unread: number; unfiled: number };
  view: string; // all | unread | unfiled | <id>
};

export function Library({ items: initial, groups: initialGroups, counts, view }: Props) {
  const [items, setItems] = useState(initial);
  const [groups, setGroups] = useState(initialGroups);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const router = useRouter();
  const { show } = useToast();
  const current = /^\d+$/.test(view) ? groups.find((g) => g.id === Number(view)) : undefined;
  const title = current ? current.name : view === 'unread' ? 'To read' : view === 'unfiled' ? 'Not in a group' : 'Everything saved';

  const patch = async (paperId: number, body: Record<string, unknown>) => {
    const s = await api<{ note: string | null; isRead: boolean; collections: number[] }>('/api/saves', {
      method: 'PATCH',
      body: { paperId, ...body },
    });
    setItems((cur) => cur.map((it) => (it.id === paperId ? { ...it, note: s.note, isRead: s.isRead, collections: s.collections } : it)));
    return s;
  };

  const createGroup = async () => {
    const name = newName.trim();
    if (!name) return;
    try {
      const { collection } = await api<{ collection: Collection }>('/api/collections', { body: { name } });
      setGroups((g) => (g.some((x) => x.id === collection.id) ? g : [...g, collection].sort((a, b) => a.name.localeCompare(b.name))));
      setNewName('');
    } catch (e) {
      show((e as Error).message);
    }
  };

  const rename = async (id: number) => {
    const name = renameValue.trim();
    setRenaming(null);
    if (!name) return;
    try {
      await api('/api/collections', { method: 'PATCH', body: { id, name } });
      setGroups((g) => g.map((x) => (x.id === id ? { ...x, name } : x)));
    } catch (e) {
      show((e as Error).message);
    }
  };

  const deleteGroup = async (id: number) => {
    try {
      await api(`/api/collections?id=${id}`, { method: 'DELETE' });
      show('Group deleted. Its papers are still saved.');
      router.push('/library');
      router.refresh();
    } catch (e) {
      show((e as Error).message);
    }
  };

  const remove = async (it: SavedItem) => {
    setItems((cur) => cur.filter((x) => x.id !== it.id));
    try {
      await api(`/api/saves?paperId=${it.id}`, { method: 'DELETE' });
      show('Removed from your library.', [
        {
          label: 'Undo',
          run: async () => {
            await api('/api/saves', { body: { paperId: it.id, surface: 'library' } });
            if (it.note || it.collections.length) await api('/api/saves', { method: 'PATCH', body: { paperId: it.id, note: it.note ?? '', collections: it.collections } });
            router.refresh();
            setItems((cur) => [it, ...cur]);
          },
        },
      ]);
    } catch (e) {
      show((e as Error).message);
    }
  };

  const exportHref = `/api/export?view=${encodeURIComponent(view)}`;
  return (
    <div className="library">
      <nav className="groups" aria-label="Library views">
        <Link href="/library" aria-current={view === 'all' ? 'true' : undefined}>
          <span className="g-name">Everything</span> <span className="mono muted">{counts.all}</span>
        </Link>
        <Link href="/library?view=unread" aria-current={view === 'unread' ? 'true' : undefined}>
          <span className="g-name">To read</span> <span className="mono muted">{counts.unread}</span>
        </Link>
        <Link href="/library?view=unfiled" aria-current={view === 'unfiled' ? 'true' : undefined}>
          <span className="g-name">Not in a group</span> <span className="mono muted">{counts.unfiled}</span>
        </Link>
        <div className="divider" />
        {groups.map((g) =>
          renaming === g.id ? (
            <input
              key={g.id}
              className="input"
              style={{ padding: '4px 8px', fontSize: 15 }}
              autoFocus
              value={renameValue}
              maxLength={60}
              onChange={(e) => setRenameValue(e.target.value)}
              onBlur={() => void rename(g.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void rename(g.id);
                if (e.key === 'Escape') setRenaming(null);
              }}
            />
          ) : (
            <Link key={g.id} href={`/library?view=${g.id}`} aria-current={view === String(g.id) ? 'true' : undefined}>
              <span className="g-name">{g.name}</span> <span className="mono muted">{g.count}</span>
            </Link>
          ),
        )}
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          <input
            className="input"
            style={{ padding: '5px 8px', fontSize: 15 }}
            placeholder="New group"
            value={newName}
            maxLength={60}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void createGroup()}
          />
          <button className="btn ghost small" onClick={() => void createGroup()} aria-label="Create group">
            <Plus size={15} />
          </button>
        </div>
      </nav>

      <section style={{ minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', borderBottom: '1px solid var(--rule)', paddingBottom: 10 }}>
          <h2 style={{ margin: 0, fontWeight: 500, fontSize: 24 }}>{title}</h2>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {current ? (
              <>
                <button className="link-btn" onClick={() => { setRenaming(current.id); setRenameValue(current.name); }}>
                  <PencilSimple size={16} /> <span className="lb-text">Rename</span>
                </button>
                {confirmDelete ? (
                  <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center' }}>
                    <span className="hint">Delete this group?</span>
                    <button className="btn danger small" onClick={() => void deleteGroup(current.id)}>
                      Delete
                    </button>
                    <button className="btn ghost small" onClick={() => setConfirmDelete(false)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button className="link-btn" onClick={() => setConfirmDelete(true)}>
                    <Trash size={16} /> <span className="lb-text">Delete group</span>
                  </button>
                )}
              </>
            ) : null}
            {items.length ? (
              <a className="link-btn" href={exportHref}>
                <DownloadSimple size={16} /> <span className="lb-text">BibTeX</span>
              </a>
            ) : null}
          </div>
        </div>
        {items.length ? (
          <ul className="list">
            {items.map((it) => (
              <LibraryItem key={it.id} item={it} groups={groups} onPatch={patch} onRemove={remove} />
            ))}
          </ul>
        ) : (
          <div className="empty-state">
            <h2>{view === 'all' ? 'Nothing saved yet.' : 'Nothing here.'}</h2>
            <p>
              {view === 'all' ? (
                <>
                  Press <kbd>S</kbd> on any paper in <Link href="/feed">your feed</Link> to keep it here.
                </>
              ) : (
                'Papers you file here will appear in this list.'
              )}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

function LibraryItem({
  item,
  groups,
  onPatch,
  onRemove,
}: {
  item: SavedItem;
  groups: Collection[];
  onPatch: (id: number, body: Record<string, unknown>) => Promise<unknown>;
  onRemove: (it: SavedItem) => void;
}) {
  const reader = useReader();
  const { show } = useToast();
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState(item.note ?? '');
  const [showGroups, setShowGroups] = useState(false);

  const saveNote = async () => {
    setEditing(false);
    if ((item.note ?? '') === note) return;
    try {
      await onPatch(item.id, { note });
    } catch (e) {
      show((e as Error).message);
    }
  };
  const toggleGroup = async (gid: number) => {
    const next = item.collections.includes(gid) ? item.collections.filter((x) => x !== gid) : [...item.collections, gid];
    try {
      await onPatch(item.id, { collections: next });
    } catch (e) {
      show((e as Error).message);
    }
  };
  const len = noteLength(note);
  const inGroups = groups.filter((g) => item.collections.includes(g.id));
  return (
    <li className={`row no-rank lib-item${item.isRead ? ' read' : ''}`}>
      <div style={{ minWidth: 0 }}>
        <h3 className="row-title">
          <a
            href={`/paper/${item.id}`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              reader.open(item.id, 'library');
            }}
          >
            <Rich text={item.title} html={item.titleHtml} />
          </a>
        </h3>
        <div className="row-authors">{authorLine(item.authors, item.authorCount, 5)}</div>
        <div className="row-meta">
          <span className="mono">{sourceName(item.source, item.venue)}</span>
          <span className="mono">{formatDate(item.publishedAt)}</span>
          {item.topics[0] ? <span className="topic">{topicLabel(item.topics[0])}</span> : null}
          <span className="mono">saved {formatDate(item.savedAt)}</span>
        </div>

        {editing ? (
          <div style={{ marginTop: 10 }}>
            <textarea
              className="textarea"
              autoFocus
              value={note}
              placeholder="A line to your future self."
              onChange={(e) => {
                const v = e.target.value.replace(/\n/g, ' ');
                if (noteLength(v) <= NOTE_LIMIT) setNote(v);
              }}
              onBlur={() => void saveNote()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void saveNote();
                }
                if (e.key === 'Escape') {
                  setNote(item.note ?? '');
                  setEditing(false);
                }
              }}
            />
            <span className={`counter${len >= NOTE_LIMIT ? ' over' : ''}`}>
              {len}/{NOTE_LIMIT}
            </span>
          </div>
        ) : item.note ? (
          <p className="note" onClick={() => setEditing(true)} title="Edit note" style={{ cursor: 'text' }}>
            {item.note}
          </p>
        ) : (
          <p className="note empty" onClick={() => setEditing(true)}>
            Add a note…
          </p>
        )}

        <div className="row-foot">
          <button className={`link-btn${item.isRead ? ' on' : ''}`} onClick={() => void onPatch(item.id, { isRead: !item.isRead })}>
            {item.isRead ? <Check size={17} weight="bold" /> : <Circle size={17} />}
            <span className="lb-text">{item.isRead ? 'Read' : 'Mark as read'}</span>
          </button>
          <span className="save-anchor">
            <button className="link-btn" onClick={() => setShowGroups((s) => !s)} aria-expanded={showGroups}>
              <span className="lb-text">{inGroups.length ? inGroups.map((g) => g.name).join(', ') : 'Add to group'}</span>
            </button>
            {showGroups ? (
              <div className="popover below" onMouseLeave={() => setShowGroups(false)}>
                <span className="label">Groups</span>
                <div className="group-list">
                  {groups.length ? null : <span className="hint">Create a group in the column on the left.</span>}
                  {groups.map((g) => (
                    <label key={g.id} className="group-opt">
                      <input type="checkbox" checked={item.collections.includes(g.id)} onChange={() => void toggleGroup(g.id)} />
                      <span>{g.name}</span>
                    </label>
                  ))}
                </div>
                <div className="popover-foot">
                  <span />
                  <button className="btn small" onClick={() => setShowGroups(false)}>
                    Done
                  </button>
                </div>
              </div>
            ) : null}
          </span>
          {item.pdfUrl ? (
            <a className="link-btn" href={item.pdfUrl} target="_blank" rel="noopener noreferrer">
              <span className="lb-text">PDF</span>
            </a>
          ) : null}
          <span style={{ flex: 1 }} />
          <button className="link-btn" onClick={() => onRemove(item)} title="Remove from library">
            <Trash size={16} /> <span className="lb-text">Remove</span>
          </button>
        </div>
      </div>
    </li>
  );
}
