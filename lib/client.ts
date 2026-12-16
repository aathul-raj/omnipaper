'use client';
/** Browser-side helpers: JSON fetch and the reading-signal queue. */

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: init.body ? { 'Content-Type': 'application/json' } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 401) {
    window.location.href = '/login';
    throw new Error('Signed out');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export type ClientEvent = {
  t: 'view' | 'expand' | 'open' | 'read' | 'pdf' | 'revisit' | 'cite' | 'search';
  p?: number;
  d?: number;
  c?: number;
  x?: number;
  q?: string;
  s?: string;
  tp?: string;
};

const queue: ClientEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let installed = false;

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const hide = () => void flush(true);
  window.addEventListener('pagehide', hide);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hide();
  });
}

export function track(e: ClientEvent) {
  install();
  queue.push(e);
  if (queue.length >= 12) void flush();
  else if (!timer) timer = setTimeout(() => void flush(), 6000);
}

/** Sends queued signals. With `beacon`, survives the page closing. */
export async function flush(beacon = false): Promise<void> {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!queue.length) return;
  const events = queue.splice(0, queue.length);
  const body = JSON.stringify({ events });
  if (beacon && navigator.sendBeacon) {
    navigator.sendBeacon('/api/events', new Blob([body], { type: 'application/json' }));
    return;
  }
  try {
    await fetch('/api/events', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, credentials: 'same-origin', keepalive: true });
  } catch {
    // Signals are best-effort; losing a batch only slows learning slightly.
  }
}
