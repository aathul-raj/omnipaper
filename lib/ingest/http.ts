import { redactSecrets } from '../url';

const UA = 'Omnipaper/1.0 (open-source research feed; polite crawler)';
/** Upper bound on a single response body; feeds and API pages are far smaller. */
const MAX_BYTES = 40 * 1024 * 1024;

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function fetchWithTimeout(url: string, timeoutMs: number, init: RequestInit = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, timeoutMs));
  try {
    return await fetch(url, {
      ...init,
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'application/json, application/atom+xml, */*', ...(init.headers || {}) },
      cache: 'no-store',
      redirect: 'follow',
    });
  } catch (err) {
    // Network errors can echo the URL, which may carry an API key.
    throw new Error(redactSecrets(`${(err as Error).name}: ${(err as Error).message} (${new URL(url).host})`));
  } finally {
    clearTimeout(timer);
  }
}

/** Reads a body up to MAX_BYTES, so a misbehaving source can't exhaust memory. */
async function readCapped(res: Response, host: string): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (declared > MAX_BYTES) throw new HttpError(413, `response too large from ${host}`);
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, `response too large from ${host}`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function getText(url: string, timeoutMs = 20000): Promise<string> {
  const res = await fetchWithTimeout(url, timeoutMs);
  const host = new URL(url).host;
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new HttpError(res.status, `${res.status} from ${host}`);
  }
  return readCapped(res, host);
}

export async function getJson<T>(url: string, timeoutMs = 20000): Promise<T> {
  return JSON.parse(await getText(url, timeoutMs)) as T;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
