import { randomUUID } from "node:crypto";

import { expect, test, type Browser, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";
import { waitForEntrance } from "./scroll-support";

// E6-2 (spec E6, E6-S5): the bar of an event with a special card on the page of a collection and
// of a place (a guest too), the announcement on the home page of a signed-in explorer (saved
// collections only), the sentence about the card (switch on), the night safety sentence and the
// place marked as a place of worship. Both themes, axe, 390 and 320 px. The events are made as the
// superuser, with the time triggers off for those statements (an event that already runs cannot
// get there through the application). Needs a migrated, seeded database; without it the spec is
// skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const EXPLORER = "user@demo.krajozbior.local";
const THEME_COOKIE = "krajozbior-theme";
const LABEL = "Wydarzenie z kartą specjalną";
const NO_CARD_LABEL = "Wydarzenie";
const CARD_SENTENCE = "Wizyta na miejscu w tym czasie daje kartę legendarną.";
const COUNT_SENTENCE = "Kartę legendarną dają tylko oznaczone niżej miejsca: 2 z 3.";
const ONE_CARD_SENTENCE = "Jedna karta na osobę.";
const HELD_SENTENCE = "Masz już kartę z tego wydarzenia.";
const NIGHT_SENTENCE = "Wydarzenie obejmuje godziny nocne.";
const SIGNUP_SENTENCE = "Załóż konto przed wydarzeniem, żeby od razu potwierdzić wizytę.";
const EXCLUDED_SENTENCE = "To miejsce nie bierze udziału w wydarzeniu z kartą specjalną.";
const SIGNED_IN_SENTENCE =
  "Przed wydarzeniem zaloguj się ponownie: na miejscu nie poczekasz na kod z e-maila.";
const HOME_HEADING = "Wydarzenia w Twoich kolekcjach";
// The sentence about the card is said only with EVENTS_ANNOUNCE_ENABLED on, and the switch is read
// from the environment of the server. The main server of the run has it off (the default, as in
// production before the owner's decision); the second server of playwright.config.ts has it on
// (E2E_EVENTS_PORT, as in e2e/curator-events.spec.ts). The tests below run on the second one.
const defaultPort = process.env.E2E_PORT ?? "3000";
const disabledURL = `http://127.0.0.1:${defaultPort}`;
const enabledURL = `http://127.0.0.1:${process.env.E2E_EVENTS_PORT ?? String(Number(defaultPort) + 400)}`;

const adminClient = () =>
  new Client({ connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL) });

type Seeded = {
  collectionId: string;
  organizationId: string;
  slug: string;
  title: string;
  placeIds: string[];
  markedPlaceId: string;
};

let seeded: Seeded | null = null;

async function seed(client: Client): Promise<Seeded> {
  const org = await client.query<{ id: string }>(
    `select id from public.organizations where name = 'Gmina A (demo)'`,
  );
  const organizationId = org.rows[0]!.id;
  const suffix = randomUUID().slice(0, 8);
  const title = `Wydarzenia ${suffix}`;
  const slug = `wydarzenia-${suffix}`;
  const collection = await client.query<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, summary, region, status)
     values ($1, $2, $3, 'Trzy miejsca do sprawdzenia paska wydarzenia.', 'pomorskie', 'draft')
     returning id`,
    [slug, organizationId, title],
  );
  const collectionId = collection.rows[0]!.id;
  const placeIds: string[] = [];

  for (let index = 0; index < 3; index += 1) {
    const place = await client.query<{ id: string }>(
      `insert into public.places
         (organization_id, name, address, description, latitude, longitude, event_exclusion)
       values ($1, $2, $3, 'Opis miejsca testowego. Drugie zdanie opisu.', 54.1, 18.7, $4)
       returning id`,
      [
        organizationId,
        `Miejsce wydarzeń ${index + 1} ${suffix}`,
        `Ulica ${index + 1}, Gdańsk`,
        index === 2 ? "worship" : "none",
      ],
    );

    await client.query(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       values ($1, $2, $3, $4)`,
      [collectionId, place.rows[0]!.id, organizationId, index + 1],
    );
    placeIds.push(place.rows[0]!.id);
  }

  await client.query(
    `update public.collections set status = 'published', first_published_at = now() where id = $1`,
    [collectionId],
  );

  return {
    collectionId,
    organizationId,
    slug,
    title,
    placeIds,
    markedPlaceId: placeIds[2]!,
  };
}

