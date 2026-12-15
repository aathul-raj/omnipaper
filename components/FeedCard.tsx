'use client';
import { useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { track } from '@/lib/client';
import { authorLine, formatDate, sourceName } from '@/lib/format';
import type { PaperCard } from '@/lib/papers';
import { topicLabel } from '@/lib/taxonomy';
import { ArrowUpRight, BookOpen, CaretDown, EyeSlash, FilePdf } from './icons';
import { useReader } from './Reader';
import { SaveButton, type SaveHandle } from './SaveButton';
import { Rich } from './Rich';

export type CardHandle = {
  save: () => void;
  expand: () => void;
  open: () => void;
  visibleChars: () => number;
  wasExpanded: () => boolean;
};

type Props = {
  paper: PaperCard;
  index: number;
  dismissed: boolean;
  onDismiss: (p: PaperCard) => void;
  onSavedChange: (id: number, saved: boolean) => void;
  ref?: Ref<CardHandle>;
};

export function FeedCard({ paper, index, dismissed, onDismiss, onSavedChange, ref }: Props) {
  const reader = useReader();
  const saveRef = useRef<SaveHandle>(null);
  const absRef = useRef<HTMLDivElement>(null);
  const [clipped, setClipped] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    const el = absRef.current;
    if (!el) return;
    const check = () => setClipped(el.scrollHeight > el.clientHeight + 4);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [paper.abstract]);

  const expand = useCallback(() => {
    if (expanded || !clipped) return;
    setExpanded(true);
    track({ t: 'expand', p: paper.id, s: 'feed' });
  }, [expanded, clipped, paper.id]);

  const open = useCallback(() => reader.open(paper.id, 'feed'), [reader, paper.id]);

  useImperativeHandle(
    ref,
    () => ({
      save: () => saveRef.current?.toggle(),
      expand,
      open,
      wasExpanded: () => expanded,
      visibleChars: () => {
        const el = absRef.current;
        const abs = paper.abstract.length;
        if (!el || expanded || el.scrollHeight <= el.clientHeight) return paper.title.length + abs;
        return paper.title.length + Math.round((abs * el.clientHeight) / el.scrollHeight);
      },
    }),
    [expand, open, expanded, paper],
  );

  const ident = paper.arxivId ? paper.arxivId : null;
  const signals = [paper.hf >= 2 ? `${paper.hf} HF upvotes` : null, paper.hn >= 5 ? `${paper.hn} HN points` : null].filter(Boolean);
  return (
    <article className={`sheet${dismissed ? ' dismissed' : ''}`} aria-label={paper.title}>
      <div className="sheet-meta">
        <span className="mono">{sourceName(paper.source, paper.venue)}{ident ? ` ${ident}` : ''}</span>
        <span className="mono">{formatDate(paper.publishedAt)}</span>
        {paper.topics.length ? <span className="topic">{paper.topics.slice(0, 2).map(topicLabel).join(' · ')}</span> : null}
        {signals.length ? <span className="mono">{signals.join(' · ')}</span> : null}
      </div>
      <h2 className="sheet-title">
        <a
          href={`/paper/${paper.id}`}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey) return;
            e.preventDefault();
            open();
          }}
        >
          <Rich text={paper.title} html={paper.titleHtml} />
        </a>
      </h2>
      <div className="authors">{authorLine(paper.authors, paper.authorCount, 7)}</div>
      {paper.source === 'arxiv' && paper.venue ? <div className="venue">{paper.venue}</div> : null}

      <div className={`abstract-wrap${clipped && !expanded ? ' clipped' : ''}${expanded ? ' open' : ''}`}>
        <div className="abstract" ref={absRef}>
          <span className="lead">Abstract.</span>
          <Rich text={paper.abstract} html={paper.abstractHtml} />
        </div>
      </div>
      {clipped && !expanded ? (
        <button className="more-btn" onClick={expand}>
          <CaretDown size={14} /> Continue reading the abstract
        </button>
      ) : null}

      {paper.reason ? (
        <p className="why">
          <sup>†</sup>
          {paper.reason}
          {paper.reasonRef ? (
            <>
              {' '}
              <a
                href={`/paper/${paper.reasonRef.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  reader.open(paper.reasonRef!.id, 'feed');
                }}
              >
                {paper.reasonRef.title}
              </a>
            </>
          ) : null}
        </p>
      ) : null}

      <div className="actions">
        <SaveButton ref={saveRef} paperId={paper.id} saved={paper.saved} surface="feed" showKey onChange={(s) => onSavedChange(paper.id, s)} />
        <button className="link-btn" onClick={() => onDismiss(paper)} disabled={dismissed}>
          <EyeSlash size={19} /> <span className="lb-text">Not interested</span> <kbd>X</kbd>
        </button>
        <button className="link-btn" onClick={open}>
          <BookOpen size={19} /> <span className="lb-text">Read</span> <kbd>O</kbd>
        </button>
        {paper.pdfUrl ? (
          <a className="link-btn pdf-link" href={paper.pdfUrl} target="_blank" rel="noopener noreferrer" onClick={() => track({ t: 'pdf', p: paper.id, s: 'feed' })}>
            <FilePdf size={19} /> <span className="lb-text">PDF</span> <ArrowUpRight size={12} />
          </a>
        ) : null}
        <span className="spacer" />
        <span className="count mono">№ {index + 1}</span>
      </div>
    </article>
  );
}
