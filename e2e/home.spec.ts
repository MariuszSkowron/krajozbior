import { expect, test, type Browser, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";
import { jsonLdBlocks } from "../tests/support/e2e-json-ld";

// E12-1: the home page of a guest and of a signed-in explorer. The sign-out messages and
// the phone layout need no database. The rest needs a migrated, seeded database like the
// other specs that sign in; without it that part is skipped. The cleanup deletes rows of
// the two demo accounts straight in the database, so it runs only against the disposable
// E2E database (parseE2eAdminDatabaseUrl).
const password = process.env.DEMO_ACCOUNT_PASSWORD;

const DEMO_SLUG = "demo-mosty-i-zamki-nad-wisla";
const DEMO_TITLE = "Mosty i zamki nad Wisłą (demo)";
const EXPLORER_A = "user@demo.krajozbior.local";
const EXPLORER_B = "user2@demo.krajozbior.local";
const THEME_COOKIE = "krajozbior-theme";

async function finishAnimations(page: Page) {
  // Wejście sekcji przygasza treść; axe liczy kontrast dopiero po końcu animacji. Kończymy je
  // od razu (`finish()` nie zależy od zegara animacji), zamiast czekać na `finished`: ta obietnica
  // nie spełni się, gdy strona nie rysuje klatek (karta w tle, obciążony komputer), a wszystkie
  // animacje strony głównej są skończone (jedno przejście). Animacja nieskończona to błąd:
  // `finish()` jej nie kończy, więc test ją wypisuje i pada.
  const infinite = await page.evaluate(() =>
    document.getAnimations().flatMap((a) => {
      try {
        a.finish();
        return [];
      } catch {
        return [a instanceof CSSAnimation ? a.animationName : String(a.id || "animation")];
      }
    }),
  );

  expect(infinite).toEqual([]);
}

async function expectNoAccessibilityViolations(page: Page) {
  await finishAnimations(page);
  await page.addScriptTag({ content: axe.source });

  const violations = await page.evaluate(async () => {
    const result = await (window as unknown as { axe: typeof axe }).axe.run();

    return result.violations.map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.map((node) => node.target.join(" ")),
    }));
  });

  expect(violations).toEqual([]);
}

async function inBothThemes(page: Page, check: () => Promise<void>) {
  for (const theme of ["dark", "light"]) {
    await page
      .context()
      .addCookies([{ name: THEME_COOKIE, value: theme, url: "http://127.0.0.1" }]);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator("html")).toHaveClass(new RegExp(`theme-${theme}`));
    await check();
  }
}

// Every link and form of the page leads to a page that exists (200 after redirects).
async function expectEveryLinkWorks(page: Page) {
  const targets = await page.evaluate(() => {
    const hrefs = [...document.querySelectorAll("main a[href]")].map((a) => a.getAttribute("href"));
    const actions = [...document.querySelectorAll("main form[action]")].map((form) =>
      form.getAttribute("action"),
    );

    return [...hrefs, ...actions].filter((value): value is string => value !== null);
  });
  const internal = new Set(
    targets
      .filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target))
      .map((target) => new URL(target, page.url()))
      .map((url) => `${url.pathname}${url.search}`),
  );

  expect(internal.size).toBeGreaterThan(0);
  for (const target of internal) {
    const response = await page.request.get(target);

    expect(response.status(), `GET ${target}`).toBe(200);
  }
}

// The search form on a phone, with normal and doubled text: nothing sticks out of the screen and
// every field and the button stay at least 44 px high. The page is loaded once; only the width and
// the text size change (the last style tag wins). The style tags and the viewport are put back at
// the end, so later checks see the page at normal text.
async function expectSearchFormFits(page: Page) {
  const viewport = page.viewportSize()!;
  const styles = [];

  for (const fontSize of ["100%", "200%"]) {
    styles.push(await page.addStyleTag({ content: `html { font-size: ${fontSize}; }` }));

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await finishAnimations(page);

      const where = `${width} px, text ${fontSize}`;
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      const search = page.getByRole("main").getByRole("search");

      expect(overflow, where).toBeLessThanOrEqual(0);
      for (const control of [
        search.getByRole("searchbox"),
        search.getByRole("combobox", { name: "Województwo" }),
        search.getByRole("button", { name: "Szukaj" }),
      ]) {
        const box = (await control.boundingBox())!;

        expect(box.height, where).toBeGreaterThanOrEqual(44);
        expect(box.x, where).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, where).toBeLessThanOrEqual(width);
      }
    }
  }

  for (const style of styles) {
    await style.evaluate((node) => (node as Element).remove());
  }
  await page.setViewportSize(viewport);
}

