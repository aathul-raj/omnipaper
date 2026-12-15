'use client';
import { useActionState, useEffect, useState, useTransition } from 'react';
import { changePassword, deleteAccount, updateInterests, type FormState } from '@/app/(app)/settings/actions';
import { Desktop, Moon, Sun } from './icons';
import { FieldPicker, KeywordInput, splitKeywords, TopicPicker } from './InterestPickers';

export function InterestsForm({ fields: f0, topics: t0, keywords: k0 }: { fields: string[]; topics: string[]; keywords: string[] }) {
  const [fields, setFields] = useState(f0);
  const [topics, setTopics] = useState(t0);
  const [keywords, setKeywords] = useState(k0.join(', '));
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify([fields, topics, splitKeywords(keywords)]) !== JSON.stringify([f0, t0, k0]);
  return (
    <div>
      <div className="label" style={{ marginBottom: 6 }}>
        Fields
      </div>
      <FieldPicker value={fields} onChange={(v) => { setFields(v); setTopics((t) => t.filter((id) => v.some((x) => id.startsWith(`${x}.`)))); }} />
      <div style={{ marginTop: 22 }}>
        <TopicPicker fields={fields} value={topics} onChange={setTopics} />
      </div>
      <KeywordInput value={keywords} onChange={setKeywords} />
      <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
        <button
          className="btn"
          disabled={!dirty || pending || !fields.length}
          onClick={() =>
            start(async () => {
              const r = await updateInterests({ fields, topics, keywords: splitKeywords(keywords) });
              setMsg(r.error ?? 'Saved. Your feed will lean this way from the next batch.');
            })
          }
        >
          {pending ? 'Saving…' : 'Save interests'}
        </button>
        {msg ? <span className="hint">{msg}</span> : null}
      </div>
    </div>
  );
}

export function ThemeSwitch() {
  const [theme, setTheme] = useState<'system' | 'light' | 'dark'>('system');
  useEffect(() => {
    setTheme((localStorage.getItem('op-theme') as 'system' | 'light' | 'dark') || 'system');
  }, []);
  const apply = (t: 'system' | 'light' | 'dark') => {
    setTheme(t);
    localStorage.setItem('op-theme', t);
    const dark = t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  };
  const opts = [
    { id: 'system' as const, label: 'Match system', Icon: Desktop },
    { id: 'light' as const, label: 'Paper', Icon: Sun },
    { id: 'dark' as const, label: 'Lamplight', Icon: Moon },
  ];
  return (
    <div className="chips" style={{ gap: 8 }}>
      {opts.map(({ id, label, Icon }) => (
        <button key={id} className="toggle-chip" aria-pressed={theme === id} onClick={() => apply(id)}>
          <Icon size={16} /> {label}
        </button>
      ))}
    </div>
  );
}

export function PasswordForm() {
  const [state, action, pending] = useActionState<FormState, FormData>(changePassword, {});
  return (
    <form action={action} style={{ maxWidth: 420 }}>
      <div className="field">
        <label htmlFor="current">Current password</label>
        <input id="current" name="current" type="password" className="input" autoComplete="current-password" required />
      </div>
      <div className="field">
        <label htmlFor="next">New password</label>
        <input id="next" name="next" type="password" className="input" autoComplete="new-password" minLength={10} required />
        <span className="hint">At least 10 characters.</span>
      </div>
      {state.error ? <p className="error-text">{state.error}</p> : null}
      {state.ok ? <p className="hint" style={{ color: 'var(--ok)' }}>{state.ok}</p> : null}
      <button className="btn" disabled={pending}>
        {pending ? 'Changing…' : 'Change password'}
      </button>
    </form>
  );
}

export function DeleteAccountForm({ username }: { username: string }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState<FormState, FormData>(deleteAccount, {});
  if (!open) {
    return (
      <button className="btn danger" onClick={() => setOpen(true)}>
        Delete account…
      </button>
    );
  }
  return (
    <form action={action} style={{ maxWidth: 420 }}>
      <p className="hint" style={{ marginTop: 0 }}>
        This removes your account, library, notes and reading history. It can’t be undone.
      </p>
      <div className="field">
        <label htmlFor="confirm">Type “{username}” to confirm</label>
        <input id="confirm" name="confirm" className="input" autoComplete="off" required />
      </div>
      <div className="field">
        <label htmlFor="delpw">Password</label>
        <input id="delpw" name="password" type="password" className="input" autoComplete="current-password" required />
      </div>
      {state.error ? <p className="error-text">{state.error}</p> : null}
      <div style={{ display: 'flex', gap: 10 }}>
        <button className="btn danger" disabled={pending}>
          {pending ? 'Deleting…' : 'Delete everything'}
        </button>
        <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
