import katex from 'katex';

/**
 * Abstracts from arXiv carry inline TeX ($\mathbb{R}^3$, $O(n\log n)$…).
 * Rendered here, on the server, to static HTML so no math engine ships to
 * the browser. Returns null when the text has nothing to typeset, so plain
 * text stays plain.
 */

const MACROS: Record<string, string> = {
  '\\R': '\\mathbb{R}', '\\RR': '\\mathbb{R}', '\\C': '\\mathbb{C}', '\\CC': '\\mathbb{C}', '\\N': '\\mathbb{N}', '\\NN': '\\mathbb{N}',
  '\\Z': '\\mathbb{Z}', '\\ZZ': '\\mathbb{Z}', '\\Q': '\\mathbb{Q}', '\\QQ': '\\mathbb{Q}', '\\F': '\\mathbb{F}', '\\FF': '\\mathbb{F}',
  '\\PP': '\\mathbb{P}', '\\EE': '\\mathbb{E}', '\\eps': '\\varepsilon', '\\tr': '\\operatorname{tr}', '\\rank': '\\operatorname{rank}',
  '\\poly': '\\operatorname{poly}', '\\polylog': '\\operatorname{polylog}', '\\Tr': '\\operatorname{Tr}',
  '\\Oh': 'O', '\\Ot': '\\tilde{O}', '\\msun': 'M_\\odot', '\\Msun': 'M_\\odot', '\\Lsun': 'L_\\odot', '\\vp': '\\varphi',
  '\\P': '\\mathsf{P}', '\\NP': '\\mathsf{NP}', '\\coNP': '\\mathsf{coNP}', '\\PSPACE': '\\mathsf{PSPACE}', '\\EXPTIME': '\\mathsf{EXPTIME}',
  '\\NEXP': '\\mathsf{NEXP}', '\\coNEXP': '\\mathsf{coNEXP}', '\\BPP': '\\mathsf{BPP}', '\\BQP': '\\mathsf{BQP}', '\\AC': '\\mathsf{AC}', '\\TC': '\\mathsf{TC}',
};

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const cache = new Map<string, string>();
function renderMath(src: string, display: boolean): string {
  const key = (display ? 'D' : 'I') + src;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  let out: string;
  try {
    out = katex.renderToString(src, { displayMode: false, throwOnError: true, strict: 'ignore', trust: false, output: 'html', macros: { ...MACROS }, maxSize: 10, maxExpand: 200 });
  } catch {
    // Malformed TeX: show the source, set like math, rather than an error.
    out = `<span class="tex-raw">${esc(src)}</span>`;
  }
  if (cache.size > 5000) cache.clear();
  cache.set(key, out);
  return out;
}

/** Light cleanup of TeX-isms in running text (outside math). */
function prose(s: string): string {
  let t = esc(s)
    .replace(/\\(%|&amp;|_|#|\$)/g, '$1')
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/(\w)~(\w)/g, '$1&nbsp;$2')
    .replace(/``|''/g, (m) => (m === '``' ? '“' : '”'))
    .replace(/\\(?:emph|textit|textsl)\{([^{}]*)\}/g, '<em>$1</em>')
    .replace(/\\textbf\{([^{}]*)\}/g, '<strong>$1</strong>')
    .replace(/\\(?:texttt|textsc|textrm|text|mbox)\{([^{}]*)\}/g, '$1')
    .replace(/\{\\(?:it|em) ([^{}]*)\}/g, '<em>$1</em>')
    .replace(/\{\\bf ([^{}]*)\}/g, '<strong>$1</strong>');
  t = t.replace(/\\ldots|\\dots/g, '…');
  return t;
}

// $…$ (pandoc rules: no space just inside, closing $ not followed by a digit),
// $$…$$, \(…\), \[…\]
const MATH = /\$\$([^$]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$])\$(?![\s$])((?:\\\$|[^$])+?)(?<![\s\\])\$/g;

// \texorpdfstring{$K_4$}{K4} (hyperref) → its TeX branch.
const unwrap = (t: string) => t.replace(/\\texorpdfstring\{((?:[^{}]|\{[^{}]*\})*)\}\{[^{}]*\}/g, '$1');

export function texToHtml(text: string | null | undefined): string | null {
  if (!text) return null;
  text = unwrap(text);
  if (!/[$\\~]|--|``/.test(text)) return null;
  let html = '';
  let last = 0;
  let found = false;
  for (const m of text.matchAll(MATH)) {
    const src = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').trim();
    if (!src || src.length > 400) continue;
    // "$5 and $10": a closing $ before a digit is money unless the span is plainly math.
    if (m[4] && /\d/.test(text[m.index! + m[0].length] ?? '') && !/[\\^_{}=<>]/.test(src)) continue;
    html += prose(text.slice(last, m.index));
    html += renderMath(src, Boolean(m[1] || m[2]));
    last = m.index! + m[0].length;
    found = true;
  }
  html += prose(text.slice(last));
  if (!found && html === esc(text)) return null;
  return html;
}

/** Plain-text approximation for places that can't hold markup (tab titles, reasons). */
export function texToPlain(text: string): string {
  if (!/[$\\]/.test(text)) return text;
  return unwrap(text)
    .replace(/\$\$?([^$]+?)\$\$?/g, (_, m: string) =>
      m
        .replace(/\\(?:mathrm|mathbf|mathit|mathcal|mathbb|text|rm|operatorname)\s*\{([^{}]*)\}/g, '$1')
        .replace(/\\(?:rm|it|bf|sc|cal)\s*/g, '')
        .replace(/\\(alpha|beta|gamma|delta|epsilon|varepsilon|theta|lambda|mu|pi|sigma|tau|phi|psi|omega|ell|infty|times|to|leq|geq|sim|approx|pm|Delta|Gamma|Omega|Sigma|Lambda)(?![a-zA-Z])/g, (_s, g: string) =>
          ({ alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', tau: 'τ', phi: 'φ', psi: 'ψ', omega: 'ω', ell: 'ℓ', infty: '∞', times: '×', to: '→', leq: '≤', geq: '≥', sim: '~', approx: '≈', pm: '±', Delta: 'Δ', Gamma: 'Γ', Omega: 'Ω', Sigma: 'Σ', Lambda: 'Λ' })[g] ?? g,
        )
        .replace(/[_^]\{([^{}]*)\}/g, '$1')
        .replace(/[_^{}\\]/g, ''),
    )
    .replace(/\\([%&_#])/g, '$1')
    .replace(/--/g, '–');
}
