/**
 * Maps keyed by words from paper text and searches (term profiles, author
 * affinities, labels). An ordinary object inherits keys such as
 * "constructor", so a paper or a search containing that word would read back
 * a function instead of a number. These objects have no prototype.
 */
export type Dict<T> = Record<string, T>;

export function dict<T>(src?: Record<string, T> | null): Dict<T> {
  const out = Object.create(null) as Dict<T>;
  if (src && typeof src === 'object') for (const k of Object.keys(src)) out[k] = src[k];
  return out;
}

/** A dict holding only the finite numbers of `src` (drops anything corrupted). */
export function numDict(src: unknown): Dict<number> {
  const out = Object.create(null) as Dict<number>;
  if (src && typeof src === 'object') {
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

export const has = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);
