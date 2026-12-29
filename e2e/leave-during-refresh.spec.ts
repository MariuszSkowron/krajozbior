import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// A plain link (the footer, a source of a photo) touched while the page reads itself again after a
// save. Safari breaks the request of the refresh first, Next.js answers a broken request by opening
// the current page anew, and that navigation used to win over the link. Here the request is broken
// at the click by the test, so both engines go the same way (src/app/shell/leaving-guard.tsx).
// Needs a migrated, seeded database; without one the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const DEMO_SLUG = "demo-mosty-i-zamki-nad-wisla";
const EXPLORER = "user2@demo.krajozbior.local";

async function removeSaves() {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    await client.query(
      `delete from public.saved_collections
        where user_id in (select id from auth.users where email = $1)`,
      [EXPLORER],
    );
  } finally {
    await client.end();
  }
}

async function signIn(page: Page) {
  await page.goto("/login?haslo=1");
  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(EXPLORER);
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/(my)?$/);
}

test.describe("leaving the page during its refresh", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeEach(removeSaves);
  test.afterEach(removeSaves);

  test("a link of the footer opens its page, not the current one again", async ({ page }) => {
    await signIn(page);
    await page.goto(`/collections/${DEMO_SLUG}`);
    await waitForHydration(page);

    let breakRefresh: () => void = () => undefined;
    const clicked = new Promise<void>((resolve) => {
      breakRefresh = resolve;
    });
    let refreshes = 0;

    // The refresh of this page waits for the click and breaks; a prefetch goes its way.
    await page.route(`**/collections/${DEMO_SLUG}?*_rsc=*`, async (route) => {
      if ("next-router-prefetch" in route.request().headers()) {
        await route.continue();

        return;
      }

      refreshes += 1;
      await clicked;
      await route.abort();
    });
    // The page of the link is slow, so there is time to go wrong.
    await page.route("**/o-krajozbiorze", async (route) => {
      breakRefresh();
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });

    await page.getByRole("button", { name: "Zapisuję kolekcję" }).click();
    await expect.poll(() => refreshes).toBe(1);
    await page.getByRole("contentinfo").getByRole("link", { name: "O Krajozbiorze" }).click();

    await expect(page).toHaveURL(/\/o-krajozbiorze$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });

  test("a link that opened nothing does not keep the page from being opened anew", async ({
    page,
  }) => {
    const address = `/collections/${DEMO_SLUG}`;

    await page.goto(address);
    await waitForHydration(page);
    // The page of the link answers with nothing, so the browser stays here.
    await page.route("**/o-krajozbiorze", (route) => route.fulfill({ status: 204 }));

    const answered = page.waitForResponse("**/o-krajozbiorze");

    await page.getByRole("contentinfo").getByRole("link", { name: "O Krajozbiorze" }).click();
    await answered;
    await page.evaluate(() => {
      (window as unknown as { seen?: boolean }).seen = true;
    });

    // The next link stays on the page: it ends the leaving, and the page may open anew.
    await page.getByRole("link", { name: "Przejdź do treści" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#tresc$/);
    await page.evaluate((path) => window.location.assign(path), address);

    await expect(page).toHaveURL(new RegExp(`${address}$`));
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { seen?: boolean }).seen === true))
      .toBe(false);
    await page.unrouteAll({ behavior: "ignoreErrors" });
  });
});
