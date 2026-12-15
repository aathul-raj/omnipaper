/**
 * Links in paper metadata come from outside sources. Only plain http(s) URLs
 * are kept, so a record can't smuggle in a javascript: or data: link.
 */
export function safeHttpUrl(u: string | null | undefined): string | null {
  if (!u || typeof u !== 'string' || u.length > 2000) return null;
  try {
    const x = new URL(u.trim());
    if (x.protocol !== 'https:' && x.protocol !== 'http:') return null;
    if (x.username || x.password) return null;
    return x.toString();
  } catch {
    return null;
  }
}

/** Removes credentials and contact details from text before it is stored or shown. */
export function redactSecrets(s: string): string {
  return s
    .replace(/(api_key|apikey|key|token|mailto|email)=[^&\s"']+/gi, '$1=…')
    .replace(/Bearer\s+\S+/gi, 'Bearer …');
}
