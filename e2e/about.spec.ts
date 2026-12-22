import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";
import sharp from "sharp";

import { ABOUT_COLLECTION_SLUG } from "../src/app/o-krajozbiorze/about-collection-slug";
import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { contrastOver } from "./contrast-support";

// Strona „O Krajozbiorze”: gość otwiera ją ze stopki na telefonie i komputerze, bez logowania,
// widzi zdjęcie kolekcji i przechodzi do niej, zdjęcie autora się wczytuje, a strona nie ma
// naruszeń dostępności (axe) w obu motywach ani poziomego przewijania. Kolekcję z adresem ze
// strony i plik zdjęcia zakłada test (bez sieci); potrzebna jest zmigrowana, zasilona baza.
const MEDIA_ROOT = resolve(".data/e2e-media");
const COLLECTION_TITLE = "Murowane zamki (test strony o serwisie)";
const AUTHOR = "Fikcyjny Autor Zamku";

const password = process.env.DEMO_ACCOUNT_PASSWORD;

const storageKey = randomUUID();
const mediaDirectory = join(MEDIA_ROOT, "p", storageKey.slice(0, 2), storageKey);

async function withAdmin<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    return await run(client);
  } finally {
    await client.end();
  }
}

const idOf = async (client: Client, sql: string, values: unknown[]): Promise<string> =>
  (await client.query<{ id: string }>(sql, values)).rows[0]!.id;

// The address is fixed (the page points at it), so an interrupted run may leave its rows behind:
// they are removed by the address before seeding and after the tests. The photo row goes with its
// place (on delete cascade).
async function removeCollection(client: Client) {
  const places = await client.query<{ id: string }>(
    `select cp.place_id as id
     from public.collection_places cp
     join public.collections c on c.id = cp.collection_id
     where c.slug = $1`,
    [ABOUT_COLLECTION_SLUG],
  );

  await client.query(
    `delete from public.collection_places
     where collection_id in (select id from public.collections where slug = $1)`,
    [ABOUT_COLLECTION_SLUG],
  );
  await client.query("delete from public.collections where slug = $1", [ABOUT_COLLECTION_SLUG]);
  await client.query("delete from public.places where id = any($1::uuid[])", [
    places.rows.map(({ id }) => id),
  ]);
}

async function inTransaction(client: Client, run: (client: Client) => Promise<void>) {
  await client.query("begin");
  try {
    await run(client);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

async function seedCollection(client: Client) {
  await removeCollection(client);

  const organizationId = await idOf(client, `select id from public.organizations where name = $1`, [
    "Gmina A (demo)",
  ]);

  const placeId = await idOf(
    client,
    `insert into public.places (organization_id, name, description, latitude, longitude)
     values ($1, 'Zamek ze strony o serwisie', 'Opis miejsca testowego', 54.1, 18.7) returning id`,
    [organizationId],
  );
  const collectionId = await idOf(
    client,
    `insert into public.collections (slug, organization_id, title, region, status)
     values ($1, $2, $3, 'pomorskie', 'draft') returning id`,
    [ABOUT_COLLECTION_SLUG, organizationId, COLLECTION_TITLE],
  );
  await client.query(
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     values ($1, $2, $3, 1)`,
    [collectionId, placeId, organizationId],
  );
  await client.query(`update public.collections set status = 'published' where id = $1`, [
    collectionId,
  ]);

  const photoId = await idOf(
    client,
    `insert into public.place_photos
       (organization_id, place_id, position, file_state, storage_key, width, height, alt_text,
        source_kind, title, author_text, source_url, license_code, license_url, license_label,
        rights_statement, commons_file)
     values ($1, $2, 1, 'ready', $3, 1280, 853, 'Zamek testowy', 'commons_import',
             'Zamek testowy', $4, 'https://commons.wikimedia.org/wiki/File:Zamek_o_serwisie.jpg',
             'cc-by-sa-3.0', 'https://creativecommons.org/licenses/by-sa/3.0/', 'CC BY-SA 3.0',
             'commons-import/1', 'Zamek o serwisie.jpg')
     returning id`,
    [organizationId, placeId, storageKey, AUTHOR],
  );

  await client.query(`update public.collections set cover_place_photo_id = $1 where id = $2`, [
    photoId,
    collectionId,
  ]);
}

// A white photo: the worst background for the light text on the tile.
async function writePhotoFiles() {
  const canvas = (width: number, height: number) =>
    sharp({ create: { width, height, channels: 3, background: { r: 255, g: 255, b: 255 } } })
      .webp()
      .toBuffer();

  await mkdir(mediaDirectory, { recursive: true });
  await writeFile(join(mediaDirectory, "main.webp"), await canvas(1280, 853));
  await writeFile(join(mediaDirectory, "w400.webp"), await canvas(400, 267));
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

test.describe("strona „O Krajozbiorze”", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeAll(async () => {
    await writePhotoFiles();
    await withAdmin((client) => inTransaction(client, seedCollection));
  });

  test.afterAll(async () => {
    try {
      await withAdmin((client) => inTransaction(client, removeCollection));
    } finally {
      await rm(mediaDirectory, { recursive: true, force: true });
    }
  });

  for (const viewport of [
    { name: "telefon", width: 390, height: 844 },
    { name: "tablet", width: 768, height: 1024 },
    { name: "komputer", width: 1280, height: 800 },
  ]) {
    test(`gość otwiera stronę ze stopki i przechodzi do kolekcji: ${viewport.name}`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();

      await page.goto("/");
      await page.getByRole("contentinfo").getByRole("link", { name: "O Krajozbiorze" }).click();

      await expect(page).toHaveURL(/\/o-krajozbiorze$/);
      await expect(page.getByRole("heading", { level: 1, name: "O Krajozbiorze" })).toBeVisible();

      const main = page.getByRole("main");
      const portrait = main.getByRole("img", { name: "Mariusz Skowron" });

      // The photo loads lazily, so it must come into view first.
      await portrait.scrollIntoViewIfNeeded();
      await expect
        .poll(() => portrait.evaluate((element) => (element as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        viewport.width,
      );

      const figure = main.locator("figure");
      const tile = figure.getByRole("link", { name: `${COLLECTION_TITLE} 1 miejsce` });

      await expect(figure.getByText(`fot. ${AUTHOR}`)).toBeVisible();
      await expect
        .poll(() =>
          tile.locator("img").evaluate((element) => (element as HTMLImageElement).naturalWidth),
        )
        .toBeGreaterThan(0);

      // Axe does not see through a photo, so the contrast of the text on it is measured here.
      await tile.scrollIntoViewIfNeeded();
      for (const text of [COLLECTION_TITLE, "1 miejsce"]) {
        expect(
          await contrastOver(page, tile.getByText(text, { exact: true })),
        ).toBeGreaterThanOrEqual(4.5);
      }

      await tile.click();
      await expect(page).toHaveURL(new RegExp(`/collections/${ABOUT_COLLECTION_SLUG}$`));
      await context.close();
    });
  }

  for (const theme of ["light", "dark"] as const) {
    test(`strona nie ma naruszeń dostępności (motyw ${theme})`, async ({ browser }) => {
      for (const width of [1280, 390]) {
        const context = await browser.newContext({ viewport: { width, height: 844 } });

        await context.addCookies([
          { name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" },
        ]);

        const page = await context.newPage();

        await page.goto("/o-krajozbiorze");
        await expect(page.getByRole("heading", { level: 1, name: "O Krajozbiorze" })).toBeVisible();
        await expect(page.getByRole("main").locator("figure")).toBeVisible();
        await expectNoAccessibilityViolations(page);
        await context.close();
      }
    });
  }
});
