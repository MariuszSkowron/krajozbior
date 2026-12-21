import type { Page } from "@playwright/test";

/** The parsed `<script type="application/ld+json">` blocks of the page, in document order. */
export async function jsonLdBlocks(page: Page): Promise<Record<string, unknown>[]> {
  const texts = await page
    .locator('script[type="application/ld+json"]')
    .evaluateAll((nodes) => nodes.map((node) => node.textContent ?? ""));

  return texts.map((text) => JSON.parse(text) as Record<string, unknown>);
}