// Replaces the events of the test collection with one announced event, or with none. `upcoming`:
// in two days from 22:00 to 06:00 Polish time (a night event, within the seven days of the
// announcement); `running`: from an hour ago to three hours ahead.
async function setEvent(kind: "upcoming" | "running" | "none") {
  const client = adminClient();

  await client.connect();
  try {
    await client.query("begin");
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events disable trigger ${trigger}`);
    }
    await client.query(`delete from public.collection_events where collection_id = $1`, [
      seeded!.collectionId,
    ]);

    if (kind !== "none") {
      const window =
        kind === "upcoming"
          ? `((date_trunc('day', now() at time zone 'Europe/Warsaw') + interval '2 days 22 hours')
               at time zone 'Europe/Warsaw'),
             ((date_trunc('day', now() at time zone 'Europe/Warsaw') + interval '3 days 6 hours')
               at time zone 'Europe/Warsaw')`
          : `now() - interval '1 hour', now() + interval '3 hours'`;

      await client.query(
        `insert into public.collection_events
           (collection_id, organization_id, name, starts_at, ends_at, scope, status,
            expected_attendance)
         values ($1, $2, 'Noc Muzeów testowa', ${window}, 'all_places', 'announced', 'up_to_100')`,
        [seeded!.collectionId, seeded!.organizationId],
      );
    }

    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events enable trigger ${trigger}`);
    }
    await client.query("commit");
  } finally {
    await client.end();
  }
}

async function saveCollectionForExplorer(save: boolean) {
  const client = adminClient();

  await client.connect();
  try {
    const user = await client.query<{ id: string }>(`select id from auth.users where email = $1`, [
      EXPLORER,
    ]);

    await client.query(`delete from public.saved_collections where user_id = $1`, [
      user.rows[0]!.id,
    ]);

    if (save) {
      await client.query(
        `insert into public.saved_collections (user_id, collection_id) values ($1, $2)`,
        [user.rows[0]!.id, seeded!.collectionId],
      );
    }
  } finally {
    await client.end();
  }
}

async function signedInPage(browser: Browser, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ viewport });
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

