'use client';
import { useEffect, useState, useTransition } from 'react';
import { completeOnboarding } from '@/app/welcome/actions';
import { api } from '@/lib/client';
import { formatDate, sourceName } from '@/lib/format';
import { topicLabel } from '@/lib/taxonomy';
import { FieldPicker, KeywordInput, splitKeywords, TopicPicker } from './InterestPickers';
import { Rich } from './Rich';

type Sample = { id: number; title: string; titleHtml: string | null; source: string; venue: string | null; publishedAt: string; topic: string };
const STEPS = ['Fields', 'Topics', 'A few papers'];
const ROMAN = ['i', 'ii', 'iii'];

export function Onboarding({ username }: { username: string }) {
  const [step, setStep] = useState(0);
  const [fields, setFields] = useState<string[]>([]);
  const [topics, setTopics] = useState<string[]>([]);
  const [keywords, setKeywords] = useState('');
  const [samples, setSamples] = useState<Sample[] | null>(null);
  const [picks, setPicks] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // Drop topics whose field was unticked.
  useEffect(() => {
    setTopics((t) => t.filter((id) => fields.some((f) => id.startsWith(`${f}.`))));
  }, [fields]);

  useEffect(() => {
    if (step !== 2) return;
    setSamples(null);
    api<{ papers: Sample[] }>(`/api/onboarding?fields=${fields.join(',')}&topics=${topics.join(',')}`)
      .then((r) => setSamples(r.papers))
      .catch(() => setSamples([]));
  }, [step, fields, topics]);

  const finish = () => {
    setError(null);
    start(async () => {
      const res = await completeOnboarding({ fields, topics, keywords: splitKeywords(keywords), picks });
      if (res?.error) setError(res.error);
    });
  };

  return (
    <div>
      <div className="steps" aria-label="Progress">
        {STEPS.map((s, i) => (
          <span key={s} aria-current={i === step ? 'step' : undefined}>
            <span className="num">{ROMAN[i]}.</span>
            {s}
          </span>
        ))}
      </div>

      {step === 0 ? (
        <div className="step-body">
          <h1 style={{ fontWeight: 500, fontSize: 34, margin: '0 0 6px' }}>What do you read, {username}?</h1>
          <p className="muted" style={{ margin: '0 0 22px' }}>Pick every field you’d like papers from. You can change this later.</p>
          <FieldPicker value={fields} onChange={setFields} />
        </div>
      ) : null}

      {step === 1 ? (
        <div className="step-body">
          <h1 style={{ fontWeight: 500, fontSize: 34, margin: '0 0 6px' }}>Narrow it down</h1>
          <p className="muted" style={{ margin: '0 0 22px' }}>
            Choose the topics you care most about. Leave a field untouched to take all of it.
          </p>
          <TopicPicker fields={fields} value={topics} onChange={setTopics} />
          <KeywordInput value={keywords} onChange={setKeywords} />
        </div>
      ) : null}

      {step === 2 ? (
        <div className="step-body">
          <h1 style={{ fontWeight: 500, fontSize: 34, margin: '0 0 6px' }}>Which of these would you open?</h1>
          <p className="muted" style={{ margin: '0 0 22px' }}>Tap any that catch your eye. Two or three is plenty; none is fine too.</p>
          {samples === null ? <p className="mono muted">Gathering a sample…</p> : null}
          {samples && !samples.length ? (
            <p className="muted">
              The paper index is still being built, so there’s nothing to sample yet. Go ahead to your feed. It will fill in shortly.
            </p>
          ) : null}
          {samples && samples.length ? (
            <div className="pick-grid">
              {samples.map((s) => {
                const on = picks.includes(s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    className="pick-card"
                    aria-pressed={on}
                    onClick={() => setPicks((p) => (on ? p.filter((x) => x !== s.id) : [...p, s.id]))}
                  >
                    <div className="pc-title">
                      <Rich text={s.title} html={s.titleHtml} />
                    </div>
                    <div className="pc-meta mono">
                      {sourceName(s.source, s.venue)} · {formatDate(s.publishedAt)} · {topicLabel(s.topic)}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? <p className="error-text">{error}</p> : null}
      <div className="step-foot">
        {step > 0 ? (
          <button className="btn ghost" onClick={() => setStep((s) => s - 1)} type="button">
            Back
          </button>
        ) : (
          <span className="hint">{fields.length ? `${fields.length} selected` : 'Choose at least one'}</span>
        )}
        {step < 2 ? (
          <button className="btn" type="button" disabled={!fields.length} onClick={() => setStep((s) => s + 1)}>
            Continue
          </button>
        ) : (
          <button className="btn" type="button" disabled={pending} onClick={finish}>
            {pending ? 'Preparing your feed…' : picks.length ? `Start reading (${picks.length} picked)` : 'Start reading'}
          </button>
        )}
      </div>
    </div>
  );
}
