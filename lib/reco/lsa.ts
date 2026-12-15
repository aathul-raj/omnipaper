/**
 * Latent semantic space for papers, learned from the corpus itself.
 *
 * Bag-of-words similarity can't tell that "chain-of-thought", "test-time
 * scaling" and "RLVR" belong to one interest; their papers share few words.
 * A truncated SVD of the document–term matrix (LSA) can: terms that occur in
 * the same kinds of papers end up close together. It is trained in pure
 * TypeScript (randomized SVD, a few seconds for tens of thousands of papers),
 * so it runs inside an ordinary serverless function with no ML runtime.
 */

export const DIM = 64;

type SparseDoc = { idx: Int32Array; val: Float32Array };

function gaussianMatrix(rows: number, cols: number, seed = 7): Float32Array {
  // Deterministic PRNG (mulberry32) + Box–Muller.
  let s = seed >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const m = new Float32Array(rows * cols);
  for (let i = 0; i < m.length; i += 2) {
    const u = Math.max(rnd(), 1e-12);
    const v = rnd();
    const r = Math.sqrt(-2 * Math.log(u));
    m[i] = r * Math.cos(2 * Math.PI * v);
    if (i + 1 < m.length) m[i + 1] = r * Math.sin(2 * Math.PI * v);
  }
  return m;
}

/** Y (n×k) = A (n×T sparse) · X (T×k) */
function mulAX(docs: SparseDoc[], X: Float32Array, k: number): Float32Array {
  const Y = new Float32Array(docs.length * k);
  for (let i = 0; i < docs.length; i++) {
    const { idx, val } = docs[i];
    const yo = i * k;
    for (let j = 0; j < idx.length; j++) {
      const xo = idx[j] * k;
      const v = val[j];
      for (let c = 0; c < k; c++) Y[yo + c] += v * X[xo + c];
    }
  }
  return Y;
}

/** Z (T×k) = Aᵀ (T×n) · Y (n×k) */
function mulAtY(docs: SparseDoc[], Y: Float32Array, k: number, T: number): Float32Array {
  const Z = new Float32Array(T * k);
  for (let i = 0; i < docs.length; i++) {
    const { idx, val } = docs[i];
    const yo = i * k;
    for (let j = 0; j < idx.length; j++) {
      const zo = idx[j] * k;
      const v = val[j];
      for (let c = 0; c < k; c++) Z[zo + c] += v * Y[yo + c];
    }
  }
  return Z;
}

/** In-place modified Gram–Schmidt on the columns of M (rows×k). */
function orthonormalize(M: Float32Array, rows: number, k: number) {
  const col = new Float64Array(rows);
  for (let c = 0; c < k; c++) {
    for (let r = 0; r < rows; r++) col[r] = M[r * k + c];
    for (let p = 0; p < c; p++) {
      let d = 0;
      for (let r = 0; r < rows; r++) d += col[r] * M[r * k + p];
      for (let r = 0; r < rows; r++) col[r] -= d * M[r * k + p];
    }
    let n = 0;
    for (let r = 0; r < rows; r++) n += col[r] * col[r];
    n = Math.sqrt(n) || 1;
    for (let r = 0; r < rows; r++) M[r * k + c] = col[r] / n;
  }
}