async function expectNoAccessibilityViolations(page: Page) {
  await waitForEntrance(page);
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

const overflowOf = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const bars = (page: Page) => page.getByTestId("event-bar");

test.describe("events with a special card: bar, announcement, place", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");
  test.use({ baseURL: enabledURL });

  test.beforeAll(async () => {
    const client = adminClient();

    await client.connect();
    try {
      seeded = await seed(client);
    } finally {
      await client.end();
    }
  });

  test.afterEach(async () => {
    await saveCollectionForExplorer(false);
  });

  test.afterAll(async () => {
    if (seeded === null) {
      return;
    }

    await setEvent("none");

    const client = adminClient();

    await client.connect();
    try {
      await client.query("delete from public.collection_places where collection_id = $1", [
        seeded.collectionId,
      ]);
      await client.query("delete from public.collections where id = $1", [seeded.collectionId]);
      await client.query("delete from public.places where id = any($1::uuid[])", [seeded.placeIds]);
    } finally {
      await client.end();
    }
  });

  test("a guest sees the bar on the collection page, the label above the name, in both themes", async ({
    page,
  }) => {
    await setEvent("upcoming");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/collections/${seeded!.slug}`);
    await waitForHydration(page);

    const bar = bars(page).first();

    await expect(bar).toBeVisible();
    await expect(bar.getByText(LABEL, { exact: true })).toBeVisible();
    await expect(bar.getByText("Noc Muzeów testowa")).toBeVisible();
    // The time is in Polish time: 22:00 on the first day and 06:00 on the next.
    await expect(bar).toContainText(/22:00 – .* 06:00/);
    // Two of the three places give the card (the third is a place of worship, Q1): the bar says
    // how many, and exactly those two tiles carry the mark "Daje kartę" (P-1).
    await expect(bar.getByText(COUNT_SENTENCE)).toBeVisible();
    await expect(bar.getByText(ONE_CARD_SENTENCE)).toBeVisible();
    await expect(bar.getByText(CARD_SENTENCE)).toHaveCount(0);
    await expect(page.getByTestId("place-event-card-mark")).toHaveCount(2);
    await expect(page.getByTestId("place-event-card-mark").first()).toHaveText("Daje kartę");
    await expect(bar.getByText(NIGHT_SENTENCE, { exact: false })).toBeVisible();
    await expect(bar.getByText(SIGNUP_SENTENCE)).toBeVisible();
    // The label has its own line, above the name.
    const labelBox = await bar.getByText(LABEL, { exact: true }).boundingBox();
    const nameBox = await bar.getByText("Noc Muzeów testowa").boundingBox();

    expect(labelBox!.y + labelBox!.height).toBeLessThanOrEqual(nameBox!.y + 1);

    await inBothThemes(page, async () => {
      await expect(bars(page).first()).toBeVisible();
      await expectNoAccessibilityViolations(page);
    });
  });

  test("the bar fits at 320 px: the label wraps and nothing sticks out", async ({ page }) => {
    await setEvent("upcoming");
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`/collections/${seeded!.slug}`);
    await waitForHydration(page);

    const bar = bars(page).first();

    await expect(bar).toBeVisible();
    await expect(bar.getByText(LABEL, { exact: true })).toBeVisible();
    expect(await overflowOf(page)).toBeLessThanOrEqual(0);

    const box = await bar.boundingBox();

    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);

    await inBothThemes(page, async () => {
      expect(await overflowOf(page)).toBeLessThanOrEqual(0);
      await expectNoAccessibilityViolations(page);
    });
  });

  test("a guest sees the bar on the page of a place of the collection, and none for a marked place", async ({
    page,
  }) => {
    await setEvent("upcoming");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/places/${seeded!.placeIds[0]}`);
    await waitForHydration(page);
    await expect(bars(page).first()).toBeVisible();
    await expect(bars(page).first().getByText(LABEL, { exact: true })).toBeVisible();
    await expect(page.getByText(EXCLUDED_SENTENCE)).toHaveCount(0);
    await inBothThemes(page, () => expectNoAccessibilityViolations(page));

    // A place of worship: no bar with a card; nothing yet, since the event has not started.
    await page.goto(`/places/${seeded!.markedPlaceId}`);
    await waitForHydration(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(bars(page)).toHaveCount(0);
    await expect(page.getByText(EXCLUDED_SENTENCE)).toHaveCount(0);
  });

  test("while the event runs a marked place says it gives no card, and a guest is not invited to sign up", async ({
    page,
  }) => {
    await setEvent("running");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/places/${seeded!.markedPlaceId}`);
    await waitForHydration(page);
    await expect(page.getByTestId("event-place-excluded")).toHaveText(EXCLUDED_SENTENCE);
    await expect(bars(page)).toHaveCount(0);
    await inBothThemes(page, () => expectNoAccessibilityViolations(page));

    await page.goto(`/places/${seeded!.placeIds[0]}`);
    await waitForHydration(page);
    await expect(bars(page).first().getByText(CARD_SENTENCE)).toBeVisible();
    await expect(page.getByText(SIGNUP_SENTENCE)).toHaveCount(0);
    await expect(page.getByText(EXCLUDED_SENTENCE)).toHaveCount(0);
  });

  test("with announcing switched off (the main server) the bar says nothing of a card", async ({
    browser,
  }) => {
    await setEvent("running");

    const context = await browser.newContext({ baseURL: disabledURL });
    const page = await context.newPage();

    await page.goto(`/collections/${seeded!.slug}`);
    await waitForHydration(page);
    await expect(bars(page).first()).toBeVisible();
    await expect(bars(page).first().getByText("Noc Muzeów testowa")).toBeVisible();
    await expect(bars(page).first().getByText(NO_CARD_LABEL, { exact: true })).toBeVisible();
    await expect(page.getByText(LABEL)).toHaveCount(0);
    await expect(page.getByText(CARD_SENTENCE)).toHaveCount(0);

    await page.goto(`/places/${seeded!.markedPlaceId}`);
    await waitForHydration(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByText(EXCLUDED_SENTENCE)).toHaveCount(0);
    await context.close();
  });

  test("no event, no bar", async ({ page }) => {
    await setEvent("none");
    await page.goto(`/collections/${seeded!.slug}`);
    await waitForHydration(page);
    await expect(page.getByRole("heading", { level: 1, name: seeded!.title })).toBeVisible();
    await expect(bars(page)).toHaveCount(0);
  });

  for (const size of [
    { name: "390", width: 390, height: 844 },
    { name: "1440", width: 1440, height: 900 },
  ]) {
    test(`a signed-in explorer sees the announcement for a saved collection at ${size.name}`, async ({
      browser,
    }) => {
      await setEvent("upcoming");
      await saveCollectionForExplorer(true);

      const page = await signedInPage(browser, size);
      const section = page.getByRole("region", { name: HOME_HEADING });

      await expect(section).toBeVisible();
      await expect(section.getByText(LABEL, { exact: true })).toBeVisible();
      await expect(section.getByText("Noc Muzeów testowa")).toBeVisible();
      await expect(section.getByRole("link", { name: seeded!.title })).toHaveAttribute(
        "href",
        `/collections/${seeded!.slug}`,
      );
      await expect(section.getByText(SIGNED_IN_SENTENCE)).toBeVisible();
      // Facts only, no pressure.
      await expect(section).not.toContainText(/ostatnia szansa|pozostało|zostało/i);
      expect(await overflowOf(page)).toBeLessThanOrEqual(0);
      await inBothThemes(page, async () => {
        await expect(page.getByRole("region", { name: HOME_HEADING })).toBeVisible();
        await expectNoAccessibilityViolations(page);
      });

      // The same explorer on the collection page: the bar, but no invitation to sign up.
      await page.goto(`/collections/${seeded!.slug}`);
      await waitForHydration(page);
      await expect(bars(page).first()).toBeVisible();
      await expect(page.getByText(SIGNUP_SENTENCE)).toHaveCount(0);

      await page.context().close();
    });
  }

  test("the announcement is only for the saved collections of the account, and not for a guest", async ({
    browser,
    page,
  }) => {
    await setEvent("upcoming");
    await saveCollectionForExplorer(false);

    const explorer = await signedInPage(browser, { width: 390, height: 844 });

    await expect(explorer.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(explorer.getByRole("region", { name: HOME_HEADING })).toHaveCount(0);
    await explorer.context().close();

    await page.goto("/");
    await waitForHydration(page);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("region", { name: HOME_HEADING })).toHaveCount(0);
  });

  test("a running event of a saved collection is announced too", async ({ browser }) => {
    await setEvent("running");
    await saveCollectionForExplorer(true);

    const page = await signedInPage(browser, { width: 390, height: 844 });

    await expect(page.getByRole("region", { name: HOME_HEADING })).toBeVisible();
    await expect(page.getByText(SIGNED_IN_SENTENCE)).toHaveCount(0);
    await page.context().close();
  });

  test("the description of the curator is plain text in the bar, and does not push the page wide at 320 px (P-4)", async ({
    page,
  }) => {
    await setEvent("upcoming");

    const longAddress = `https://example.org/${"a".repeat(220)}`;
    const description = `Spacer & "latarnia" > fale\n${longAddress}`;

    try {
      await setDescription(description);
      await page.setViewportSize({ width: 320, height: 640 });
      await page.goto(`/collections/${seeded!.slug}`);
      await waitForHydration(page);

      const text = page.getByTestId("event-description");

      await expect(text).toBeVisible();
      await expect(text).toContainText('Spacer & "latarnia" > fale');
      // No link made of the address, the line break stays, and nothing sticks out.
      await expect(text.locator("a")).toHaveCount(0);
      expect(await text.evaluate((node) => getComputedStyle(node).whiteSpace)).toBe("pre-line");
      expect(await overflowOf(page)).toBeLessThanOrEqual(0);
    } finally {
      await setDescription(null);
    }
  });

  test("an explorer who has the card of the event hears it in the bar, with a link to the card, and sees no marks (P-2)", async ({
    browser,
  }) => {
    await setEvent("upcoming");
    await giveCardToExplorer(true);

    try {
      const page = await signedInPage(browser, { width: 390, height: 844 });

      await page.goto(`/collections/${seeded!.slug}`);
      await waitForHydration(page);

      const bar = bars(page).first();

      await expect(bar.getByText(HELD_SENTENCE)).toBeVisible();
      await expect(bar.getByTestId("event-held-link")).toHaveAttribute("href", "#twoje-karty");
      await expect(bar.getByText(ONE_CARD_SENTENCE)).toHaveCount(0);
      await expect(bar.getByText(COUNT_SENTENCE)).toHaveCount(0);
      await expect(page.getByTestId("place-event-card-mark")).toHaveCount(0);
      await expect(page.locator("#twoje-karty")).toBeVisible();
      await expectNoAccessibilityViolations(page);

      await page.goto(`/places/${seeded!.placeIds[0]}`);
      await waitForHydration(page);
      await expect(bars(page).first().getByText(HELD_SENTENCE)).toBeVisible();
      await expect(bars(page).first().getByTestId("event-held-link")).toHaveAttribute(
        "href",
        "/my/collections#karty-legendarne",
      );
      await page.context().close();
    } finally {
      await giveCardToExplorer(false);
    }
  });
});

