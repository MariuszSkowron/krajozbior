import { expect, type Page } from "@playwright/test";

// Does `action` (a click that saves something) and waits until the page has read itself again:
// after the save the application calls `router.refresh()`. A `page.goto` in that moment breaks the
// request, and Next.js answers a broken request by opening the current page anew, in WebKit over
// the address the test asked for. A prefetch of the same page is not the refresh.
export async function withPageRefresh(page: Page, action: () => Promise<unknown>): Promise<void> {
  const path = new URL(page.url()).pathname;
  const [response] = await Promise.all([
    page.waitForResponse((answer) => {
      const url = new URL(answer.url());

      return (
        url.pathname === path &&
        url.searchParams.has("_rsc") &&
        !("next-router-prefetch" in answer.request().headers())
      );
    }),
    action(),
  ]);

  expect(response.ok()).toBe(true);
  expect(await response.finished()).toBeNull();
}
