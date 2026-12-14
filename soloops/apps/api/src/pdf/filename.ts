/**
 * Build a Content-Disposition filename that cannot break the header.
 *
 * Invoice numbers and job titles are user-supplied, so a quote, a newline or
 * a semicolon in one would otherwise let the value escape the header it sits
 * in. Everything outside a conservative allowlist collapses to a hyphen.
 */
export function pdfFilename(...parts: Array<string | null | undefined>): string {
  const slug = parts
    .filter((p): p is string => Boolean(p && p.trim()))
    .join('-')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 120);
  return `${slug || 'document'}.pdf`;
}
