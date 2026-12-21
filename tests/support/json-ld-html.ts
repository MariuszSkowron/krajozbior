const JSON_LD_BLOCK = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g;

/** The page without its structured data, so assertions about the visible markup ignore the blocks. */
export function withoutJsonLd(html: string): string {
  return html.replace(JSON_LD_BLOCK, "");
}

/** The parsed structured data blocks of a rendered page, in document order. */
export function jsonLdOf(html: string): Record<string, unknown>[] {
  return [...html.matchAll(JSON_LD_BLOCK)].map(
    (match) => JSON.parse(match[1] ?? "") as Record<string, unknown>,
  );
}
