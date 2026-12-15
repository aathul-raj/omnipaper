'use client';
import Link from 'next/link';
import { createContext, Suspense, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, track } from '@/lib/client';
import { authorLine, formatDate, sourceName } from '@/lib/format';
import type { PaperCard, PaperDetail } from '@/lib/papers';
import { topicLabel } from '@/lib/taxonomy';
import { ArrowUpRight, BookOpen, Copy, EyeSlash, FilePdf, LinkIcon, Quotes, X } from './icons';
import { NOTE_LIMIT, noteLength, SaveButton } from './SaveButton';
import { useToast } from './Toaster';
import { Rich } from './Rich';

// ---- Host: any page can open a paper in an overlay via ?paper=ID ------------

type ReaderApi = { open: (id: number, surface?: string) => void };
const ReaderContext = createContext<ReaderApi>({ open: () => {} });
export const useReader = () => useContext(ReaderContext);

export function ReaderHost({ children }: { children: React.ReactNode }) {
  const pushed = useRef(false);
  const surfaceRef = useRef('feed');
  const open = useCallback((id: number, surface = 'feed') => {
    surfaceRef.current = surface;
    const url = new URL(window.location.href);
    url.searchParams.set('paper', String(id));
    window.history.pushState(null, '', url.toString());
    pushed.current = true;
  }, []);
  return (
    <ReaderContext.Provider value={{ open }}>
      {children}
      <Suspense fallback={null}>
        <ReaderOverlayFromUrl pushed={pushed} surfaceRef={surfaceRef} />
      </Suspense>
    </ReaderContext.Provider>
  );
}

