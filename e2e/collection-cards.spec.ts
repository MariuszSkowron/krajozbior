import { randomUUID } from "node:crypto";

import { expect, test, type Browser, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// E6-5 (spec E6, E6-S4; D-E6-13): the legendary cards of an explorer on the page of a collection,
// in "Moje kolekcje" and as the number on the profile. Two explorers of the seed: A has two cards
// of the test collection (one opened, one sealed; made straight in the database, because an event
// that already runs cannot be made through the application), B has none. The spec checks that A
// sees the section and B and a guest see no trace of it (also in the HTML of the page), that the
// page does not reveal a sealed card, that the title of the page does not name the event, that
// the page of the collection is never cached, the number on the profile (also "0") and axe in both
// themes. Needs a migrated, seeded database; without it the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const EXPLORER_A = "user@demo.krajozbior.local";
const EXPLORER_B = "user2@demo.krajozbior.local";
const THEME_COOKIE = "krajozbior-theme";
const SUFFIX = randomUUID().slice(0, 8);
const OPENED_EVENT = `Noc Odsłonięta ${SUFFIX}`;
const SEALED_EVENT = `Noc Zakryta ${SUFFIX}`;

const adminClient = () =>
  new Client({ connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL) });

async function adminQuery<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = adminClient();

  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

type Seeded = { collectionId: string; slug: string; placeIds: string[] };

let seeded: Seeded | null = null;

async function seed(): Promise<Seeded> {
  const [{ id: organizationId }] = await adminQuery<{ id: string }>(
    `select id from public.organizations where name = 'Gmina A (demo)'`,
  );
  const slug = `karty-${SUFFIX}`;
  const [{ id: collectionId }] = await adminQuery<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, summary, region, status)
     values ($1, $2, $3, 'Dwa miejsca do sprawdzenia kart.', 'pomorskie', 'draft')
     returning id`,
    [slug, organizationId, `Kolekcja kart ${SUFFIX}`],
  );
  const placeIds: string[] = [];

  for (let index = 0; index < 2; index += 1) {
    const [{ id }] = await adminQuery<{ id: string }>(
      `insert into public.places
         (organization_id, name, address, description, latitude, longitude)
       values ($1, $2, $3, 'Opis miejsca testowego. Drugie zdanie opisu.', 54.1, 18.7)
       returning id`,
      [organizationId, `Miejsce kart ${index + 1} ${SUFFIX}`, `Ulica ${index + 1}, Gdańsk`],
    );

    await adminQuery(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       values ($1, $2, $3, $4)`,
      [collectionId, id, organizationId, index + 1],
    );
    placeIds.push(id);
  }

  await adminQuery(
    `update public.collections set status = 'published', first_published_at = now() where id = $1`,
    [collectionId],
  );

  return { collectionId, slug, placeIds };
}

// Two cards of A in the test collection: the first opened an hour ago, the second still sealed.
async function giveCardsToA() {
  await removeCards();
  for (const [name, opened] of [
    [OPENED_EVENT, true],
    [SEALED_EVENT, false],
  ] as const) {
    await adminQuery(
      `insert into public.legendary_cards
         (user_id, collection_id, place_id, event_name, collection_title, place_name,
          card_category, event_starts_at, event_ends_at, granted_at, opened_at)
       select id, $1, $2, $3, 'Kolekcja kart', 'Miejsce kart 1', 'culture_night',
              now() - interval '5 hours', now() - interval '3 hours', now() - interval '2 hours',
              case when $4::boolean then now() - interval '1 hour' else null end
         from auth.users where email = $5`,
      [seeded!.collectionId, seeded!.placeIds[0], name, opened, EXPLORER_A],
    );
  }
}

