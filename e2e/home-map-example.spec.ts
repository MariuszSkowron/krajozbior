import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { MAP_EXAMPLE } from "../src/app/home/map-example-land";
import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// „Tak rośnie Twoja mapa” (docs#144): the demo database has no land of the example, so the spec
// seeds a published one under its address with six places that have a photo, and removes it
// afterwards. The photo files are not needed: the section is about its layout and texts. Needs a
// migrated, seeded database; without it the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const THEME_COOKIE = "krajozbior-theme";
const PLACES = 7;

async function withClient(run: (client: Client) => Promise<void>) {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    await run(client);
  } finally {
    await client.end();
  }
}

const SUMMARY = "Miejsca przykładu mapy.";

// Removes the collection of this spec with its places, also the one left by an interrupted run
// (its address is fixed and unique). The summary keeps a real land under the same address safe.
async function cleanUp(client: Client) {
  const found = await client.query<{ id: string }>(
    "select id from public.collections where slug = $1 and summary = $2",
    [MAP_EXAMPLE.slug, SUMMARY],
  );

  for (const { id } of found.rows) {
    const places = await client.query<{ place_id: string }>(
      "delete from public.collection_places where collection_id = $1 returning place_id",
      [id],
    );

    await client.query("delete from public.collections where id = $1", [id]);
    await client.query("delete from public.places where id = any($1::uuid[])", [
      places.rows.map((row) => row.place_id),
    ]);
  }
}

async function seed(client: Client) {
  await cleanUp(client);

  const org = await client.query<{ id: string }>(
    `select id from public.organizations where name = 'Gmina A (demo)'`,
  );
  const organizationId = org.rows[0]!.id;
  const collection = await client.query<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, summary, region, status, kind)
     values ($1, $2, $3, $4, 'dolnoslaskie', 'draft', 'land') returning id`,
    [MAP_EXAMPLE.slug, organizationId, MAP_EXAMPLE.name, SUMMARY],
  );
  const collectionId = collection.rows[0]!.id;

  for (let index = 0; index < PLACES; index += 1) {
    const place = await client.query<{ id: string }>(
      `insert into public.places (organization_id, name, address, description, latitude, longitude)
       values ($1, $2, 'Kłodzko', 'Opis miejsca testowego', 50.4, 16.6) returning id`,
      [organizationId, `Twierdza przykładowa ${index + 1}`],
    );
    const placeId = place.rows[0]!.id;

    await client.query(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       values ($1, $2, $3, $4)`,
      [collectionId, placeId, organizationId, index + 1],
    );
    await client.query(
      `insert into public.place_photos
         (organization_id, place_id, position, file_state, storage_key, width, height, alt_text,
          source_kind, title, author_text, source_url, license_code, license_url, license_label,
          rights_statement, commons_file)
       values ($1, $2, 1, 'ready', $3, 1600, 1067, 'Twierdza', 'commons_import', 'Twierdza',
               'Fikcyjny Autor', 'https://commons.wikimedia.org/wiki/File:Twierdza.jpg',
               'cc-by-sa-3.0', 'https://creativecommons.org/licenses/by-sa/3.0/pl/',
               'CC BY-SA 3.0 PL', 'commons-import/1', $4)`,
      [organizationId, placeId, randomUUID(), `Twierdza ${index}.jpg`],
    );
  }

  await client.query(
    `update public.collections set status = 'published', first_published_at = now() where id = $1`,
    [collectionId],
  );
}

async function violationsOf(page: Page) {
  await page.evaluate(() => document.getAnimations().forEach((animation) => animation.finish()));
  await page.addScriptTag({ content: axe.source });

  return page.evaluate(async () => {
    const result = await (window as unknown as { axe: typeof axe }).axe.run();

    return result.violations.map(({ id, nodes }) => ({
      id,
      nodes: nodes.map((node) => node.target.join(" ")),
    }));
  });
}

test.describe("the example map on the start page of a guest", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeAll(() => withClient(seed));

  test.afterAll(() => withClient(cleanUp));

  // Doubled text (docs/design/accessibility.md): "ODWIEDZONE" is one word that cannot break, so
  // the row takes fewer tiles instead of pushing it over the next one.
  test("the tiles and their marks fit with doubled text", async ({ page }) => {
    await page.goto("/");
    await waitForHydration(page);
    await page.addStyleTag({ content: "html { font-size: 200%; }" });

    const section = page.getByRole("region", { name: "Tak rośnie Twoja mapa" });

    // 1024 px: six tiles in a row at normal text.
    for (const width of [320, 390, 1024]) {
      await page.setViewportSize({ width, height: 844 });
      await page.evaluate(() =>
        document.getAnimations().forEach((animation) => animation.finish()),
      );

      const outside = await section.locator("li").evaluateAll((items) =>
        items.flatMap((item) => {
          const tile = item.getBoundingClientRect();

          return [...item.querySelectorAll("*")]
            .filter((part) => {
              const box = part.getBoundingClientRect();

              return box.left < tile.left - 0.5 || box.right > tile.right + 0.5;
            })
            .map((part) => `${part.tagName} ${part.textContent}`);
        }),
      );

      expect(outside, `${width} px`).toEqual([]);
      // On a computer the rest of the page is not checked here: only the tiles are.
      if (width < 768) {
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          `${width} px`,
        ).toBeLessThanOrEqual(0);
      }
    }
  });

  for (const size of [
    { name: "360x740", width: 360, height: 740, columns: 3 },
    { name: "1440x900", width: 1440, height: 900, columns: 6 },
  ]) {
    for (const theme of ["dark", "light"]) {
      test(`six places, three of them visited, ${size.columns} in a row at ${size.name} (${theme})`, async ({
        page,
      }) => {
        await page
          .context()
          .addCookies([{ name: THEME_COOKIE, value: theme, url: "http://127.0.0.1" }]);
        await page.setViewportSize({ width: size.width, height: size.height });
        await page.goto("/");
        await waitForHydration(page);

        const section = page.getByRole("region", { name: "Tak rośnie Twoja mapa" });

        await expect(
          section.getByText(`Przykład: ${MAP_EXAMPLE.name}, 3 z ${PLACES} odkrytych.`),
        ).toHaveCount(1);
        await expect(section.locator("li")).toHaveCount(6);
        await expect(section.getByText("Odwiedzone", { exact: true })).toHaveCount(3);
        await expect(section.getByRole("link", { name: MAP_EXAMPLE.link })).toHaveAttribute(
          "href",
          `/collections/${MAP_EXAMPLE.slug}`,
        );

        const tops = await section
          .locator("li")
          .evaluateAll((items) =>
            items.map((item) => Math.round(item.getBoundingClientRect().top)),
          );

        expect(tops.filter((top) => top === tops[0])).toHaveLength(size.columns);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        ).toBeLessThanOrEqual(0);
        expect(await violationsOf(page)).toEqual([]);
      });
    }
  }
});