function ReaderOverlayFromUrl({ pushed, surfaceRef }: { pushed: React.RefObject<boolean>; surfaceRef: React.RefObject<string> }) {
  const params = useSearchParams();
  const id = Number(params.get('paper')) || null;
  const close = useCallback(() => {
    if (pushed.current) {
      pushed.current = false;
      window.history.back();
    } else {
      const url = new URL(window.location.href);
      url.searchParams.delete('paper');
      window.history.replaceState(null, '', url.toString());
    }
  }, [pushed]);
  useEffect(() => {
    const onPop = () => {
      if (!new URL(window.location.href).searchParams.get('paper')) pushed.current = false;
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [pushed]);
  if (!id) return null;
  return <ReaderOverlay key={id} id={id} surface={surfaceRef.current} onClose={close} />;
}

function ReaderOverlay({ id, surface, onClose }: { id: number; surface: string; onClose: () => void }) {
  const [data, setData] = useState<{ paper: PaperDetail; related: PaperCard[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    api<{ paper: PaperDetail; related: PaperCard[] }>(`/api/papers/${id}`)
      .then((d) => alive && setData(d))
      .catch((e) => alive && setError((e as Error).message));
    return () => {
      alive = false;
    };
  }, [id]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  return (
    <>
      <div className="reader-scrim" onClick={onClose} />
      <div className="reader" role="dialog" aria-modal="true" aria-label="Paper" tabIndex={-1} ref={panel}>
        <div className="reader-bar">
          <button className="link-btn" onClick={onClose} aria-label="Close">
            <X size={19} /> <span className="lb-text">Close</span> <kbd>Esc</kbd>
          </button>
          <span className="spacer" />
          <Link className="link-btn" href={`/paper/${id}`} target="_blank">
            <ArrowUpRight size={17} /> <span className="lb-text">Open as page</span>
          </Link>
        </div>
        <div className="reader-body">
          {error ? <p className="error-text">{error}</p> : null}
          {!data && !error ? <p className="muted">Loading…</p> : null}
          {data ? <PaperArticle paper={data.paper} related={data.related} surface={surface} inOverlay /> : null}
        </div>
      </div>
    </>
  );
}

// ---- The article itself (overlay and /paper/[id]) ------------------------------

export function PaperArticle({ paper, related, surface, inOverlay }: { paper: PaperDetail; related: PaperCard[]; surface: string; inOverlay?: boolean }) {
  const [showPdf, setShowPdf] = useState(false);
  const [saved, setSaved] = useState(paper.saved);
  const [allAuthors, setAllAuthors] = useState(false);
  const { show } = useToast();
  const reader = useReader();
  const openedAt = useRef(Date.now());

  // Opening is a strong signal; time spent is reported on close.
  useEffect(() => {
    openedAt.current = Date.now();
    track({ t: 'open', p: paper.id, s: inOverlay ? surface : 'paper' });
    return () => track({ t: 'read', p: paper.id, d: Date.now() - openedAt.current, s: 'reader' });
  }, [paper.id, surface, inOverlay]);

  const copy = async (text: string, msg: string, signal = true) => {
    try {
      await navigator.clipboard.writeText(text);
      show(msg);
      if (signal) track({ t: 'cite', p: paper.id });
    } catch {
      show('Copy failed — your browser blocked clipboard access.');
    }
  };
  const copyBibtex = async () => {
    const res = await fetch(`/api/export?paper=${paper.id}&download=0`, { credentials: 'same-origin' });
    await copy(await res.text(), 'BibTeX copied.');
  };
  const dismiss = async () => {
    await api('/api/dismiss', { body: { paperId: paper.id } });
    show('Noted. You’ll see less like this.', [{ label: 'Undo', run: () => void api('/api/dismiss', { method: 'DELETE', body: { paperId: paper.id } }) }]);
  };

  const ident = paper.arxivId ? `arXiv:${paper.arxivId}` : paper.doi ? `doi:${paper.doi}` : null;
  const canEmbed = Boolean(paper.arxivId);
  const authorsShown = allAuthors ? paper.authors.join(', ') : authorLine(paper.authors, paper.authorCount, 12);
  return (
    <article>
      <div className="sheet-meta">
        <span className="mono">{sourceName(paper.source, paper.venue)}</span>
        {ident ? <span className="mono">{ident}</span> : null}
        <span className="mono">{formatDate(paper.publishedAt)}</span>
        {paper.topics.length ? <span className="topic">{paper.topics.slice(0, 2).map(topicLabel).join(' · ')}</span> : null}
      </div>
      <h1 className="article-title">
        <Rich text={paper.title} html={paper.titleHtml} />
      </h1>
      <p className="authors" style={{ margin: 0 }}>
        {authorsShown}
        {paper.authors.length > 12 && !allAuthors ? (
          <>
            {' '}
            <button className="more-btn" style={{ display: 'inline', fontStyle: 'normal' }} onClick={() => setAllAuthors(true)}>
              show all {paper.authorCount}
            </button>
          </>
        ) : null}
      </p>

      <div className="article-actions">
        <SaveButton paperId={paper.id} saved={saved} surface={inOverlay ? surface : 'paper'} onChange={setSaved} below />
        {canEmbed ? (
          <button className={`link-btn${showPdf ? ' on' : ''}`} onClick={() => { setShowPdf((s) => !s); if (!showPdf) track({ t: 'pdf', p: paper.id }); }}>
            <BookOpen size={18} /> <span className="lb-text">{showPdf ? 'Hide PDF' : 'Read PDF here'}</span>
          </button>
        ) : null}
        {paper.pdfUrl ? (
          <a className="link-btn" href={paper.pdfUrl} target="_blank" rel="noopener noreferrer" onClick={() => track({ t: 'pdf', p: paper.id })}>
            <FilePdf size={18} /> <span className="lb-text">PDF</span> <ArrowUpRight size={13} />
          </a>
        ) : null}
        {paper.arxivId ? (
          <a className="link-btn" href={`https://arxiv.org/html/${paper.arxivId}`} target="_blank" rel="noopener noreferrer" onClick={() => track({ t: 'pdf', p: paper.id })}>
            <span className="lb-text">HTML</span> <ArrowUpRight size={13} />
          </a>
        ) : null}
        <a className="link-btn" href={paper.url} target="_blank" rel="noopener noreferrer">
          <span className="lb-text">Source page</span> <ArrowUpRight size={13} />
        </a>
        <button className="link-btn" onClick={() => void copyBibtex()}>
          <Quotes size={17} /> <span className="lb-text">BibTeX</span>
        </button>
        <button className="link-btn" onClick={() => void copy(`${window.location.origin}/paper/${paper.id}`, 'Link copied.')}>
          <LinkIcon size={17} /> <span className="lb-text">Link</span>
        </button>
        {!saved ? (
          <button className="link-btn" onClick={() => void dismiss()}>
            <EyeSlash size={17} /> <span className="lb-text">Not interested</span>
          </button>
        ) : null}
      </div>

      <div className="article-abstract">
        <span className="lead">Abstract.</span>
        <Rich text={paper.abstract} html={paper.abstractHtml} />
      </div>

      {showPdf && paper.arxivId ? (
        <iframe className="pdf-frame" src={`https://arxiv.org/pdf/${paper.arxivId}`} title={`PDF of ${paper.title}`} />
      ) : null}

      {saved ? <NoteEditor paperId={paper.id} initial={paper.note ?? ''} /> : null}

      <dl className="facts">
        <dt>Published</dt>
        <dd>{formatDate(paper.publishedAt)}</dd>
        <dt>Source</dt>
        <dd>
          {sourceName(paper.source)}
          {paper.venue && paper.venue !== sourceName(paper.source) ? ` · ${paper.venue}` : ''}
        </dd>
        {paper.doi ? (
          <>
            <dt>DOI</dt>
            <dd>
              <a href={`https://doi.org/${paper.doi}`} target="_blank" rel="noopener noreferrer" className="mono">
                {paper.doi}
              </a>
            </dd>
          </>
        ) : null}
        {paper.rawCategories.length ? (
          <>
            <dt>Categories</dt>
            <dd className="mono">{paper.rawCategories.slice(0, 8).join(', ')}</dd>
          </>
        ) : null}
        {paper.hf || paper.hn || paper.saves || paper.citations ? (
          <>
            <dt>Attention</dt>
            <dd>
              {[
                paper.hf ? `${paper.hf} upvotes on Hugging Face` : null,
                paper.hn ? `${paper.hn} points on Hacker News` : null,
                paper.citations ? `${paper.citations} citations` : null,
                paper.saves ? `saved by ${paper.saves} here` : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </dd>
          </>
        ) : null}
      </dl>

      {related.length ? (
        <>
          <h2 className="section-title">Related reading</h2>
          <ul className="list">
            {related.map((r) => (
              <li key={r.id} className="row no-rank" style={{ padding: '14px 0' }}>
                <div>
                  <h3 className="row-title" style={{ fontSize: 18 }}>
                    <a
                      href={`/paper/${r.id}`}
                      onClick={(e) => {
                        if (inOverlay) {
                          e.preventDefault();
                          reader.open(r.id, 'reader');
                        }
                      }}
                    >
                      <Rich text={r.title} html={r.titleHtml} />
                    </a>
                  </h3>
                  <div className="row-meta">
                    <span className="mono">{sourceName(r.source, r.venue)}</span>
                    <span className="mono">{formatDate(r.publishedAt)}</span>
                    <span className="row-authors" style={{ marginTop: 0 }}>
                      {authorLine(r.authors, r.authorCount, 3)}
                    </span>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <p className="mono muted" style={{ marginTop: 30 }}>
        <button className="link-btn" style={{ fontSize: 12, fontFamily: 'var(--mono)' }} onClick={() => void copy(paper.title, 'Title copied.', false)}>
          <Copy size={13} /> copy title
        </button>
      </p>
    </article>
  );
}

function NoteEditor({ paperId, initial }: { paperId: number; initial: string }) {
  const [note, setNote] = useState(initial);
  const [savedNote, setSavedNote] = useState(initial);
  const { show } = useToast();
  const len = noteLength(note);
  const commit = async () => {
    if (note === savedNote) return;
    try {
      await api('/api/saves', { method: 'PATCH', body: { paperId, note } });
      setSavedNote(note);
    } catch (e) {
      show((e as Error).message);
    }
  };
  return (
    <div className="note-box">
      <label className="label" htmlFor={`rn-${paperId}`}>
        Your note
      </label>
      <textarea
        id={`rn-${paperId}`}
        className="textarea"
        style={{ background: 'var(--paper)' }}
        value={note}
        placeholder="A line to your future self."
        onChange={(e) => {
          const v = e.target.value.replace(/\n/g, ' ');
          if (noteLength(v) <= NOTE_LIMIT) setNote(v);
        }}
        onBlur={() => void commit()}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
        <span className="hint">{note === savedNote ? (savedNote ? 'Saved.' : '') : 'Saves when you click away.'}</span>
        <span className={`counter${len >= NOTE_LIMIT ? ' over' : ''}`}>
          {len}/{NOTE_LIMIT}
        </span>
      </div>
    </div>
  );
}
