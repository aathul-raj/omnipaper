const UA = 'Omnipaper/1.0 (open-source research feed; polite crawler)';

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
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function getText(url: string, timeoutMs = 20000): Promise<string> {
  const res = await fetchWithTimeout(url, timeoutMs);
  if (!res.ok) throw new HttpError(res.status, `${res.status} from ${new URL(url).host}`);
  return res.text();
}

export async function getJson<T>(url: string, timeoutMs = 20000): Promise<T> {
  const res = await fetchWithTimeout(url, timeoutMs);
  if (!res.ok) throw new HttpError(res.status, `${res.status} from ${new URL(url).host}`);
  return (await res.json()) as T;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
