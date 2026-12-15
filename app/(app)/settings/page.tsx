import type { Metadata } from 'next';
import { X } from '@/components/icons';
import { DeleteAccountForm, InterestsForm, PasswordForm, ThemeSwitch } from '@/components/SettingsForms';
import { requireOnboardedUser } from '@/lib/auth';
import { indexStatus } from '@/lib/ingest';
import { nf, relativeTime } from '@/lib/format';
import { loadModel } from '@/lib/reco/model';
import { topicLabel } from '@/lib/taxonomy';
import { forgetTermAction, resetRecommendations, signOutEverywhere, unmuteAuthorAction, unmuteTopicAction } from './actions';

export const metadata: Metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const user = await requireOnboardedUser();
  const [m, status] = await Promise.all([loadModel(user.id, user.settings), indexStatus()]);

  const topics = Object.entries(m.topics)
    .map(([t, [a, b]]) => ({ t, mean: a / (a + b), n: a + b }))
    .filter((x) => !m.muteTopics.includes(x.t))
    .sort((a, b) => b.mean - a.mean)
    .slice(0, 12);
  const terms = Object.entries(m.lt)
    .filter(([, v]) => v > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 28)
    .map(([k]) => ({ k, label: m.lbl[k] ?? k.replace('_', ' ') }));
  const authors = Object.entries(m.au)
    .filter(([, v]) => v > 0.2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([a]) => a);

  return (
    <div className="page narrow" style={{ maxWidth: 780 }}>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <p className="sub">Signed in as {user.username}.</p>
        </div>
      </div>

      <section className="settings-section">
        <h2>Reading interests</h2>
        <p className="hint">These set the starting point. What you actually read counts for more over time.</p>
        <InterestsForm fields={user.settings.fields ?? []} topics={user.settings.topics ?? []} keywords={user.settings.keywords ?? []} />
      </section>

      <section className="settings-section">
        <h2>What Omnipaper has learned</h2>
        <p className="hint">
          Built from {nf(m.n)} reading signals: how long abstracts held you, what you opened, saved and passed over. Estimated reading
          pace: {Math.round(m.speed * 12)} words a minute.
        </p>
        {topics.length ? (
          <>
            <div className="label" style={{ margin: '6px 0 10px' }}>
              Topic affinity
            </div>
            <div className="bars">
              {topics.map((x) => (
                <div className="bar" key={x.t}>
                  <span>{topicLabel(x.t)}</span>
                  <span className="track">
                    <span className="fill" style={{ width: `${Math.round(x.mean * 100)}%` }} />
                  </span>
                  <span className="mono muted">{Math.round(x.mean * 100)}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {terms.length ? (
          <>
            <div className="label" style={{ margin: '22px 0 10px' }}>
              Recurring threads
            </div>
            <div className="chips">
              {terms.map((t) => (
                <form key={t.k} action={forgetTermAction.bind(null, t.k)}>
                  <button className="chip" title="Forget this" type="submit" style={{ cursor: 'pointer' }}>
                    {t.label} <X size={11} />
                  </button>
                </form>
              ))}
            </div>
          </>
        ) : null}
        {authors.length ? (
          <>
            <div className="label" style={{ margin: '22px 0 8px' }}>
              Authors you return to
            </div>
            <p style={{ margin: 0 }}>{authors.join(' · ')}</p>
          </>
        ) : null}
        {m.muteTopics.length || m.muteAuthors.length ? (
          <>
            <div className="label" style={{ margin: '22px 0 10px' }}>
              Muted
            </div>
            <div className="chips">
              {m.muteTopics.map((t) => (
                <form key={t} action={unmuteTopicAction.bind(null, t)}>
                  <button className="chip" type="submit" title="Unmute" style={{ cursor: 'pointer' }}>
                    {topicLabel(t)} <X size={11} />
                  </button>
                </form>
              ))}
              {m.muteAuthors.map((a) => (
                <form key={a} action={unmuteAuthorAction.bind(null, a)}>
                  <button className="chip" type="submit" title="Unmute" style={{ cursor: 'pointer' }}>
                    {a} <X size={11} />
                  </button>
                </form>
              ))}
            </div>
          </>
        ) : null}
        <form action={resetRecommendations} style={{ marginTop: 24 }}>
          <button className="btn ghost small" type="submit">
            Reset recommendations
          </button>
          <span className="hint" style={{ marginLeft: 12 }}>
            Keeps your library and mutes; forgets everything else.
          </span>
        </form>
      </section>

      <section className="settings-section">
        <h2>Appearance</h2>
        <p className="hint">Paper for daylight, lamplight for late reading.</p>
        <ThemeSwitch />
      </section>

      <section className="settings-section">
        <h2>Password</h2>
        <p className="hint">Changing it signs out your other devices.</p>
        <PasswordForm />
      </section>

      <section className="settings-section">
        <h2>Sessions</h2>
        <p className="hint">Sign out of Omnipaper on every device, including this one.</p>
        <form action={signOutEverywhere}>
          <button className="btn ghost" type="submit">
            Sign out everywhere
          </button>
        </form>
      </section>

      <section className="settings-section">
        <h2>The index</h2>
        <p className="hint">
          {nf(status.total)} papers held · {nf(status.week)} published this week ·{' '}
          {status.lastRunAt ? `last refreshed ${relativeTime(status.lastRunAt)}` : 'not refreshed yet'}
        </p>
        <table className="status-table">
          <thead>
            <tr>
              <th>Source</th>
              <th>Last success</th>
              <th>Added</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {status.jobs.map((j) => (
              <tr key={j.id}>
                <td>{j.label}</td>
                <td className="mono">{j.lastOk ? relativeTime(j.lastOk) : '—'}</td>
                <td className="mono">{j.lastAdded ?? '—'}</td>
                <td className="hint" style={{ fontSize: 13.5 }}>
                  {j.lastError ? <span className="error-text" style={{ fontSize: 13.5 }}>{j.lastError}</span> : j.note ?? ''}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="settings-section" style={{ borderBottom: 0 }}>
        <h2>Delete account</h2>
        <p className="hint">Your saved papers and notes go with it.</p>
        <DeleteAccountForm username={user.username} />
      </section>
    </div>
  );
}
