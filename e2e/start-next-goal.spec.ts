import { randomUUID } from "node:crypto";

import { expect, test, type Browser, type Page } from "@playwright/test";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// Kolejny cel na Starcie i „Jestem na miejscu” jednym dotknięciem. Po wizycie Start podaje ten sam
// cel co strona miejsca (najbliższe nieodwiedzone miejsce, liczone od miejsca ostatniej wizyty), a
// przycisk ze Startu otwiera miejsce w kolekcji z banera i od razu sprawdza położenie. Kolekcja
// testowa ma cztery miejsca: pierwsze (też w drugiej kolekcji, która alfabetycznie stoi przed nią)
// leży w punkcie ORIGIN; z listy pierwsze nieodwiedzone po wizycie byłoby dalekie, najbliższe
// stoi tuż obok. Wymaga zmigrowanej bazy z seedem; bez niej spec jest pomijany.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const EXPLORER = "user@demo.krajozbior.local";

const ORIGIN = { latitude: 50.5, longitude: 19.5 };
// About 1 km from ORIGIN: the nearest place after a visit in ORIGIN.
const NEAR = { latitude: 50.509, longitude: 19.5 };
// The next on the list, but far from ORIGIN.
const FAR_ON_LIST = { latitude: 54.0, longitude: 18.0 };
const FARTHER = { latitude: 50.9, longitude: 19.5 };

const adminClient = () =>
  new Client({ connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL) });

type Seeded = {
  collectionId: string;
  slug: string;
  title: string;
  otherSlug: string;
  otherTitle: string;
  originId: string;
  names: { origin: string; far: string; near: string; farther: string };
};

let seeded: Seeded | null = null;

