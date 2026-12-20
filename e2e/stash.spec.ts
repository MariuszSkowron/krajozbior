import { expect, test, type Browser, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// E6-4 (spec E6, E6-S3): the stash `/my/stash` on a phone and a desktop screen. Two explorers of
// the seed: A has two cards (made straight in the database: an event that already runs cannot be
// made through the application), B has none. The spec checks the reveal with the mouse and with the
// keyboard, the message for a screen reader, the save of the opening, the second card, the empty
// stash, that B sees nothing of A and cannot open A's card, a guest, reduced motion, forced
// colours and axe in both themes. Needs a migrated, seeded database; without it the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const EXPLORER_A = "user@demo.krajozbior.local";
const EXPLORER_B = "user2@demo.krajozbior.local";
const THEME_COOKIE = "krajozbior-theme";
const OLD_EVENT = "Noc Muzeów E2E";
const NEW_EVENT = "Dni Wieżyc E2E";
// Nazwa dostępna zasłony wynika z jej treści i zaczyna się od widocznego napisu „Odsłoń” (WCAG 2.5.3).
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const veilName = (event: string) =>
  new RegExp(`^Odsłoń (?:.+ )?Krajozbiór \\(${escapeRegExp(event)}\\)$`);

const admin = () =>
  new Client({ connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL) });

async function adminQuery<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = admin();

  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

async function removeCards() {
  await adminQuery(`delete from public.legendary_cards where event_name in ($1, $2)`, [
    OLD_EVENT,
    NEW_EVENT,
  ]);
}

// Two cards of A: the older one granted two hours ago, the newer one an hour ago (the stash lists
// the newest first and starts with it).
async function giveCardsToA() {
  await removeCards();
  for (const [name, hoursAgo] of [
    [OLD_EVENT, 2],
    [NEW_EVENT, 1],
  ] as const) {
    await adminQuery(
      `insert into public.legendary_cards
         (user_id, event_name, collection_title, place_name, card_category, event_starts_at,
          event_ends_at, granted_at)
       select id, $1, 'Kolekcja E2E', 'Muzeum E2E', 'culture_night',
              now() - interval '5 hours', now() - interval '1 hour',
              now() - ($2::int * interval '1 hour')
         from auth.users where email = $3`,
      [name, hoursAgo, EXPLORER_A],
    );
  }
}

const openedAt = async (eventName: string) =>
  (
    await adminQuery<{ opened_at: Date | null }>(
      `select opened_at from public.legendary_cards where event_name = $1`,
      [eventName],
    )
  )[0]?.opened_at ?? null;

async function signedInPage(
  browser: Browser,
  email: string,
  options: Parameters<Browser["newContext"]>[0] = {},
): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, ...options });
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

async function openStash(page: Page) {
  await page.goto("/my/stash");
  await expect(page.getByRole("heading", { level: 1, name: "Skrytka" })).toBeVisible();
  await waitForHydration(page);
}

// W trybie wymuszonych kolorów axe nie odtwarza barw systemowych i zgłasza kontrast na całej
// stronie (też poza skrytką), więc ten przebieg pomija regułę `color-contrast`.
async function expectNoAccessibilityViolations(page: Page, { forcedColors = false } = {}) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
  await page.addScriptTag({ content: axe.source });

  const violations = await page.evaluate(async (skipContrast) => {
    const result = await (window as unknown as { axe: typeof axe }).axe.run(
      document,
      skipContrast ? { rules: { "color-contrast": { enabled: false } } } : {},
    );

    return result.violations.map((violation) => ({
      id: violation.id,
      nodes: violation.nodes.map((node) => node.target.join(" ")),
    }));
  }, forcedColors);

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