async function signedInPage(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto("/login?haslo=1");

  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(email);
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/(my)?$/);

  return page;
}

async function adminQuery(sql: string, params: unknown[] = []) {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    await client.query(sql, params);
  } finally {
    await client.end();
  }
}

async function cleanUp() {
  const users = [[EXPLORER_A, EXPLORER_B]];

  await adminQuery(
    `delete from public.visits where user_id in (select id from auth.users where email = any($1::text[]))`,
    users,
  );
  await adminQuery(
    `delete from public.saved_collections where user_id in (select id from auth.users where email = any($1::text[]))`,
    users,
  );
}

test("the start page describes the site and its publisher in structured data", async ({ page }) => {
  await page.goto("/");

  const blocks = await jsonLdBlocks(page);

  expect(blocks.map((block) => block["@type"])).toEqual(["WebSite", "Organization"]);
  expect(blocks[0]).toMatchObject({ name: "Krajozbiór", inLanguage: "pl" });
});

test("a successful sign-out is confirmed in a status region", async ({ page }) => {
  await page.goto("/?wylogowano=1");

  await expect(page.getByRole("status").filter({ hasText: "Wylogowano." })).toBeVisible();
});

test("the guest does not get a sign-out button after a failed sign-out", async ({ page }) => {
  await page.goto("/?wylogowanie=blad");

  await expect(
    page.getByRole("status").filter({ hasText: "Nie udało się wylogować. Spróbuj ponownie." }),
  ).toBeVisible();
  await expect(page.getByRole("main").getByRole("button", { name: "Wyloguj" })).toHaveCount(0);
});

