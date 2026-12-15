'use client';
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { api } from '@/lib/client';
import { BookmarkSimple, Check, Plus, Trash } from './icons';
import { useToast } from './Toaster';

export type Group = { id: number; name: string; count: number };
type SaveState = { saved: boolean; note: string | null; isRead?: boolean; collections: number[] };

// One shared copy of the reader's groups for every save button on the page.
let groupsCache: Group[] | null = null;
let groupsPromise: Promise<Group[]> | null = null;
function loadGroups(force = false): Promise<Group[]> {
  if (groupsCache && !force) return Promise.resolve(groupsCache);
  groupsPromise ??= api<{ collections: Group[] }>('/api/collections')
    .then((r) => (groupsCache = r.collections))
    .finally(() => (groupsPromise = null));
  return groupsPromise;
}

export const NOTE_LIMIT = 140;
export function noteLength(s: string) {
  return [...s].length;
}

export type SaveHandle = { toggle: () => void };

type Props = {
  paperId: number;
  saved: boolean;
  surface: string;
  onChange?: (saved: boolean) => void;
  below?: boolean;
  showKey?: boolean;
  compact?: boolean;
  ref?: Ref<SaveHandle>;
};

export function SaveButton({ paperId, saved: initial, surface, onChange, below, showKey, compact, ref }: Props) {
  const [saved, setSaved] = useState(initial);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<SaveState | null>(null);
  const [groups, setGroups] = useState<Group[]>(groupsCache ?? []);
  const [note, setNote] = useState('');
  const [newGroup, setNewGroup] = useState('');
  const [error, setError] = useState<string | null>(null);
  const wrap = useRef<HTMLSpanElement>(null);
  const noteDirty = useRef(false);
  const { show } = useToast();

  useEffect(() => setSaved(initial), [initial]);

  const persistNote = useCallback(async () => {
    if (!noteDirty.current) return;
    noteDirty.current = false;
    try {
      const s = await api<SaveState>('/api/saves', { method: 'PATCH', body: { paperId, note } });
      setState(s);
    } catch (e) {
      show((e as Error).message);
    }
  }, [paperId, note, show]);

  const close = useCallback(() => {
    void persistNote();
    setOpen(false);
    setError(null);
  }, [persistNote]);

  const openPopover = useCallback(async () => {
    setOpen(true);
    loadGroups().then(setGroups).catch(() => {});
  }, []);

  const save = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      const s = await api<SaveState>('/api/saves', { body: { paperId, surface } });
      setSaved(true);
      setState(s);
      setNote(s.note ?? '');
      onChange?.(true);
      void openPopover();
    } catch (e) {
      show((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [busy, paperId, surface, onChange, openPopover, show]);

  const unsave = useCallback(async () => {
    setOpen(false);
    setSaved(false);
    onChange?.(false);
    try {
      await api(`/api/saves?paperId=${paperId}`, { method: 'DELETE' });
      groupsCache = null;
      show('Removed from your library.', [{ label: 'Undo', run: () => void save() }]);
    } catch (e) {
      setSaved(true);
      show((e as Error).message);
    }
  }, [paperId, onChange, save, show]);

  const toggle = useCallback(() => {
    if (!saved) void save();
    else if (open) close();
    else {
      void openPopover();
      if (!state) api<SaveState>('/api/saves', { body: { paperId, surface } }).then((s) => { setState(s); setNote(s.note ?? ''); }).catch(() => {});
    }
  }, [saved, open, save, close, openPopover, state, paperId, surface]);

  useImperativeHandle(ref, () => ({ toggle }), [toggle]);

  // Close on outside click and Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, close]);

  const toggleGroup = async (id: number) => {
    const current = state?.collections ?? [];
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    setState((s) => (s ? { ...s, collections: next } : s));
    try {
      const s = await api<SaveState>('/api/saves', { method: 'PATCH', body: { paperId, collections: next } });
      setState(s);
      groupsCache = null;
    } catch (e) {
      show((e as Error).message);
    }
  };

  const addGroup = async () => {
    const name = newGroup.trim();
    if (!name) return;
    setError(null);
    try {
      const { collection } = await api<{ collection: Group }>('/api/collections', { body: { name } });
      const list = await loadGroups(true);
      setGroups(list);
      setNewGroup('');
      if (!(state?.collections ?? []).includes(collection.id)) await toggleGroup(collection.id);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const len = noteLength(note);
  return (
    <span className="save-anchor" ref={wrap}>
      <button
        type="button"
        className={`link-btn${saved ? ' on' : ''}`}
        onClick={toggle}
        aria-pressed={saved}
        aria-expanded={open}
        disabled={busy}
        title={saved ? 'Saved — edit groups and note' : 'Save to library'}
      >
        <BookmarkSimple size={19} weight={saved ? 'fill' : 'regular'} />
        {!compact ? <span className="lb-text">{saved ? 'Saved' : 'Save'}</span> : null}
        {showKey ? <kbd>S</kbd> : null}
      </button>
      {open ? (
        <div className={`popover${below ? ' below' : ''}`} role="dialog" aria-label="Saved paper options">
          <h4>
            <Check size={16} weight="bold" /> In your library
          </h4>
          <span className="label">Groups</span>
          <div className="group-list">
            {groups.length === 0 ? <span className="hint">No groups yet. Make one below.</span> : null}
            {groups.map((g) => (
              <label key={g.id} className="group-opt">
                <input type="checkbox" checked={(state?.collections ?? []).includes(g.id)} onChange={() => void toggleGroup(g.id)} />
                <span>{g.name}</span>
              </label>
            ))}
          </div>
          <div className="new-group">
            <input
              className="input" placeholder="New group" value={newGroup} maxLength={60}
              onChange={(e) => setNewGroup(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void addGroup();
                }
              }}
            />
            <button type="button" className="btn ghost small" onClick={() => void addGroup()} aria-label="Add group">
              <Plus size={15} />
            </button>
          </div>
          {error ? <p className="error-text" style={{ margin: '0 0 8px' }}>{error}</p> : null}
          <label className="label" htmlFor={`note-${paperId}`}>
            Note
          </label>
          <textarea
            id={`note-${paperId}`}
            className="textarea"
            placeholder="Why it matters, what to check…"
            value={note}
            onChange={(e) => {
              const v = e.target.value.replace(/\n/g, ' ');
              if (noteLength(v) <= NOTE_LIMIT) {
                setNote(v);
                noteDirty.current = true;
              }
            }}
            onBlur={() => void persistNote()}
          />
          <div className="popover-foot">
            <button type="button" className="link-btn" onClick={() => void unsave()}>
              <Trash size={16} /> <span className="lb-text">Remove</span>
            </button>
            <span className={`counter${len >= NOTE_LIMIT ? ' over' : ''}`}>
              {len}/{NOTE_LIMIT}
            </span>
            <button type="button" className="btn small" onClick={close}>
              Done
            </button>
          </div>
        </div>
      ) : null}
    </span>
  );
}