test.describe("the stash of legendary cards", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeEach(giveCardsToA);
  test.afterAll(removeCards);

  test("a guest is sent to sign in and the list answers 401", async ({ page, request }) => {
    await page.goto("/my/stash");
    await expect(page).toHaveURL(/\/login/);

    const response = await request.get("/api/me/cards");

    expect(response.status()).toBe(401);
    expect(response.headers()["cache-control"]).toBe("private, no-store");
  });

  test("the owner reveals the newest card with the mouse: the card shows, a screen reader is told, the opening is saved", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await openStash(page);
    await expect(page.getByRole("heading", { level: 2, name: "Do odsłonięcia (2)" })).toBeVisible();
    await expect(page.locator('[data-state="sealed"]')).toBeVisible();
    // Nothing is announced before the action.
    await expect(page.locator("[aria-live]").filter({ hasText: "Odsłonięto" })).toHaveCount(0);

    await page.getByRole("button", { name: veilName(NEW_EVENT) }).click();

    await expect(page.locator('[data-state="revealed"]')).toBeVisible();
    // One announcement only: the visible sentence about where the card went, above the buttons.
    await expect(page.locator("[aria-live]").filter({ hasText: "Odsłonięto kartę:" })).toHaveCount(
      0,
    );
    await expect(page.locator("[aria-live]").filter({ hasText: "Karta trafiła" })).toHaveCount(1);
    await expect(page.getByRole("group", { name: `Karta legendarna: ${NEW_EVENT}` })).toBeFocused();
    await expect.poll(() => openedAt(NEW_EVENT)).not.toBeNull();
    expect(await openedAt(OLD_EVENT)).toBeNull();

    // The scene says where the card went (the collection of the test cards is not public, so the
    // way leads to Moje kolekcje), and the card leaves the list: only the other one waits.
    await expect(page.getByText("Karta trafiła do kolekcji Kolekcja E2E.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Zobacz w Moich kolekcjach" })).toHaveAttribute(
      "href",
      "/my/collections#karty-legendarne",
    );
    await expect(page.getByRole("heading", { level: 2, name: "Do odsłonięcia (1)" })).toBeVisible();

    const list = page.getByRole("list").filter({ hasText: OLD_EVENT });

    await expect(list.getByRole("button", { name: new RegExp(NEW_EVENT) })).toHaveCount(0);
    await expect(list.getByRole("button", { name: new RegExp(OLD_EVENT) })).toContainText(
      "Do odsłonięcia",
    );

    // "Następna karta" puts the other card on the scene, sealed.
    await page.getByRole("button", { name: "Następna karta" }).click();
    await expect(page.getByRole("group", { name: `Karta: ${OLD_EVENT}` })).toBeFocused();
    await expect(page.locator('[data-state="sealed"]')).toBeVisible();
    await expect(page.getByRole("button", { name: "Następna karta" })).toHaveCount(0);
    await page.context().close();
  });

  test("the keyboard reveals a card: Tab to the veil, Enter, and the card takes the focus", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await openStash(page);

    const veil = page.getByRole("button", { name: veilName(NEW_EVENT) });

    await veil.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("group", { name: `Karta legendarna: ${NEW_EVENT}` })).toBeFocused();
    await expect.poll(() => openedAt(NEW_EVENT)).not.toBeNull();
    await page.context().close();
  });

  test("an opened card stays opened after a reload and the stash starts with the other one", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await openStash(page);
    await page.getByRole("button", { name: veilName(NEW_EVENT) }).click();
    await expect.poll(() => openedAt(NEW_EVENT)).not.toBeNull();
    await page.reload();
    await waitForHydration(page);

    // The scene starts with the card that still waits; the opened one is not in the stash any more.
    await expect(page.getByRole("button", { name: veilName(OLD_EVENT) })).toBeVisible();
    await expect(page.getByText(NEW_EVENT)).toHaveCount(0);

    // After the last card the stash is the empty waiting room, with the way to Moje kolekcje.
    await page.getByRole("button", { name: veilName(OLD_EVENT) }).click();
    await expect.poll(() => openedAt(OLD_EVENT)).not.toBeNull();
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByRole("heading", { name: "Nie masz kart do odsłonięcia" })).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("link", { name: "Moje kolekcje" }),
    ).toHaveAttribute("href", "/my/collections#karty-legendarne");
    // The opened cards are in Moje kolekcje.
    await page.goto("/my/collections");
    await expect(page.getByText(NEW_EVENT).first()).toBeVisible();
    await page.context().close();
  });

  test("a veil of one card leads to the stash on that card (R26), and the profile counts what waits", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);
    const [{ id }] = await adminQuery<{ id: string }>(
      `select id from public.legendary_cards where event_name = $1`,
      [OLD_EVENT],
    );

    // Not the newest card, yet the scene starts with it.
    await page.goto(`/my/stash?karta=${id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Skrytka" })).toBeVisible();
    await waitForHydration(page);
    await expect(page.getByRole("group", { name: `Karta: ${OLD_EVENT}` })).toBeVisible();

    // The profile: the link "Do odsłonięcia: 2" leads to the stash, the number to Moje kolekcje.
    await page.goto("/my");
    await expect(page.getByTestId("vault-sealed")).toHaveText("Do odsłonięcia: 2");
    await expect(page.getByTestId("vault-sealed")).toHaveAttribute("href", "/my/stash");
    await expect(page.getByTestId("stat-cards").getByRole("link")).toHaveAttribute(
      "href",
      "/my/collections#karty-legendarne",
    );
    await page.context().close();
  });

  test("says in one sentence when the opening could not be saved", async ({ browser }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await page.route("**/api/me/cards/*/open", (route) => route.fulfill({ status: 503, json: {} }));
    await openStash(page);
    // Region ogłoszeń sceny ma zostać tym samym elementem: czytnik ekranu ogłasza zmianę tekstu
    // w istniejącym regionie, a nie region wstawiony od razu z tekstem.
    await page.locator('[aria-live="polite"]').evaluate((node) => {
      node.dataset.m = "1";
    });
    await page.getByRole("button", { name: veilName(NEW_EVENT) }).click();
    await expect(
      page.getByText(
        "Nie udało się zapisać odsłonięcia. Karta nadal czeka w skrytce. Spróbuj odsłonić ją jeszcze raz.",
      ),
    ).toBeVisible();
    await expect(page.locator('[aria-live="polite"][data-m="1"]')).toContainText(
      "Nie udało się zapisać odsłonięcia",
    );
    expect(await openedAt(NEW_EVENT)).toBeNull();
    await page.context().close();
  });

  test("another explorer sees an empty stash and cannot open the card of A", async ({
    browser,
  }) => {
    const [{ id }] = await adminQuery<{ id: string }>(
      `select id from public.legendary_cards where event_name = $1`,
      [NEW_EVENT],
    );
    const page = await signedInPage(browser, EXPLORER_B);

    await openStash(page);
    await expect(page.getByRole("heading", { name: "Skrytka jest pusta" })).toBeVisible();
    await expect(page.getByText(NEW_EVENT)).toHaveCount(0);
    await expect(page.getByText(OLD_EVENT)).toHaveCount(0);

    const list = await page.request.get("/api/me/cards");

    expect(await list.json()).toEqual({ cards: [], truncated: false });

    const response = await page.request.post(`/api/me/cards/${id}/open`);

    expect(response.status()).toBe(404);
    expect(await openedAt(NEW_EVENT)).toBeNull();
    await page.context().close();
  });

  // One test per screen size: revealing the card saves it as opened, so each run needs fresh cards
  // (the `beforeEach` gives them once per test).
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    test(`axe finds nothing on the scene, sealed and revealed, in both themes, at ${viewport.width} px`, async ({
      browser,
    }) => {
      const page = await signedInPage(browser, EXPLORER_A, { viewport });

      await openStash(page);
      await inBothThemes(page, async () => {
        await expect(page.locator('[data-state="sealed"]')).toBeVisible();
        await expectNoAccessibilityViolations(page);
      });
      await page.getByRole("button", { name: veilName(NEW_EVENT) }).click();
      await expect(page.locator('[data-state="revealed"]')).toBeVisible();
      await expectNoAccessibilityViolations(page);
      await page.context().close();
    });
  }

  test("reduced motion: the card is there at once, in its final state", async ({ browser }) => {
    const page = await signedInPage(browser, EXPLORER_A, { reducedMotion: "reduce" });

    await openStash(page);
    await page.getByRole("button", { name: veilName(NEW_EVENT) }).click();
    await expect(page.locator('[data-state="revealed"]')).toBeVisible();

    // The animation itself is pinned in the Storybook tests of the scene; here only the state.
    await expect(page.getByRole("group", { name: `Karta legendarna: ${NEW_EVENT}` })).toBeFocused();
    await page.context().close();
  });

  test("forced colours: the card keeps a readable text and the page passes axe", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await page.emulateMedia({ forcedColors: "active" });
    await openStash(page);
    await page.getByRole("button", { name: veilName(NEW_EVENT) }).click();
    await expect(page.locator('[data-state="revealed"]')).toBeVisible();

    const article = page.getByRole("article").filter({ hasText: NEW_EVENT });

    await expect(article.getByText(NEW_EVENT)).toBeVisible();
    await expectNoAccessibilityViolations(page, { forcedColors: true });
    await page.context().close();
  });
});
