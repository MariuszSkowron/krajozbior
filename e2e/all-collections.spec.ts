import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// Lista wszystkich kolekcji (`/search` bez frazy): krainy i kolekcje tematyczne osobno oraz zwarte
// wiersze na telefonie. Czyta dane pokazowe z zasianej bazy, więc bez niej spec jest pomijany.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const THEME_COOKIE = "krajozbior-theme";
const PHONE = { width: 390, height: 844 };
// Wiersz ma ok. 88 px plus odstęp; zapas na nagłówki części, formularz i stopkę.
const ROW_BUDGET = 120;

// Baza E2E ma tylko jedną kolekcję pokazową, więc spec sam zakłada dwie krainy i dwie kolekcje
// tematyczne (bezpośrednio w bazie jednorazowej) i usuwa je po przebiegu; wszystkie noszą znacznik.
const TAG = "(e2e-all-collections)";
const CURATOR = "curator-a@demo.krajozbior.local";

async function adminQuery<T = never>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

async function cleanUp() {
  await adminQuery(
    `delete from public.collection_places where collection_id in (select id from public.collections where title like $1)`,
    [`%${TAG}`],
  );
  await adminQuery(`delete from public.collections where title like $1`, [`%${TAG}`]);
  await adminQuery(`delete from public.places where name like $1`, [`%${TAG}`]);
}

async function createFixtures() {
  const [{ organization_id: organizationId }] = await adminQuery<{ organization_id: string }>(
    `select m.organization_id from public.organization_members m
       join auth.users u on u.id = m.user_id where u.email = $1 limit 1`,
    [CURATOR],
  );
  const fixtures = [
    ["Zamek Królewski i okolice", "land", "mazowieckie"],
    ["Ziemia Kłodzka", "land", "dolnoslaskie"],
    ["Wieże ciśnień", "theme", "pomorskie"],
    ["Młyny wodne", "theme", "lodzkie"],
  ] as const;

  for (const [name, kind, region] of fixtures) {
    const [{ id: collectionId }] = await adminQuery<{ id: string }>(
      `insert into public.collections (slug, organization_id, title, summary, region, kind, status)
       values ($1, $2, $3, '', $4, $5, 'published') returning id`,
      [
        `e2e-all-${Math.random().toString(36).slice(2, 10)}`,
        organizationId,
        `${name} ${TAG}`,
        region,
        kind,
      ],
    );
    const [{ id: placeId }] = await adminQuery<{ id: string }>(
      `insert into public.places (organization_id, name, address, latitude, longitude)
       values ($1, $2, 'ul. Próbna 1, Warszawa', 52.2, 21.0) returning id`,
      [organizationId, `Miejsce ${name} ${TAG}`],
    );

    await adminQuery(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       values ($1, $2, $3, 1)`,
      [collectionId, placeId, organizationId],
    );
  }
}

async function cardCount(page: Page): Promise<number> {
  return page.locator("main ul li a[href^='/collections/']").count();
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

test.describe("all collections", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeAll(async () => {
    await cleanUp();
    await createFixtures();
  });

  test.afterAll(async () => {
    await cleanUp();
  });

  test("on a phone the whole list is short: one compact row per collection", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/search");
    await waitForHydration(page);

    const count = await cardCount(page);
    const height = await page.evaluate(() => document.documentElement.scrollHeight);

    expect(count).toBeGreaterThan(0);
    // Strona nie jest niższa niż ekran, a nagłówek i formularz zajmują do jednego ekranu: bez tego
    // zapasu test padałby przy kilku kolekcjach w bazie pokazowej.
    expect(height).toBeLessThanOrEqual(PHONE.height + count * ROW_BUDGET);

    // The first row is a row, not a big card: its box is low and the cover is a small square.
    const first = page.locator("main ul li a[href^='/collections/']").first();

    expect((await first.boundingBox())!.height).toBeLessThan(140);
  });

  test("a phrase on a phone shows the first result without scrolling", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/search?q=zamek%20krolewski");
    await waitForHydration(page);

    const heading = page.getByRole("heading", { level: 2, name: "Kolekcje" });
    const first = page.getByRole("region", { name: "Kolekcje" }).getByRole("link").first();
    const box = (await first.boundingBox())!;

    await expect(heading).toBeVisible();
    expect(box.y + box.height).toBeLessThanOrEqual(PHONE.height);
  });

  test("the links lead to the parts and move the focus to the heading", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto("/search");
    await waitForHydration(page);

    const nav = page.getByRole("navigation", { name: "Rodzaje kolekcji" });
    const link = nav.getByRole("link", { name: /^Kolekcje tematyczne \(\d+\)$/ });

    await expect(nav.getByRole("link", { name: /^Krainy \(\d+\)$/ })).toBeVisible();
    await link.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#kolekcje-tematyczne$/);
    await expect(page.locator("#kolekcje-tematyczne")).toBeFocused();
    await expect(page.locator("#krainy")).toHaveText(/^\d+ (kraina|krainy|krain)$/);
  });

  test("from 48 rem the cards stay big, with the cover above the name", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/search");
    await waitForHydration(page);

    const first = page.locator("main ul li a[href^='/collections/']").first();
    const box = (await first.boundingBox())!;

    expect(box.width).toBeGreaterThanOrEqual(240);
    expect(box.height).toBeGreaterThan(180);
  });

  test("has no accessibility violations (contrast included) in both themes", async ({ page }) => {
    await page.setViewportSize(PHONE);

    for (const url of ["/search", "/search?q=zamek%20krolewski"]) {
      for (const theme of ["dark", "light"]) {
        await page
          .context()
          .addCookies([{ name: THEME_COOKIE, value: theme, url: "http://127.0.0.1" }]);
        await page.goto(url);
        await waitForHydration(page);
        await expect(page.locator("html")).toHaveClass(new RegExp(`theme-${theme}`));
        await expectNoAccessibilityViolations(page);
      }
    }
  });
});
