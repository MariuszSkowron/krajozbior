import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// A card of a collection from a voivodeship with a long name must not widen the start page on a
// phone with doubled text (WCAG 1.4.4, docs#144). The demo collection lies in Pomorskie, so the
// spec publishes one in Warmińsko-mazurskie (it shows up in "Nowe kolekcje") and removes it
// afterwards. Needs a migrated, seeded database; without it the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const SUFFIX = randomUUID().slice(0, 8);
const TITLE = `Kolekcja z Mazur ${SUFFIX}`;

let collectionId = "";
let placeId = "";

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

async function seed(client: Client) {
  const org = await client.query<{ id: string }>(
    `select id from public.organizations where name = 'Gmina A (demo)'`,
  );
  const organizationId = org.rows[0]!.id;
  const place = await client.query<{ id: string }>(
    `insert into public.places (organization_id, name, address, description, latitude, longitude)
     values ($1, $2, 'Olsztyn', 'Opis miejsca testowego', 53.8, 20.5) returning id`,
    [organizationId, `Zamek testowy ${SUFFIX}`],
  );

  placeId = place.rows[0]!.id;

  const collection = await client.query<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, summary, region, status)
     values ($1, $2, $3, 'Kolekcja do sprawdzenia karty.', 'warminsko_mazurskie', 'draft')
     returning id`,
    [`mazury-${SUFFIX}`, organizationId, TITLE],
  );

  collectionId = collection.rows[0]!.id;
  await client.query(
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     values ($1, $2, $3, 1)`,
    [collectionId, placeId, organizationId],
  );
  await client.query(
    `update public.collections set status = 'published', first_published_at = now() where id = $1`,
    [collectionId],
  );
}

async function cleanUp(client: Client) {
  await client.query("delete from public.collection_places where collection_id = $1", [
    collectionId,
  ]);
  await client.query("delete from public.collections where id = $1", [collectionId]);
  await client.query("delete from public.places where id = $1", [placeId]);
}

test.describe("a card with a long voivodeship name", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeAll(() => withClient(seed));

  test.afterAll(() => withClient(cleanUp));

  for (const width of [320, 360, 390]) {
    test(`does not widen the start page with doubled text at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await waitForHydration(page);
      await page.addStyleTag({ content: "html { font-size: 200%; }" });
      await page.evaluate(() =>
        document.getAnimations().forEach((animation) => animation.finish()),
      );

      const card = page.getByRole("link", { name: new RegExp(TITLE) }).first();

      await expect(card.getByText("Warmińsko-mazurskie", { exact: true })).toHaveCount(1);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
    });
  }
});