async function seed(client: Client): Promise<Seeded> {
  const org = await client.query<{ id: string }>(
    `select id from public.organizations where name = 'Gmina A (demo)'`,
  );
  const organizationId = org.rows[0]!.id;
  const suffix = randomUUID().slice(0, 8);
  const names = {
    origin: `Brama ${suffix}`,
    far: `Aleja ${suffix}`,
    near: `Cerkiew ${suffix}`,
    farther: `Dwór ${suffix}`,
  };
  const make = async (title: string, slug: string) =>
    (
      await client.query<{ id: string }>(
        `insert into public.collections (slug, organization_id, title, summary, region, status)
         values ($1, $2, $3, 'Kolekcja do sprawdzenia kolejnego celu.', 'malopolskie', 'draft')
         returning id`,
        [slug, organizationId, title],
      )
    ).rows[0]!.id;
  const collectionId = await make(`Cel ${suffix}`, `cel-${suffix}`);
  // The second collection of the first place: its title comes first alphabetically.
  const otherId = await make(`Aaa Druga ${suffix}`, `aaa-druga-${suffix}`);
  const place = async (name: string, point: { latitude: number; longitude: number }) =>
    (
      await client.query<{ id: string }>(
        `insert into public.places (organization_id, name, address, description, latitude, longitude)
         values ($1, $2, 'Ulica 1, Kraków', 'Opis miejsca testowego. Drugie zdanie opisu.', $3, $4)
         returning id`,
        [organizationId, name, point.latitude, point.longitude],
      )
    ).rows[0]!.id;
  const link = (collection: string, placeId: string, position: number) =>
    client.query(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       values ($1, $2, $3, $4)`,
      [collection, placeId, organizationId, position],
    );
  const originId = await place(names.origin, ORIGIN);

  await link(collectionId, originId, 1);
  await link(otherId, originId, 1);
  await link(collectionId, await place(names.far, FAR_ON_LIST), 2);
  await link(collectionId, await place(names.near, NEAR), 3);
  await link(collectionId, await place(names.farther, FARTHER), 4);

  for (const id of [collectionId, otherId]) {
    await client.query(
      `update public.collections set status = 'published', first_published_at = now() where id = $1`,
      [id],
    );
  }

  return {
    collectionId,
    slug: `cel-${suffix}`,
    title: `Cel ${suffix}`,
    otherSlug: `aaa-druga-${suffix}`,
    otherTitle: `Aaa Druga ${suffix}`,
    originId,
    names,
  };
}

async function explorerData(setup: (client: Client, userId: string) => Promise<void>) {
  const client = adminClient();

  await client.connect();
  try {
    const user = await client.query<{ id: string }>(`select id from auth.users where email = $1`, [
      EXPLORER,
    ]);

    await setup(client, user.rows[0]!.id);
  } finally {
    await client.end();
  }
}

const clearExplorer = () =>
  explorerData(async (client, userId) => {
    await client.query(`delete from public.visits where user_id = $1`, [userId]);
    await client.query(`delete from public.saved_collections where user_id = $1`, [userId]);
  });

// The test collection is the only saved one, so it is the banner of the start page.
const saveCollection = () =>
  explorerData(async (client, userId) => {
    await client.query(
      `insert into public.saved_collections (user_id, collection_id) values ($1, $2)`,
      [userId, seeded!.collectionId],
    );
  });

async function visitCount(): Promise<number> {
  const client = adminClient();

  await client.connect();
  try {
    return Number(
      (
        await client.query<{ n: string }>(
          `select count(*) as n from public.visits
            where user_id = (select id from auth.users where email = $1)`,
          [EXPLORER],
        )
      ).rows[0]!.n,
    );
  } finally {
    await client.end();
  }
}

async function signedInPage(
  browser: Browser,
  position: { latitude: number; longitude: number } | null,
): Promise<Page> {
  const context = await browser.newContext(
    position === null
      ? {}
      : { permissions: ["geolocation"], geolocation: { ...position, accuracy: 20 } },
  );
  const page = await context.newPage();

  await page.goto("/login?haslo=1");
  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(EXPLORER);
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);

  return page;
}

const mine = (page: Page) => page.getByRole("region", { name: "Moje kolekcje" });

async function openFromStart(page: Page) {
  await page.goto("/");
  await waitForHydration(page);
  await expect(mine(page).getByText(/^Kolejny cel: \S/)).toBeVisible();
  await mine(page).getByRole("link", { name: "Jestem na miejscu" }).click();
}

test.describe("kolejny cel na Starcie", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeAll(async () => {
    const client = adminClient();

    await client.connect();
    try {
      seeded = await seed(client);
    } finally {
      await client.end();
    }
  });

  test.beforeEach(async () => {
    await clearExplorer();
    await saveCollection();
  });
  test.afterEach(clearExplorer);

  test("one tap on the start page records the visit in the collection of the banner, and the next goal is the same on both pages", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, ORIGIN);

    await page.goto("/");
    await waitForHydration(page);
    // Without a visit in the collection: the first unvisited place of the list.
    await expect(mine(page).getByRole("link", { name: seeded!.names.origin })).toBeVisible();
    // Watches every change of the page after the tap: the collection of the visit must never stand
    // both in "Twoje kolekcje z tym miejscem" and in the visible "Kolekcje z tym miejscem".
    await page.evaluate((slug) => {
      const w = window as unknown as { duplicated: boolean };
      w.duplicated = false;
      new MutationObserver(() => {
        const yours = document.querySelector("ul#co-dalej");
        const rest = document.querySelector("#kolekcje + ul");
        const visibleRest = rest !== null && rest.closest("[hidden]") === null;

        if (
          visibleRest &&
          yours?.querySelector(`a[href="/collections/${slug}"]`) &&
          rest.querySelector(`a[href="/collections/${slug}"]`)
        ) {
          w.duplicated = true;
        }
      }).observe(document, { subtree: true, childList: true, attributes: true });
    }, seeded!.slug);
    await mine(page).getByRole("link", { name: "Jestem na miejscu" }).click();

    // One tap: the place opens in the collection of the banner (not the other one, which comes
    // first alphabetically) and the position is checked at once, with no second tap.
    await expect(page).toHaveURL(
      new RegExp(`/places/${seeded!.originId}\\?kolekcja=${seeded!.slug}$`),
    );
    await expect(page.getByText(`${seeded!.names.origin} jest w Twoim albumie.`)).toBeVisible();
    await expect(page.getByText(new RegExp(`^Miejsce 1 z 4 · ${seeded!.title}$`))).toBeVisible();
    await expect(page.getByRole("button", { name: "Potwierdzam wizytę" })).toHaveCount(0);
    expect(await visitCount()).toBe(1);

    // The place page names the nearest unvisited place counted from this visit.
    const list = page.getByRole("list", { name: "Twoje kolekcje z tym miejscem" });

    await expect(list.getByRole("link", { name: seeded!.names.near })).toBeVisible();
    await expect(list.getByRole("link", { name: seeded!.names.far })).toHaveCount(0);
    expect(
      await page.evaluate(() => (window as unknown as { duplicated: boolean }).duplicated),
    ).toBe(false);
    // The page was refreshed after the visit, and the order to check did not come back.
    expect(new URL(page.url()).search).toBe(`?kolekcja=${seeded!.slug}`);

    // The start page says the same, not the first unvisited place of the list.
    await page.goto("/");
    await waitForHydration(page);
    await expect(mine(page).getByRole("link", { name: seeded!.names.near }).first()).toBeVisible();
    await expect(mine(page).getByRole("link", { name: seeded!.names.far })).toHaveCount(0);
    await page.context().close();
  });

  test("when every place is closed the goal is the one that opens first, and the main button does not lead to a closed place", async ({
    browser,
  }) => {
    const day = (offset: number) => {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(
        new Date(),
      );
      const [year, month, date] = today.split("-").map(Number);

      return new Date(Date.UTC(year!, month! - 1, date! + offset)).toISOString().slice(0, 10);
    };
    // The place that opens first is neither the first of the list nor the nearest to anything.
    const closures: [string, number][] = [
      [seeded!.names.origin, 30],
      [seeded!.names.far, 9],
      [seeded!.names.near, 10],
      [seeded!.names.farther, 40],
    ];
    const setClosures = (on: boolean) =>
      explorerData(async (client) => {
        for (const [name, offset] of closures) {
          await client.query(
            `update public.places
                set unavailable_until = $2::date,
                    unavailable_reason = case when $2::date is null then null else 'works' end,
                    unavailable_message = case when $2::date is null then null
                                               else 'Trwa remont, wejście zamknięte.' end
              where name = $1`,
            [name, on ? day(offset) : null],
          );
        }
      });

    await setClosures(true);
    try {
      const page = await signedInPage(browser, ORIGIN);

      await page.goto("/");
      await waitForHydration(page);
      await expect(mine(page).getByText(/^Kolejny cel: /)).toContainText(seeded!.names.far);
      await expect(mine(page).getByText(/^Kolejny cel: /)).toContainText("Zamknięte do");
      await expect(mine(page).getByRole("link", { name: "Jestem na miejscu" })).toHaveCount(0);
      await mine(page).getByRole("link", { name: "Zobacz miejsce" }).click();
      await expect(page).toHaveURL(new RegExp(`/places/[0-9a-f-]+\\?kolekcja=${seeded!.slug}$`));
      // Desktop viewport: the date stands in the frame above the visit, the pinned-bar line is hidden.
      await expect(page.getByTestId("visit-closed-note")).toBeHidden();
      await expect(page.getByTestId("place-unavailable-notice")).toContainText(
        /Tymczasowo zamknięte do \d{1,2} \p{L}+ \d{4}/u,
      );
      await expect(page.getByRole("button", { name: "Potwierdzam wizytę" })).toBeVisible();
      await page.context().close();
    } finally {
      await setClosures(false);
    }
  });

  test("too far: the same message as after „Potwierdzam wizytę”, and the check can be repeated", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, FAR_ON_LIST);

    await openFromStart(page);
    await expect(
      page.getByRole("status").filter({ hasText: /Jesteś .*\skm od miejsca\./ }),
    ).toBeVisible();
    await expect(page.getByText(new RegExp(`^Miejsce 1 z 4 · ${seeded!.title}$`))).toBeVisible();
    await expect(page.getByRole("button", { name: "Sprawdź ponownie" })).toBeVisible();
    // The order is gone from the address, so a reload does not ask for the position again.
    await expect(page).toHaveURL(new RegExp(`\\?kolekcja=${seeded!.slug}$`));
    expect(await visitCount()).toBe(0);
    await page.context().close();
  });

  test("a refused permission shows its own message", async ({ browser }) => {
    const page = await signedInPage(browser, null);

    await openFromStart(page);
    await expect(
      page.getByRole("alert").filter({ hasText: "Nie mamy dostępu do lokalizacji." }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Sprawdź ponownie" })).toBeVisible();
    expect(await visitCount()).toBe(0);
    await page.context().close();
  });

  test("a place opened from a collection names that collection, also on the way to sign in", async ({
    page,
  }) => {
    await page.goto(`/collections/${seeded!.slug}`);
    await page.getByRole("main").getByRole("link", { name: seeded!.names.origin }).click();

    // Not the other collection of the place, which comes first alphabetically.
    const back = `/places/${seeded!.originId}?kolekcja=${seeded!.slug}`;

    await expect(page).toHaveURL(back);
    await expect(page.getByText(new RegExp(`^Miejsce 1 z 4 · ${seeded!.title}$`))).toBeVisible();

    // The links in the header lead back to the same address.
    await expect(
      page.getByRole("banner").getByRole("link", { name: "Zaloguj się", exact: true }),
    ).toHaveAttribute("href", `/login?returnTo=${encodeURIComponent(back)}`);

    await page.getByRole("main").getByRole("link", { name: "Zaloguj się", exact: true }).click();
    await expect(page).toHaveURL(`/login?returnTo=${encodeURIComponent(back)}`);
  });

  test("an unknown collection in the address is ignored, a known one names the head", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, ORIGIN);
    const head = (title: string) =>
      page.getByText(new RegExp(`^Miejsce 1 z \\d+ · ${title}$`)).first();

    await page.goto(`/places/${seeded!.originId}?kolekcja=nie-ma-takiej&sprawdz=1`);
    await waitForHydration(page);
    // The first collection alphabetically; an unknown one does not redirect anywhere. The order to
    // check works for the explorer who stands at the place, so the visit is recorded.
    await expect(head(seeded!.otherTitle)).toBeVisible();
    await expect(page).toHaveURL(
      new RegExp(`/places/${seeded!.originId}\\?kolekcja=nie-ma-takiej$`),
    );
    // The address is cleaned before the visit is saved: wait for the save, or clearing the explorer
    // can run first and the visit lands afterwards.
    await expect(page.getByText(`${seeded!.names.origin} jest w Twoim albumie.`)).toBeVisible();
    await expect.poll(visitCount).toBe(1);
    await clearExplorer();

    await page.goto(`/places/${seeded!.originId}?kolekcja=${seeded!.slug}`);
    await expect(head(seeded!.title)).toBeVisible();
    // Without the order the position is not checked on its own.
    await expect(page.getByRole("button", { name: "Potwierdzam wizytę" })).toBeVisible();
    expect(await visitCount()).toBe(0);
    await page.context().close();
  });
});
