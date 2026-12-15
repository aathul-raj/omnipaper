'use client';
import { useState } from 'react';
import { api } from '@/lib/client';
import { authorLine, formatDate, sourceName } from '@/lib/format';
import type { PaperCard } from '@/lib/papers';
import { topicLabel } from '@/lib/taxonomy';
import { EyeSlash } from './icons';
import { useReader } from './Reader';
import { SaveButton } from './SaveButton';
import { Sparkline } from './Sparkline';
import { useToast } from './Toaster';
import { Rich } from './Rich';

type Props = { paper: PaperCard & { spark?: number[] }; rank?: number; surface: string; showAbstract?: boolean };

export function PaperRow({ paper, rank, surface, showAbstract = true }: Props) {
  const reader = useReader();
  const { show } = useToast();
  const [hidden, setHidden] = useState(false);
  const [saved, setSaved] = useState(paper.saved);

  const dismiss = async () => {
    setHidden(true);
    try {
      await api('/api/dismiss', { body: { paperId: paper.id } });
      show('Hidden. You’ll see less like this.', [
        {
          label: 'Undo',
          run: () => {
            setHidden(false);
            void api('/api/dismiss', { method: 'DELETE', body: { paperId: paper.id } });
          },
        },
      ]);
    } catch (e) {
      setHidden(false);
      show((e as Error).message);
    }
  };

  if (hidden) return null;
  const signals = [
    paper.hf ? `${paper.hf} HF` : null,
    paper.hn ? `${paper.hn} HN` : null,
    paper.saves ? `${paper.saves} saved` : null,
    paper.citations ? `${paper.citations} cited` : null,
  ].filter(Boolean);
  return (
    <li className={`row${rank ? '' : ' no-rank'}`}>
      {rank ? <div className="rank">{rank}</div> : null}
      <div style={{ minWidth: 0 }}>
        <h3 className="row-title">
          <a
            href={`/paper/${paper.id}`}
            onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              reader.open(paper.id, surface);
            }}
          >
            <Rich text={paper.title} html={paper.titleHtml} />
          </a>
        </h3>
        <div className="row-authors">{authorLine(paper.authors, paper.authorCount, 5)}</div>
        <div className="row-meta">
          <span className="mono">{sourceName(paper.source, paper.venue)}</span>
          <span className="mono">{formatDate(paper.publishedAt)}</span>
          {paper.topics[0] ? <span className="topic">{topicLabel(paper.topics[0])}</span> : null}
        </div>
        {showAbstract ? <p className="row-abstract">
            <Rich text={paper.abstract} html={paper.abstractHtml} />
          </p> : null}
        <div className="row-foot">
          <SaveButton paperId={paper.id} saved={saved} surface={surface} onChange={setSaved} below />
          {!saved ? (
            <button className="link-btn" onClick={() => void dismiss()}>
              <EyeSlash size={18} /> <span className="lb-text">Not interested</span>
            </button>
          ) : null}
          <span style={{ flex: 1 }} />
          {signals.length ? (
            <span className="signals mono">
              {paper.spark && paper.spark.length > 1 ? <Sparkline points={paper.spark} /> : null}
              {signals.join(' · ')}
            </span>
          ) : null}
        </div>
      </div>
    </li>
  );
}
