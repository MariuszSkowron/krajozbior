import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";
import sharp from "sharp";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// Znacznik „Odwiedzone · {data}” po wizycie: w pierwszym ekranie telefonu i komputera, ze zdjęciem
// i bez, a przy 320 px i tekście 200 % bez przewijania w bok i bez zasłaniania. Most z kolekcji
// demo nie ma zdjęcia; test dokłada je na chwilę i usuwa. Wymaga zmigrowanej, zasianej bazy.
const password = process.env.DEMO_ACCOUNT_PASSWORD;

const DEMO_SLUG = "demo-mosty-i-zamki-nad-wisla";
const EXPLORER = "user2@demo.krajozbior.local";
const BRIDGE = { latitude: 54.0928, longitude: 18.7919, accuracy: 20 };
const MEDIA_ROOT = resolve(".data/e2e-media");
const PHOTO_KEY = randomUUID();
const PHOTO_DIRECTORY = join(MEDIA_ROOT, "p", PHOTO_KEY.slice(0, 2), PHOTO_KEY);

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

const removeVisits = () =>
  adminQuery(
    `delete from public.visits where user_id in (select id from auth.users where email = $1)`,
    [EXPLORER],
  );

async function addPhoto() {
  const picture = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: { r: 60, g: 90, b: 120 } } });

  await mkdir(PHOTO_DIRECTORY, { recursive: true });
  await writeFile(join(PHOTO_DIRECTORY, "main.webp"), await picture(1280, 853).webp().toBuffer());
  await writeFile(join(PHOTO_DIRECTORY, "w400.webp"), await picture(400, 267).webp().toBuffer());
  await adminQuery(
    `insert into public.place_photos
       (organization_id, place_id, position, file_state, storage_key, width, height, alt_text,
        source_kind, title, author_text, source_url, license_code, license_url, license_label,
        rights_statement, commons_file)
     select p.organization_id, p.id, 1, 'ready', $1, 1280, 853, 'Most', 'commons_import', 'Most',
            'Fikcyjny Autor', 'https://commons.wikimedia.org/wiki/File:Most_e2e.jpg',
            'cc-by-sa-3.0', 'https://creativecommons.org/licenses/by-sa/3.0/pl/',
            'CC BY-SA 3.0 PL', 'commons-import/1', 'Most e2e.jpg'
       from public.places p
       join public.collection_places cp on cp.place_id = p.id
       join public.collections c on c.id = cp.collection_id
      where c.slug = $2 and p.name = 'Most Tczewski'`,
    [PHOTO_KEY, DEMO_SLUG],
  );
}

async function removePhoto() {
  await adminQuery("delete from public.place_photos where storage_key = $1", [PHOTO_KEY]);
  await rm(PHOTO_DIRECTORY, { recursive: true, force: true });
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

// Reload from the top, then: the mark is whole on the first screen and nothing lies over it.
async function expectMarkOnFirstScreen(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  await page.reload();
  await waitForHydration(page);

  const mark = page.getByText(/^Odwiedzone · /);

  await expect(mark).toHaveCount(1);
  // The browser may restore the scroll position of the previous size: judge the first screen.
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(mark).toBeInViewport({ ratio: 1 });
  await expectUncovered(page);
}

async function expectUncovered(page: Page) {
  const covered = await page.getByText(/^Odwiedzone · /).evaluate((element) => {
    // Line by line: a wrapped mark has a gap between its lines, which belongs to no line.
    const points = [...element.getClientRects()].flatMap((line) =>
      [line.left + 2, line.left + line.width / 2, line.right - 2].map((x) =>
        document.elementFromPoint(x, line.top + line.height / 2),
      ),
    );

    return points.some((hit) => hit !== element && !element.contains(hit));
  });

  expect(covered).toBe(false);
}

test.describe("the mark of a visited place", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeEach(removeVisits);
  test.afterEach(async () => {
    await removeVisits();
    await removePhoto();
  });

  for (const withPhoto of [false, true]) {
    test(`is on the first screen and readable at large text, ${withPhoto ? "with" : "without"} a photo`, async ({
      browser,
    }) => {
      if (withPhoto) {
        await addPhoto();
      }

      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        permissions: ["geolocation"],
        geolocation: BRIDGE,
      });
      const page = await context.newPage();

      await signIn(page);
      await page.goto(`/collections/${DEMO_SLUG}`);
      await page.goto(
        (await page.getByRole("link", { name: /Most Tczewski/ }).getAttribute("href")) ?? "",
      );
      await waitForHydration(page);
      await page.getByRole("button", { name: "Potwierdzam wizytę" }).click();
      await expect(page.getByText("Most Tczewski jest w Twoim albumie.")).toBeVisible();
      await expect(page.locator("figure [data-state]")).toHaveCount(withPhoto ? 1 : 0);

      await expectMarkOnFirstScreen(page, { width: 390, height: 844 });
      await expectMarkOnFirstScreen(page, { width: 1440, height: 900 });

      // 320 px and text at 200 %: the mark may wrap or lie below the fold, but the page does not
      // scroll sideways, the mark fits the window and nothing covers it.
      await page.setViewportSize({ width: 320, height: 640 });
      await page.reload();
      await waitForHydration(page);
      await page.addStyleTag({ content: "html { font-size: 200%; }" });
      await page.waitForTimeout(300);

      const mark = page.getByText(/^Odwiedzone · /);

      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await mark.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(mark).toBeInViewport({ ratio: 1 });
      await expectUncovered(page);
      await context.close();
    });
  }
});
