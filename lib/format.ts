const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function formatDate(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function longDate(d: Date): string {
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export function relativeTime(ms: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} days ago`;
}

export function authorLine(authors: string[], total: number, max = 6): string {
  const n = Math.max(total, authors.length);
  if (!authors.length) return 'Unknown authors';
  if (n <= max) return authors.slice(0, n).join(', ');
  const shown = authors.slice(0, max - 1).join(', ');
  const last = authors[authors.length - 1];
  const rest = n - (max - 1) - 1;
  return `${shown}, … ${rest > 0 ? `${rest} more, ` : ''}${last}`;
}

const SOURCE_NAMES: Record<string, string> = {
  arxiv: 'arXiv', biorxiv: 'bioRxiv', medrxiv: 'medRxiv', osf: 'OSF', europepmc: 'Europe PMC', openalex: 'OpenAlex',
};

export function sourceName(source: string, venue?: string | null): string {
  if ((source === 'europepmc' || source === 'openalex' || source === 'osf') && venue) return venue;
  return SOURCE_NAMES[source] ?? source;
}

export function paperRef(c: { arxivId: string | null; doi: string | null }): string | null {
  if (c.arxivId) return c.arxivId;
  if (c.doi) return c.doi;
  return null;
}

export function nf(n: number): string {
  return n.toLocaleString('en-US');
}
