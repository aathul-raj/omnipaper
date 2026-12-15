'use client';
import { FIELDS, topicsOfField } from '@/lib/taxonomy';

export function FieldPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div className="choice-grid">
      {FIELDS.map((f) => (
        <label key={f.id} className="choice">
          <input type="checkbox" checked={value.includes(f.id)} onChange={() => toggle(f.id)} />
          <span className="c-title">{f.label}</span>
          <span className="c-blurb">{f.blurb}</span>
        </label>
      ))}
    </div>
  );
}

export function TopicPicker({ fields, value, onChange }: { fields: string[]; value: string[]; onChange: (v: string[]) => void }) {
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((x) => x !== id) : [...value, id]);
  return (
    <div style={{ display: 'grid', gap: 22 }}>
      {fields.map((fid) => {
        const field = FIELDS.find((f) => f.id === fid);
        if (!field) return null;
        return (
          <div key={fid}>
            <div className="label" style={{ marginBottom: 8 }}>
              {field.label}
            </div>
            <div className="chips" style={{ gap: 8 }}>
              {topicsOfField(fid).map((t) => (
                <button key={t.id} type="button" className="toggle-chip" aria-pressed={value.includes(t.id)} onClick={() => toggle(t.id)}>
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function KeywordInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div className="field" style={{ marginTop: 26 }}>
      <label htmlFor="keywords">Specific interests (optional)</label>
      <input
        id="keywords"
        className="input"
        placeholder="e.g. diffusion models, Victorian novels, dark matter"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={600}
      />
      <span className="hint">Comma-separated. Phrases work better than single words.</span>
    </div>
  );
}

export function splitKeywords(s: string): string[] {
  return s.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
}