// The description of the one event of the test collection (written as the superuser, so the test
// can put in a text that the form would refuse: the bar must not trust the validation).
async function setDescription(text: string | null) {
  const client = adminClient();

  await client.connect();
  try {
    await client.query("begin");
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events disable trigger ${trigger}`);
    }
    await client.query(
      `update public.collection_events set description = $2 where collection_id = $1`,
      [seeded!.collectionId, text],
    );
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events enable trigger ${trigger}`);
    }
    await client.query("commit");
  } finally {
    await client.end();
  }
}

// A card of the event of the test collection for the demo explorer (or its removal), made as the
// superuser: the card of a visit needs a position on the spot, which this spec does not need.
async function giveCardToExplorer(give: boolean) {
  const client = adminClient();

  await client.connect();
  try {
    const user = await client.query<{ id: string }>(`select id from auth.users where email = $1`, [
      EXPLORER,
    ]);
    const userId = user.rows[0]!.id;

    await client.query(
      `delete from public.legendary_cards where user_id = $1 and collection_title = $2`,
      [userId, seeded!.title],
    );

    if (give) {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query(
        `insert into public.legendary_cards
           (user_id, event_id, collection_id, place_id, event_name, collection_title, place_name,
            card_category, event_starts_at, event_ends_at, granted_at, opened_at)
         select $1, e.id, e.collection_id, $3, e.name, $4, 'Miejsce testowe', 'culture_night',
                e.starts_at, e.ends_at, now(), now()
           from public.collection_events e
          where e.collection_id = $2`,
        [userId, seeded!.collectionId, seeded!.placeIds[0], seeded!.title],
      );
      await client.query("commit");
    }
  } finally {
    await client.end();
  }
}
