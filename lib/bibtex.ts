import type { PaperCard } from './papers';

function esc(s: string): string {
  return s
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([{}&%$#_])/g, '\\$1')
    .replace(/~/g, '\\textasciitilde{}')
    .replace(/\^/g, '\\textasciicircum{}');
}

function citeKey(p: PaperCard): string {
  const last = (p.authors[0] ?? 'anon').split(/\s+/).pop()!.normalize('NFKD').replace(/[^A-Za-z]/g, '').toLowerCase() || 'anon';
  const year = new Date(p.publishedAt).getUTCFullYear();
  const word = p.title.toLowerCase().normalize('NFKD').replace(/[^a-z\s]/g, '').split(/\s+/).find((w) => w.length > 3 && !['with', 'from', 'that', 'this', 'towards', 'toward'].includes(w)) ?? 'paper';
  return `${last}${year}${word}`;
}

export function toBibtex(p: PaperCard): string {
  const year = new Date(p.publishedAt).getUTCFullYear();
  const authors = p.authors.map(esc).join(' and ');
  const fields: [string, string][] = [
    ['title', `{${esc(p.title)}}`],
    ['author', authors || 'Unknown'],
    ['year', String(year)],
  ];
  let type = 'misc';
  if (p.arxivId) {
    fields.push(['eprint', p.arxivId], ['archivePrefix', 'arXiv']);
    if (p.venue) fields.push(['note', esc(p.venue)]);
  } else if (p.source === 'europepmc' || p.source === 'openalex') {
    if (p.venue && !/preprint|research square|ssrn|preprints\.org|rxiv/i.test(p.venue)) {
      type = 'article';
      fields.push(['journal', esc(p.venue)]);
    } else if (p.venue) {
      fields.push(['howpublished', esc(p.venue)]);
    }
  } else if (p.venue) {
    fields.push(['howpublished', esc(p.venue)]);
  }
  if (p.doi) fields.push(['doi', p.doi]);
  fields.push(['url', p.url]);
  const body = fields.map(([k, v]) => `  ${k} = {${v}}`).join(',\n');
  return `@${type}{${citeKey(p)},\n${body}\n}`;
}