/** Eigen-decomposition of a small symmetric matrix (Jacobi). Returns values desc + vectors (columns). */
function symEig(S: Float64Array, n: number): { values: Float64Array; vectors: Float64Array } {
  const a = Float64Array.from(S);
  const v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) off += a[p * n + q] ** 2;
    if (off < 1e-18) break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = a[p * n + q];
        if (Math.abs(apq) < 1e-15) continue;
        const theta = (a[q * n + q] - a[p * n + p]) / (2 * apq);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k * n + p];
          const akq = a[k * n + q];
          a[k * n + p] = c * akp - s * akq;
          a[k * n + q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p * n + k];
          const aqk = a[q * n + k];
          a[p * n + k] = c * apk - s * aqk;
          a[q * n + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < n; k++) {
          const vkp = v[k * n + p];
          const vkq = v[k * n + q];
          v[k * n + p] = c * vkp - s * vkq;
          v[k * n + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const order = [...Array(n).keys()].sort((x, y) => a[y * n + y] - a[x * n + x]);
  const values = new Float64Array(n);
  const vectors = new Float64Array(n * n);
  order.forEach((o, j) => {
    values[j] = a[o * n + o];
    for (let i = 0; i < n; i++) vectors[i * n + j] = v[i * n + o];
  });
  return { values, vectors };
}

export type TermSpace = { terms: string[]; vecs: Float32Array; dim: number };

/**
 * Learn term vectors from documents (sparse TF-IDF term maps). Terms seen in
 * fewer than `minDf` documents are left out: they can't carry shared meaning.
 */
export function trainTermSpace(docsIn: Record<string, number>[], opts: { dim?: number; minDf?: number; power?: number } = {}): TermSpace {
  const dim = opts.dim ?? DIM;
  const minDf = opts.minDf ?? 3;
  const df = new Map<string, number>();
  for (const d of docsIn) for (const t in d) df.set(t, (df.get(t) ?? 0) + 1);
  const terms = [...df.entries()].filter(([, n]) => n >= minDf).map(([t]) => t);
  const index = new Map(terms.map((t, i) => [t, i]));
  const docs: SparseDoc[] = [];
  for (const d of docsIn) {
    const idx: number[] = [];
    const val: number[] = [];
    let n = 0;
    for (const t in d) {
      const i = index.get(t);
      if (i === undefined) continue;
      idx.push(i);
      val.push(d[t]);
      n += d[t] * d[t];
    }
    if (idx.length < 3) continue;
    n = Math.sqrt(n) || 1;
    docs.push({ idx: Int32Array.from(idx), val: Float32Array.from(val.map((x) => x / n)) });
  }
  const T = terms.length;
  const l = dim + 16;
  // Randomized range finder on Aᵀ (terms side), with power iterations.
  let Z = gaussianMatrix(T, l);
  let Y = mulAX(docs, Z, l);
  orthonormalize(Y, docs.length, l);
  for (let it = 0; it < (opts.power ?? 3); it++) {
    Z = mulAtY(docs, Y, l, T);
    orthonormalize(Z, T, l);
    Y = mulAX(docs, Z, l);
    orthonormalize(Y, docs.length, l);
  }
  // B = Qᵀ A  (l × T), stored transposed as Bt (T × l).
  const Bt = mulAtY(docs, Y, l, T);
  // Small SVD through the eigen-decomposition of B Bᵀ (l × l).
  const BBt = new Float64Array(l * l);
  for (let t = 0; t < T; t++) {
    const o = t * l;
    for (let i = 0; i < l; i++) {
      const bi = Bt[o + i];
      if (bi === 0) continue;
      for (let j = i; j < l; j++) BBt[i * l + j] += bi * Bt[o + j];
    }
  }
  for (let i = 0; i < l; i++) for (let j = 0; j < i; j++) BBt[i * l + j] = BBt[j * l + i];
  const { values, vectors } = symEig(BBt, l);
  // Term vectors: V = Bᵀ U Σ⁻¹ ; scaled by Σ^½ so dimensions keep some of their weight.
  const vecs = new Float32Array(T * dim);
  for (let t = 0; t < T; t++) {
    const o = t * l;
    for (let c = 0; c < dim; c++) {
      const sigma = Math.sqrt(Math.max(values[c], 1e-12));
      let s = 0;
      for (let i = 0; i < l; i++) s += Bt[o + i] * vectors[i * l + c];
      vecs[t * dim + c] = (s / sigma) * Math.sqrt(sigma);
    }
  }
  return { terms, vecs, dim };
}

/** Project a document's term weights into the space; unit length, or null if nothing known. */
export function embed(terms: Record<string, number>, lookup: (t: string) => Float32Array | undefined, dim = DIM): Float32Array | null {
  const out = new Float32Array(dim);
  let hit = 0;
  for (const t in terms) {
    const v = lookup(t);
    if (!v) continue;
    hit++;
    const w = terms[t];
    for (let c = 0; c < dim; c++) out[c] += w * v[c];
  }
  if (hit < 2) return null;
  let n = 0;
  for (let c = 0; c < dim; c++) n += out[c] * out[c];
  n = Math.sqrt(n);
  if (!n) return null;
  for (let c = 0; c < dim; c++) out[c] /= n;
  return out;
}

export function dotVec(a: Float32Array, b: Float32Array): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

/** Compact storage: int8 per dimension (unit vectors, so values lie in [-1, 1]). */
export function packVec(v: Float32Array): string {
  const b = Buffer.alloc(v.length);
  for (let i = 0; i < v.length; i++) b.writeInt8(Math.max(-127, Math.min(127, Math.round(v[i] * 127))), i);
  return b.toString('base64');
}

export function unpackVec(s: string | null | undefined): Float32Array | null {
  if (!s) return null;
  const b = Buffer.from(s, 'base64');
  const v = new Float32Array(b.length);
  let n = 0;
  for (let i = 0; i < b.length; i++) {
    v[i] = b.readInt8(i) / 127;
    n += v[i] * v[i];
  }
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < v.length; i++) v[i] /= n;
  return v;
}
