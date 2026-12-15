'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, flush, track } from '@/lib/client';
import type { PaperCard } from '@/lib/papers';
import { topicLabel } from '@/lib/taxonomy';
import { FeedCard, type CardHandle } from './FeedCard';
import { useReader } from './Reader';
import { useToast } from './Toaster';

type FeedResponse = { items: PaperCard[]; empty: boolean; indexed?: number };
type Status = 'loading' | 'ready' | 'building' | 'end' | 'error';

const STORE_KEY = 'op-feed-v1';
const STORE_TTL = 30 * 60_000;
const IDLE_MS = 90_000;

export function Feed() {
  const [items, setItems] = useState<PaperCard[]>([]);
  const [status, setStatus] = useState<Status>('loading');
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<Set<number>>(new Set());
  const [indexed, setIndexed] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<number, CardHandle>());
  const loading = useRef(false);
  const exhausted = useRef(false);
  const itemsRef = useRef<PaperCard[]>([]);
  const viewed = useRef(new Set<number>());
  const dwell = useRef<{ id: number; acc: number; since: number | null } | null>(null);
  const lastInput = useRef(Date.now());
  const reader = useReader();
  const { show } = useToast();

  itemsRef.current = items;

  // ---- Loading ------------------------------------------------------------------
  const loadMore = useCallback(async (initial = false) => {
    if (loading.current || (exhausted.current && !initial)) return;
    loading.current = true;
    try {
      await flush(); // the next batch should reflect what was just read
      const have = itemsRef.current.map((p) => p.id);
      const res = await api<FeedResponse>(`/api/feed?n=8&exclude=${have.slice(-300).join(',')}`);
      if (res.empty) {
        if (!have.length) {
          setIndexed(res.indexed ?? 0);
          setStatus((res.indexed ?? 0) < 50 ? 'building' : 'end');
        } else {
          exhausted.current = true;
          setStatus('end');
        }
        return;
      }
      const seen = new Set(have);
      const fresh = res.items.filter((p) => !seen.has(p.id));
      if (!fresh.length) exhausted.current = true;
      setItems((cur) => [...cur, ...fresh]);
      setStatus('ready');
    } catch (e) {
      if (!itemsRef.current.length) setStatus('error');
      else show((e as Error).message);
    } finally {
      loading.current = false;
    }
  }, [show]);

  // Restore the session on return (e.g. after visiting the library), otherwise load.
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(STORE_KEY);
      if (raw) {
        const s = JSON.parse(raw) as { at: number; items: PaperCard[]; active: number; dismissed: number[] };
        if (Date.now() - s.at < STORE_TTL && s.items.length) {
          setItems(s.items);
          setDismissed(new Set(s.dismissed));
          setActive(s.active);
          setStatus('ready');
          s.items.slice(0, s.active).forEach((p) => viewed.current.add(p.id));
          requestAnimationFrame(() => {
            const el = scroller.current?.querySelector<HTMLElement>(`[data-idx="${s.active}"]`);
            el?.scrollIntoView({ behavior: 'instant' as ScrollBehavior });
          });
          return;
        }
      }
    } catch {
      // ignore broken session state
    }
    void loadMore(true);
  }, [loadMore]);

  useEffect(() => {
    if (status !== 'ready' || !items.length) return;
    const t = setTimeout(() => {
      try {
        const keep = items.slice(-60);
        const offset = items.length - keep.length;
        sessionStorage.setItem(
          STORE_KEY,
          JSON.stringify({ at: Date.now(), items: keep, active: Math.max(0, active - offset), dismissed: [...dismissed] }),
        );
      } catch {
        // storage full or unavailable
      }
    }, 300);
    return () => clearTimeout(t);
  }, [items, active, dismissed, status]);

  // While the index is being built (first deploy), poll until papers arrive.
  useEffect(() => {
    if (status !== 'building') return;
    void api('/api/ingest', { method: 'POST' }).catch(() => {});
    const t = setInterval(async () => {
      try {
        const s = await api<{ total: number }>('/api/status');
        setIndexed(s.total);
        if (s.total >= 50) {
          clearInterval(t);
          setStatus('loading');
          void loadMore(true);
        }
      } catch {
        // keep polling
      }
    }, 5000);
    return () => clearInterval(t);
  }, [status, loadMore]);

  // ---- Attention tracking ------------------------------------------------------------
  const finishView = useCallback(() => {
    const d = dwell.current;
    if (!d) return;
    const now = Date.now();
    if (d.since !== null) d.acc += now - d.since;
    const handle = cards.current.get(d.id);
    track({ t: 'view', p: d.id, d: Math.round(d.acc), c: handle?.visibleChars() ?? 900, x: handle?.wasExpanded() ? 1 : 0, s: 'feed' });
    dwell.current = null;
  }, []);

  const startView = useCallback(
    (id: number) => {
      if (dwell.current?.id === id) return;
      finishView();
      if (viewed.current.has(id)) track({ t: 'revisit', p: id, s: 'feed' });
      viewed.current.add(id);
      dwell.current = { id, acc: 0, since: document.visibilityState === 'visible' ? Date.now() : null };
    },
    [finishView],
  );

  useEffect(() => {
    const root = scroller.current;
    if (!root || status !== 'ready') return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && e.intersectionRatio >= 0.6) {
            const idx = Number((e.target as HTMLElement).dataset.idx);
            const p = itemsRef.current[idx];
            if (p) {
              setActive(idx);
              startView(p.id);
            }
          }
        }
      },
      { root, threshold: [0.6] },
    );
    root.querySelectorAll('[data-idx]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [items.length, status, startView]);

  // Pause the clock when the tab is hidden or the reader walks away.
  useEffect(() => {
    const pause = () => {
      const d = dwell.current;
      if (d && d.since !== null) {
        d.acc += Date.now() - d.since;
        d.since = null;
      }
    };
    const resume = () => {
      const d = dwell.current;
      if (d && d.since === null && document.visibilityState === 'visible') d.since = Date.now();
    };
    const onVis = () => (document.visibilityState === 'hidden' ? (pause(), finishView()) : resume());
    const onInput = () => {
      lastInput.current = Date.now();
      resume();
    };
    const idle = setInterval(() => {
      if (Date.now() - lastInput.current > IDLE_MS) pause();
    }, 2000);
    document.addEventListener('visibilitychange', onVis);
    const opts = { passive: true } as const;
    ['wheel', 'touchstart', 'keydown', 'mousemove', 'scroll'].forEach((ev) => window.addEventListener(ev, onInput, opts));
    window.addEventListener('pagehide', finishView);
    return () => {
      clearInterval(idle);
      document.removeEventListener('visibilitychange', onVis);
      ['wheel', 'touchstart', 'keydown', 'mousemove', 'scroll'].forEach((ev) => window.removeEventListener(ev, onInput));
      window.removeEventListener('pagehide', finishView);
      finishView();
    };
  }, [finishView]);

  // Fetch more before the reader reaches the end.
  useEffect(() => {
    if (status === 'ready' && active >= items.length - 3) void loadMore();
  }, [active, items.length, status, loadMore]);

  // ---- Actions ----------------------------------------------------------------------
  const goTo = useCallback((idx: number) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-idx="${idx}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const dismiss = useCallback(
    async (p: PaperCard) => {
      setDismissed((s) => new Set(s).add(p.id));
      const idx = itemsRef.current.findIndex((x) => x.id === p.id);
      setTimeout(() => goTo(idx + 1), 380);
      const topic = p.topics[0];
      const undo = async () => {
        setDismissed((s) => {
          const n = new Set(s);
          n.delete(p.id);
          return n;
        });
        await api('/api/dismiss', { method: 'DELETE', body: { paperId: p.id } }).catch(() => {});
      };
      const actions = [{ label: 'Undo', run: () => void undo() }];
      if (topic) {
        actions.push({
          label: `Hide ${topicLabel(topic).toLowerCase()}`,
          run: () =>
            void api('/api/dismiss', { body: { scope: 'topic', value: topic } }).then(() =>
              show(`${topicLabel(topic)} is muted. Undo in Settings.`),
            ),
        });
      }
      show('Noted — fewer papers like this.', actions, 6500);
      try {
        await flush();
        await api('/api/dismiss', { body: { paperId: p.id } });
      } catch (e) {
        show((e as Error).message);
      }
    },
    [goTo, show],
  );

  const setSaved = useCallback((id: number, saved: boolean) => {
    setItems((cur) => cur.map((p) => (p.id === id ? { ...p, saved } : p)));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (new URL(window.location.href).searchParams.get('paper')) return; // reader is open
      const p = itemsRef.current[active];
      const handle = p ? cards.current.get(p.id) : undefined;
      switch (e.key) {
        case 'j':
        case 'ArrowDown':
          e.preventDefault();
          goTo(Math.min(active + 1, itemsRef.current.length - 1));
          break;
        case 'k':
        case 'ArrowUp':
          e.preventDefault();
          goTo(Math.max(active - 1, 0));
          break;
        case 's':
          handle?.save();
          break;
        case 'x':
          if (p && !dismissed.has(p.id)) void dismiss(p);
          break;
        case 'o':
        case 'Enter':
          if (p) reader.open(p.id, 'feed');
          break;
        case 'e':
          handle?.expand();
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, dismiss, dismissed, goTo, reader]);

  // ---- Render ----------------------------------------------------------------------
  if (status === 'loading' && !items.length) {
    return (
      <div className="feed">
        <div className="slot">
          <div className="sheet">
            <div className="feed-state">
              <div>
                <p className="mono muted">Composing your feed</p>
                <div className="progress-line" />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (status === 'building') {
    return (
      <div className="feed">
        <div className="slot">
          <div className="sheet">
            <div className="feed-state">
              <div>
                <h2>The index is being assembled.</h2>
                <p>
                  Omnipaper is fetching the latest papers from arXiv, bioRxiv, medRxiv, OSF, Europe PMC and OpenAlex. This takes a minute on
                  a fresh installation.
                </p>
                <p className="mono muted">{indexed ?? 0} papers so far</p>
                <div className="progress-line" />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (status === 'error' && !items.length) {
    return (
      <div className="feed-state" style={{ height: '80dvh' }}>
        <div>
          <h2>The feed didn’t load.</h2>
          <p>Check your connection and try again.</p>
          <button className="btn" onClick={() => { setStatus('loading'); void loadMore(true); }}>
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="feed" ref={scroller}>
        {items.map((p, i) => (
          <section className="slot" data-idx={i} key={p.id}>
            <FeedCard
              ref={(h) => {
                if (h) cards.current.set(p.id, h);
                else cards.current.delete(p.id);
              }}
              paper={p}
              index={i}
              dismissed={dismissed.has(p.id)}
              onDismiss={dismiss}
              onSavedChange={setSaved}
            />
          </section>
        ))}
        <section className="slot" data-end>
          <div className="sheet">
            <div className="feed-state">
              {status === 'end' ? (
                <div>
                  <h2>You’re up to date.</h2>
                  <p>That’s everything new that fits your reading for now. More arrives as archives announce new work.</p>
                  <p>
                    <Link href="/trending">See what’s trending</Link> · <Link href="/library">Open your library</Link>
                  </p>
                </div>
              ) : (
                <div>
                  <p className="mono muted">Finding more</p>
                  <div className="progress-line" />
                </div>
              )}
            </div>
          </div>
        </section>
      </div>
      <aside className="feed-aside mono" aria-label="Keyboard shortcuts">
        <div>
          next / previous <kbd>J</kbd> <kbd>K</kbd>
        </div>
        <div>
          expand abstract <kbd>E</kbd>
        </div>
        <div>
          open <kbd>O</kbd>
        </div>
      </aside>
    </>
  );
}
