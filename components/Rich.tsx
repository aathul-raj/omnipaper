/** Text that may carry server-typeset TeX (see lib/tex.ts). */
export function Rich({ text, html }: { text: string; html?: string | null }) {
  return html ? <span className="rich" dangerouslySetInnerHTML={{ __html: html }} /> : <>{text}</>;
}