test("the start page keeps its content inside the screen on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("/");

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test.describe("home page with the catalog", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeEach(cleanUp);
  test.afterEach(cleanUp);

  test("a guest sees the introduction and the collections to discover, and every link works", async ({
    page,
  }) => {
    await page.goto("/");
    await waitForHydration(page);

    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Zbuduj własną mapę Polski",
      }),
    ).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Zaloguj się" })).toHaveAttribute(
      "href",
      "/login",
    );
    await expect(
      page.getByRole("heading", { level: 2, name: "Kolekcje do odkrycia" }),
    ).toBeVisible();

    // A plain string matches a substring of the accessible name, so no regular expression is needed.
    // „Nowe kolekcje” może pokazywać tę samą kolekcję, więc karta jest szukana w swojej sekcji.
    const discover = page.getByRole("region", { name: "Kolekcje do odkrycia" });
    const card = discover.getByRole("link", { name: DEMO_TITLE });

    await expect(card).toHaveAttribute("href", `/collections/${DEMO_SLUG}`);
    await expect(discover.getByText("3 miejsca · ")).toBeVisible();
    // The personal sections are not for a guest.
    await expect(page.getByRole("heading", { name: "Twój album" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Ostatnio odwiedzone" })).toHaveCount(0);
    // E12-2: the search field and the link to all collections (every link is checked below).
    await expect(page.getByRole("search").getByRole("searchbox")).toBeVisible();
    await expect(page.getByRole("link", { name: "Wszystkie kolekcje" })).toHaveAttribute(
      "href",
      "/search",
    );

    await expectEveryLinkWorks(page);
    await inBothThemes(page, () => expectNoAccessibilityViolations(page));
    await page.setViewportSize({ width: 320, height: 844 });
    await inBothThemes(page, () => expectNoAccessibilityViolations(page));
  });

  test("the search form of a guest fits a phone, also with doubled text", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);
    await expectSearchFormFits(page);
  });

  test("the search form of an explorer fits a phone; with a saved collection it stands under 'Moje kolekcje' there and above it on a computer", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await page.goto("/");
    await waitForHydration(page);
    await expectSearchFormFits(page);

    await page.goto(`/collections/${DEMO_SLUG}`);
    await waitForHydration(page);
    await page.getByRole("button", { name: "Zapisuję kolekcję" }).click();
    await expect(page.getByRole("button", { name: "Usuń z zapisanych" })).toBeVisible();

    const main = page.getByRole("main");
    const search = main.getByRole("search");
    const favorites = page.getByRole("region", { name: "Moje kolekcje" });
    // The order in the DOM, so also of reading and of the focus, not only on the screen.
    const searchIsAfterFavorites = () =>
      search.evaluate(
        (form) =>
          (document.getElementById("ulubione-title")!.compareDocumentPosition(form) &
            Node.DOCUMENT_POSITION_FOLLOWING) !==
          0,
      );

    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/");
    await waitForHydration(page);
    await expect.poll(searchIsAfterFavorites).toBe(true);
    await expect(search).toHaveCount(1);
    await finishAnimations(page);
    expect((await search.boundingBox())!.y).toBeGreaterThan((await favorites.boundingBox())!.y);
    await expectSearchFormFits(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(searchIsAfterFavorites).toBe(false);
    await expect(search).toHaveCount(1);
    await finishAnimations(page);
    expect((await search.boundingBox())!.y).toBeLessThan((await favorites.boundingBox())!.y);
    await expectNoAccessibilityViolations(page);
    await page.context().close();
  });

  test("an explorer sees the album: the saved collection first with 1/3, the visit from the past, 1 discovered place; explorer B sees none of it", async ({
    browser,
  }) => {
    const a = await signedInPage(browser, EXPLORER_A);
    const b = await signedInPage(browser, EXPLORER_B);

    await a.goto("/");
    // No visit and no saved collection yet: the big banner with the first step, not the zeros.
    await expect(
      a.getByRole("heading", { level: 1, name: "Wybierz swoją pierwszą kolekcję" }),
    ).toBeVisible();
    await expect(
      a.getByRole("main").getByRole("link", { name: "Zobacz kolekcje" }),
    ).toHaveAttribute("href", "#do-odkrycia");
    await expect(a.getByRole("region", { name: "Twój album" })).toHaveCount(0);
    await expect(a.getByText("Zapisz pierwszą kolekcję, którą chcesz zbierać")).toHaveCount(0);
    await expect(a.getByText("Pierwsza wizyta jeszcze przed Tobą")).toBeVisible();
    // The list of all collections is one link, in the heading of "Kolekcje do odkrycia".
    await expect(a.getByRole("link", { name: "Przeglądaj wszystkie kolekcje" })).toHaveCount(0);
    await expect(a.getByRole("link", { name: "Wszystkie kolekcje" })).toHaveAttribute(
      "href",
      "/search",
    );

    // A visit from the past in one place, then the collection saved.
    await a.goto(`/collections/${DEMO_SLUG}`);
    await a.goto((await a.getByRole("link", { name: /Most Tczewski/ }).getAttribute("href")) ?? "");
    await waitForHydration(a);
    await a.getByRole("button", { name: "Zaznaczam wcześniejszą wizytę" }).click();
    await a.getByRole("radio", { name: "Rok" }).check();
    await a.getByRole("textbox", { name: "Rok", exact: true }).fill("2018");
    await a.getByRole("button", { name: "Zapisz wizytę z przeszłości" }).click();
    await expect(a.getByText("Z przeszłości · 2018")).toBeVisible();
    await a.goto(`/collections/${DEMO_SLUG}`);
    await a.getByRole("button", { name: "Zapisuję kolekcję" }).click();
    await expect(a.getByRole("button", { name: "Usuń z zapisanych" })).toBeVisible();

    await a.goto("/");
    await waitForHydration(a);

    const summary = a.getByRole("region", { name: "Twój album" });

    await expect(summary.locator("div", { hasText: "Odkryte miejsca" }).first()).toContainText("1");
    await expect(summary.locator("div", { hasText: "Zapisane kolekcje" }).first()).toContainText(
      "1",
    );

    const favorites = a.getByRole("region", { name: "Moje kolekcje" });

    await expect(favorites.getByRole("link", { name: /Mosty i zamki/ })).toContainText("1/3");
    await expect(favorites.getByRole("link", { name: "Wszystkie moje kolekcje" })).toHaveAttribute(
      "href",
      "/my/collections",
    );

    const visits = a.getByRole("region", { name: "Ostatnio odwiedzone" });

    await expect(visits.getByRole("link", { name: "Most Tczewski" })).toBeVisible();
    await expect(visits.getByText("z przeszłości")).toBeVisible();
    await expect(visits.getByText("2018")).toBeVisible();

    await expectEveryLinkWorks(a);
    await inBothThemes(a, () => expectNoAccessibilityViolations(a));

    // Explorer B has nothing of A's: the start of a new explorer, no album of zeros.
    await b.goto("/");
    await expect(
      b.getByRole("heading", { level: 1, name: "Wybierz swoją pierwszą kolekcję" }),
    ).toBeVisible();
    await expect(b.getByText("Pierwsza wizyta jeszcze przed Tobą")).toBeVisible();
    await expect(b.getByRole("region", { name: "Twój album" })).toHaveCount(0);
    await expect(b.getByRole("link", { name: /Mosty i zamki/ }).first()).not.toContainText("1/3");

    await a.context().close();
    await b.context().close();
  });
});