async function removeCards() {
  await adminQuery(`delete from public.legendary_cards where event_name in ($1, $2)`, [
    OPENED_EVENT,
    SEALED_EVENT,
  ]);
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
  viewport = { width: 390, height: 844 },
): Promise<Page> {
  const context = await browser.newContext({ viewport });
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

async function openCollection(page: Page) {
  const response = await page.goto(`/collections/${seeded!.slug}`);

  await waitForHydration(page);

  return response!;
}

async function expectNoAccessibilityViolations(page: Page) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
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

test.describe("legendary cards of the explorer in collections and on the profile", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeAll(async () => {
    seeded = await seed();
  });

  test.beforeEach(giveCardsToA);

  test.afterAll(async () => {
    if (seeded === null) {
      return;
    }

    await removeCards();
    await adminQuery("delete from public.collection_places where collection_id = $1", [
      seeded.collectionId,
    ]);
    await adminQuery("delete from public.collections where id = $1", [seeded.collectionId]);
    await adminQuery("delete from public.places where id = any($1::uuid[])", [seeded.placeIds]);
  });

  test("the owner sees the section with the opened card and the sealed veil, and the page opens nothing", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);
    const response = await openCollection(page);

    // The page is never kept by a shared cache.
    expect(response.headers()["cache-control"]).toBe("private, no-store");

    const section = page.getByTestId("collection-cards");

    await expect(
      section.getByRole("heading", { level: 2, name: "Twoje karty z tej kolekcji" }),
    ).toBeVisible();
    // The opened card is the card itself, with the name of the event and the place.
    await expect(section.getByRole("article").filter({ hasText: OPENED_EVENT })).toBeVisible();
    // The sealed one is a veil with the name and the way to the stash; nothing to click to reveal.
    const veil = section.getByTestId("shelf-card-sealed");

    await expect(veil).toContainText(SEALED_EVENT);
    // The way leads to the stash on this very card (R26), so the scene starts with it.
    await expect(veil.getByRole("link", { name: "Odsłoń w skrytce" })).toHaveAttribute(
      "href",
      /^\/my\/stash\?karta=[0-9a-f-]{36}$/,
    );
    await expect(section.getByRole("button")).toHaveCount(0);
    // The section stands under the intro and before the places.
    const sectionBox = await section.boundingBox();
    const placesBox = await page.getByRole("heading", { name: "Miejsca w kolekcji" }).boundingBox();

    expect(sectionBox!.y).toBeLessThan(placesBox!.y);
    // Looking at the page did not open the sealed card.
    expect(await openedAt(SEALED_EVENT)).toBeNull();
    await page.context().close();
  });

  test("the owner sees the mark 'Karta legendarna' only on the tile of the place of the card", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await openCollection(page);

    const marks = page.getByTestId("place-legendary-mark");

    await expect(marks).toHaveCount(1);
    await expect(marks).toHaveText("Karta legendarna");
    // The first place has the cards, the second does not.
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: `Miejsce kart 1 ${SUFFIX}` })
        .getByTestId("place-legendary-mark"),
    ).toHaveCount(1);
    await expect(
      page
        .getByRole("listitem")
        .filter({ hasText: `Miejsce kart 2 ${SUFFIX}` })
        .getByTestId("place-legendary-mark"),
    ).toHaveCount(0);
    await page.context().close();
  });

  test("the title of the page does not name the event of a card", async ({ browser }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await openCollection(page);
    await expect(page).toHaveTitle(`Kolekcja kart ${SUFFIX} — Krajozbiór`);

    const head = await page.locator("head").innerHTML();

    expect(head).not.toContain(OPENED_EVENT);
    expect(head).not.toContain(SEALED_EVENT);
    await page.context().close();
  });

  test("another explorer sees no trace of the cards of A, not even in the HTML", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_B);
    const response = await openCollection(page);

    expect(response.headers()["cache-control"]).toBe("private, no-store");
    await expect(page.getByRole("heading", { level: 1 })).toContainText(`Kolekcja kart ${SUFFIX}`);
    await expect(page.getByTestId("collection-cards")).toHaveCount(0);
    await expect(page.getByTestId("place-legendary-mark")).toHaveCount(0);
    await expect(page.getByText("Twoje karty z tej kolekcji")).toHaveCount(0);

    const html = await response.text();

    for (const marker of [
      OPENED_EVENT,
      SEALED_EVENT,
      "collection-cards",
      "shelf-card",
      "place-legendary-mark",
    ]) {
      expect(html).not.toContain(marker);
    }
    await page.context().close();
  });

  test("a guest sees no trace of the cards either, not even in the HTML", async ({
    page,
    request,
  }) => {
    await page.goto(`/collections/${seeded!.slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(`Kolekcja kart ${SUFFIX}`);
    await expect(page.getByTestId("collection-cards")).toHaveCount(0);

    const response = await request.get(`/collections/${seeded!.slug}`);
    const html = await response.text();

    expect(response.headers()["cache-control"]).toBe("private, no-store");
    await expect(page.getByTestId("place-legendary-mark")).toHaveCount(0);
    for (const marker of [
      OPENED_EVENT,
      SEALED_EVENT,
      "collection-cards",
      "shelf-card",
      "place-legendary-mark",
    ]) {
      expect(html).not.toContain(marker);
    }
  });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 900 },
  ]) {
    test(`axe finds nothing on the page of the collection with the section, in both themes, at ${viewport.width} px`, async ({
      browser,
    }) => {
      const page = await signedInPage(browser, EXPLORER_A, viewport);

      await openCollection(page);
      await inBothThemes(page, async () => {
        await expect(page.getByTestId("collection-cards")).toBeVisible();
        await expectNoAccessibilityViolations(page);
      });
      await page.context().close();
    });
  }

  test("'Moje kolekcje' shows the opened card and counts the sealed one, and axe finds nothing in both themes", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await page.goto("/my/collections");
    await waitForHydration(page);

    const section = page.getByTestId("my-legendary-cards");

    await expect(
      section.getByRole("heading", { level: 2, name: "Karty legendarne (2)" }),
      // Dwie karty to mniej niż limit listy, więc liczba jest pełna.
    ).toBeVisible();
    await expect(section.getByRole("article").filter({ hasText: OPENED_EVENT })).toBeVisible();
    await expect(section.getByText("Do odsłonięcia: 1")).toBeVisible();
    await expect(section.getByRole("link", { name: "Odsłoń w skrytce" })).toHaveAttribute(
      "href",
      "/my/stash",
    );
    await expect(section.getByText(SEALED_EVENT)).toHaveCount(0);
    await inBothThemes(page, async () => {
      await expect(section).toBeVisible();
      await expectNoAccessibilityViolations(page);
    });
    await page.context().close();
  });

  test("'Moje kolekcje' of another explorer has no section of cards", async ({ browser }) => {
    const page = await signedInPage(browser, EXPLORER_B);

    await page.goto("/my/collections");
    await expect(page.getByRole("heading", { level: 1, name: "Moje kolekcje" })).toBeVisible();
    await expect(page.getByTestId("my-legendary-cards")).toHaveCount(0);
    await expect(page.getByText(OPENED_EVENT)).toHaveCount(0);
    await page.context().close();
  });

  test("the profile shows the number of cards, and 0 for an explorer without cards", async ({
    browser,
  }) => {
    const pageA = await signedInPage(browser, EXPLORER_A);

    await pageA.goto("/my");
    await expect(pageA.getByTestId("stat-cards")).toHaveText("2");
    await expect(pageA.getByText("Karty legendarne", { exact: true })).toBeVisible();
    // The number leads to Moje kolekcje, where every card is (Q2); one card still waits.
    await expect(pageA.getByTestId("stat-cards").getByRole("link")).toHaveAttribute(
      "href",
      "/my/collections#karty-legendarne",
    );
    await expect(pageA.getByTestId("vault-sealed")).toHaveText("Do odsłonięcia: 1");
    // The opened card has its own link in the vault (PW-3), below the waiting one.
    await expect(pageA.getByTestId("vault-opened")).toHaveText("Zobacz karty legendarne (1)");
    await expect(pageA.getByTestId("vault-opened")).toHaveAttribute(
      "href",
      "/my/collections#karty-legendarne",
    );

    // K5-02: on a phone the waiting-cards button stands apart from the welcome card and its button,
    // at least --space-lg (24 px) below the button of the welcome card.
    await pageA.setViewportSize({ width: 390, height: 844 });

    const welcomeBox = (await pageA.getByTestId("vault-link").boundingBox())!;
    const sealedBox = (await pageA.getByTestId("vault-sealed").boundingBox())!;
    const cardsBlock = (await pageA.getByTestId("vault-cards").boundingBox())!;

    expect(sealedBox.y).toBeGreaterThan(welcomeBox.y + welcomeBox.height);
    expect(cardsBlock.y - (welcomeBox.y + welcomeBox.height)).toBeGreaterThanOrEqual(24);
    await pageA.getByTestId("vault-sealed").click();
    await expect(pageA).toHaveURL(/\/my\/stash$/);
    await pageA.context().close();

    const pageB = await signedInPage(browser, EXPLORER_B);

    await pageB.goto("/my");
    await expect(pageB.getByTestId("stat-cards")).toHaveText("0");
    await expect(pageB.getByTestId("stat-cards").getByRole("link")).toHaveCount(0);
    await expect(pageB.getByTestId("vault-sealed")).toHaveCount(0);
    await pageB.context().close();
  });
});
