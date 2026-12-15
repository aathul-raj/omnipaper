/**
 * Text processing for paper representations: cleaning, tokenizing, Porter
 * stemming, and TF-IDF term vectors with unigrams and bigrams.
 */

const STOPWORDS = new Set(
  (
    // English
    'a about above after again against all almost alone along already also although always am among an and another any anyone anything are around as at be became because become becomes been before being below between both but by can cannot could did do does doing done down due during each either else enough etc even ever every few for from further had has have having he her here hers herself him himself his how however i if in into is it its itself just least less let like made make makes many may me might more most mostly much must my myself neither no nor not now of off often on once one only onto or other others otherwise our ours ourselves out over own per perhaps rather same several she should since so some such than that the their theirs them themselves then there therefore these they this those though through thus to together too toward towards under until up upon us very via was we well were what whatever when where whereas whether which while who whom whose why will with within without would yet you your yours yourself ' +
    // Academic boilerplate
    'paper papers propose proposed proposes proposing present presents presented presenting introduce introduces introduced show shows shown showing demonstrate demonstrates demonstrated study studies studied work works approach approaches method methods methodology result results finding findings novel new based using use used uses utilize utilizes utilized existing state art previous prior recent recently significant significantly furthermore moreover additionally specifically respectively namely particular particularly various several different including include includes included provide provides provided via first second third two three four five one also often well however thus hence therefore although whereas wherein herein able across allow allows achieve achieves achieved achieving obtain obtained effective effectively efficient efficiently improve improves improved improving improvement improvements performance compared comparison extensive experiments experimental experiment evaluate evaluated evaluation outperform outperforms outperforming demonstrate key important main given large small high low better best strong yield yields leads lead leading consider considered address addresses addressing problem problems task tasks setting settings framework frameworks analysis analyze analyzed investigate investigated investigates aim aims goal goals effect effects impact impacts role potential possible particular current currently challenge challenges challenging remain remains toward towards et al eg ie e g i fig figure table section conclusion conclusions'
  ).split(/\s+/),
);

// ---- Porter stemmer --------------------------------------------------------

const step2list: Record<string, string> = {
  ational: 'ate', tional: 'tion', enci: 'ence', anci: 'ance', izer: 'ize', bli: 'ble', alli: 'al', entli: 'ent',
  eli: 'e', ousli: 'ous', ization: 'ize', ation: 'ate', ator: 'ate', alism: 'al', iveness: 'ive', fulness: 'ful',
  ousness: 'ous', aliti: 'al', iviti: 'ive', biliti: 'ble', logi: 'log',
};
const step3list: Record<string, string> = { icate: 'ic', ative: '', alize: 'al', iciti: 'ic', ical: 'ic', ful: '', ness: '' };
const c = '[^aeiou]';
const v = '[aeiouy]';
const C = c + '[^aeiouy]*';
const V = v + '[aeiou]*';
const mgr0 = new RegExp('^(' + C + ')?' + V + C);
const meq1 = new RegExp('^(' + C + ')?' + V + C + '(' + V + ')?$');
const mgr1 = new RegExp('^(' + C + ')?' + V + C + V + C);
const sV = new RegExp('^(' + C + ')?' + v);
const cvcEnd = new RegExp('^' + C + v + '[^aeiouwxy]$');

function porter(input: string): string {
  let w = input;
  if (w.length < 3) return w;
  const firstY = w[0] === 'y';
  if (firstY) w = 'Y' + w.slice(1);

  let m: RegExpExecArray | null;
  // Step 1a
  if ((m = /^(.+?)(ss|i)es$/.exec(w))) w = m[1] + m[2];
  else if ((m = /^(.+?)([^s])s$/.exec(w))) w = m[1] + m[2];
  // Step 1b
  if ((m = /^(.+?)eed$/.exec(w))) {
    if (mgr0.test(m[1])) w = w.slice(0, -1);
  } else if ((m = /^(.+?)(ed|ing)$/.exec(w))) {
    const stem = m[1];
    if (sV.test(stem)) {
      w = stem;
      if (/(at|bl|iz)$/.test(w)) w += 'e';
      else if (/([^aeiouylsz])\1$/.test(w)) w = w.slice(0, -1);
      else if (cvcEnd.test(w)) w += 'e';
    }
  }
  // Step 1c
  if ((m = /^(.+?)y$/.exec(w))) {
    if (sV.test(m[1])) w = m[1] + 'i';
  }
  // Step 2
  if ((m = /^(.+?)(ational|tional|enci|anci|izer|bli|alli|entli|eli|ousli|ization|ation|ator|alism|iveness|fulness|ousness|aliti|iviti|biliti|logi)$/.exec(w))) {
    if (mgr0.test(m[1])) w = m[1] + step2list[m[2]];
  }
  // Step 3
  if ((m = /^(.+?)(icate|ative|alize|iciti|ical|ful|ness)$/.exec(w))) {
    if (mgr0.test(m[1])) w = m[1] + step3list[m[2]];
  }
  // Step 4
  if ((m = /^(.+?)(al|ance|ence|er|ic|able|ible|ant|ement|ment|ent|ou|ism|ate|iti|ous|ive|ize)$/.exec(w))) {
    if (mgr1.test(m[1])) w = m[1];
  } else if ((m = /^(.+?)(s|t)(ion)$/.exec(w))) {
    const stem = m[1] + m[2];
    if (mgr1.test(stem)) w = stem;
  }
  // Step 5
  if ((m = /^(.+?)e$/.exec(w))) {
    const stem = m[1];
    if (mgr1.test(stem) || (meq1.test(stem) && !cvcEnd.test(stem))) w = stem;
  }
  if (/ll$/.test(w) && mgr1.test(w)) w = w.slice(0, -1);
  if (firstY) w = 'y' + w.slice(1);
  return w;
}

const stemCache = new Map<string, string>();
export function stem(word: string): string {
  const cached = stemCache.get(word);
  if (cached !== undefined) return cached;
  // Short tokens and tokens with digits (e.g. "3d", "llama3") are kept as-is.
  const out = word.length <= 3 || /\d/.test(word) ? word : porter(word);
  if (stemCache.size > 50000) stemCache.clear();
  stemCache.set(word, out);
  return out;
}

// ---- Cleaning ---------------------------------------------------------------

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeChar(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeChar(parseInt(d, 10)))
    .replace(/&([a-z0-9#]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
function safeChar(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return ' ';
  }
}

/** Strips markup and normalizes whitespace in a title or abstract. */
export function cleanText(s: string | null | undefined): string {
  if (!s) return '';
  let t = String(s);
  t = t.replace(/<\s*(br|\/p|\/h\d|\/li)\s*\/?>/gi, ' ');
  t = t.replace(/<[^>]+>/g, ' ');
  t = decodeEntities(t);
  t = t.replace(/\\(textit|textbf|emph|mathrm|mathbf|text|texttt|mathcal|mathit|textsc)\{([^{}]*)\}/g, '$2');
  t = t.replace(/\s+/g, ' ').trim();
  t = t.replace(/^(abstract|summary)\s*[:.\-–—]?\s+/i, '');
  return t;
}

/** Lowercase, alphanumeric-only form of a title, used to spot duplicates. */
export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\$[^$]*\$/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .slice(0, 180);
}

// ---- Tokenizing ---------------------------------------------------------------

export type Tok = { s: string; w: string } | null; // null marks a phrase boundary

/** Returns stemmed tokens with phrase boundaries (stopwords, punctuation, math). */
export function tokenize(text: string): Tok[] {
  const out: Tok[] = [];
  const cleaned = text
    .replace(/\$[^$]{0,200}\$/g, ' . ')
    .replace(/https?:\/\/\S+/g, ' . ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
  // Split into phrase chunks on punctuation that breaks adjacency.
  for (const chunk of cleaned.split(/[.,;:!?()[\]{}"“”‘’/\\|<>=+*~^`]+/)) {
    let last: Tok | undefined;
    for (const raw of chunk.split(/[^a-z0-9]+/)) {
      if (!raw) continue;
      if (raw.length < 2 || raw.length > 30 || !/[a-z]/.test(raw) || STOPWORDS.has(raw)) {
        if (last !== null) out.push(null);
        last = null;
        continue;
      }
      const t = { s: stem(raw), w: raw };
      out.push(t);
      last = t;
    }
    if (last !== null) out.push(null);
  }
  return out;
}

// ---- Term vectors ---------------------------------------------------------------

export type TermVector = Record<string, number>;

type Counts = Map<string, { title: number; body: number; surface: Map<string, number> }>;

function countInto(counts: Counts, toks: Tok[], where: 'title' | 'body') {
  let prev: Tok = null;
  const bump = (key: string, surface: string) => {
    let e = counts.get(key);
    if (!e) counts.set(key, (e = { title: 0, body: 0, surface: new Map() }));
    e[where] += 1;
    e.surface.set(surface, (e.surface.get(surface) ?? 0) + 1);
  };
  for (const t of toks) {
    if (!t) {
      prev = null;
      continue;
    }
    bump(t.s, t.w);
    if (prev) bump(`${prev.s}_${t.s}`, `${prev.w} ${t.w}`);
    prev = t;
  }
}

export type DocTerms = {
  unigrams: string[]; // distinct unigram stems (for document frequencies)
  counts: Counts;
};

export function analyze(title: string, abstract: string): DocTerms {
  const counts: Counts = new Map();
  countInto(counts, tokenize(title), 'title');
  countInto(counts, tokenize(abstract), 'body');
  const unigrams = [...counts.keys()].filter((k) => !k.includes('_'));
  return { unigrams, counts };
}

export const MAX_TERMS = 40;
export const MAX_KEYS = 30;

/** Builds an L2-normalized TF-IDF vector from analyzed text. */
export function termVector(doc: DocTerms, idf: (stem: string) => number): { terms: TermVector; keys: string[] } {
  const scored: [string, number][] = [];
  for (const [key, e] of doc.counts) {
    const tf = e.body + 2.5 * e.title;
    let weight: number;
    if (key.includes('_')) {
      // Bigrams must recur or appear in the title to count as a phrase.
      if (e.title < 1 && e.body < 2) continue;
      const [a, b] = key.split('_');
      if (a === b) continue;
      weight = (1 + Math.log(tf)) * Math.max(idf(a), idf(b)) * 1.15;
    } else {
      weight = (1 + Math.log(tf)) * idf(key);
    }
    if (weight > 0) scored.push([key, weight]);
  }
  scored.sort((x, y) => y[1] - x[1]);
  const top = scored.slice(0, MAX_TERMS);
  const norm = Math.sqrt(top.reduce((s, [, w]) => s + w * w, 0)) || 1;
  const terms: TermVector = Object.create(null);
  for (const [k, w] of top) terms[k] = Math.round((w / norm) * 10000) / 10000;
  return { terms, keys: top.slice(0, MAX_KEYS).map(([k]) => k) };
}

export function idfFrom(df: number, n: number): number {
  const v = Math.log((n + 1) / (df + 0.5));
  return Math.min(12, Math.max(0.3, v));
}

/** Readable labels for stems, taken from the text they came from. */
export function surfaceLabels(text: string): Map<string, string> {
  const counts: Counts = new Map();
  countInto(counts, tokenize(text), 'body');
  const out = new Map<string, string>();
  for (const [k, e] of counts) {
    let best = '';
    let bestN = -1;
    for (const [s, n] of e.surface) if (n > bestN) [best, bestN] = [s, n];
    out.set(k, best);
  }
  return out;
}

/** Stems and bigrams of free text (search queries, keywords). */
export function queryTerms(text: string): string[] {
  const toks = tokenize(text);
  const out = new Set<string>();
  let prev: Tok = null;
  for (const t of toks) {
    if (!t) {
      prev = null;
      continue;
    }
    out.add(t.s);
    if (prev) out.add(`${prev.s}_${t.s}`);
    prev = t;
  }
  return [...out];
}

// ---- Sparse vector math ---------------------------------------------------------------

export function norm(v: TermVector): number {
  let s = 0;
  for (const k in v) s += v[k] * v[k];
  return Math.sqrt(s);
}

export function dot(a: TermVector, b: TermVector): number {
  let s = 0;
  const [small, large] = Object.keys(a).length < Object.keys(b).length ? [a, b] : [b, a];
  for (const k in small) {
    // Own keys only: "constructor" is a word in some abstracts.
    if (!Object.prototype.hasOwnProperty.call(large, k)) continue;
    const y = large[k];
    if (typeof y === 'number') s += small[k] * y;
  }
  return s;
}

export function cosine(a: TermVector, b: TermVector, na?: number, nb?: number): number {
  const d = dot(a, b);
  if (d === 0) return 0;
  const x = (na ?? norm(a)) * (nb ?? norm(b));
  return x > 0 ? d / x : 0;
}

// ---- Language check ----------------------------------------------------------------

const EN_STOP = new Set(
  'the of and to in a is that for this with as on by are from which be an it we its was were at or not their these between has have into how also can but than such more our his her they been through about within both its'.split(' '),
);

/**
 * Whether text reads as English: mostly Latin letters, and common English
 * function words make up a normal share of the words. Metadata "language"
 * fields are often wrong for journal articles.
 */
export function looksEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 30) return false;
  let latin = 0;
  for (const c of letters) if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z')) latin++;
  if (latin / letters.length < 0.9) return false;
  const words = text.toLowerCase().match(/[a-z]+/g) ?? [];
  let stop = 0;
  for (const w of words) if (EN_STOP.has(w)) stop++;
  return words.length >= 8 && stop / words.length >= 0.14;
}

// Function words of the languages that most often arrive mislabelled as English.
const FOREIGN = new Set(
  'de del los las y en con para por una uno da do dos das em um uma ao na no und der die das den dem des für von zu mit ist les du et au aux pour sur dans est une della dei nella'.split(' '),
);

/** An English title and abstract (bilingual records with a foreign title are skipped). */
export function isEnglishRecord(title: string, abstract: string): boolean {
  const tw = title.toLowerCase().match(/\p{L}+/gu) ?? [];
  let foreign = 0;
  for (const w of tw) if (FOREIGN.has(w)) foreign++;
  if (foreign >= 2 && foreign / Math.max(1, tw.length) >= 0.12) return false;
  return looksEnglish(`${title}. ${abstract}`);
}
