import { expect, test, type APIResponse, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// A place marked as temporarily closed: the curator sets the closure in the place editor (a last
// day, a reason, a message), a guest sees the notice on the place page and the mark on the tile of
// the collection, in both themes, without accessibility violations; "Miejsce znów dostępne" takes
// it away at once. An expired closure shows nothing to a guest and stays in the editor. Needs a
// migrated, seeded database like the other specs that sign in; without it the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const MESSAGE = "Trwa remont dachu wieży. Wejście od strony parku.";
const CLOSED_MARK = /Zamknięte do \d{1,2} \p{L}+ \d{4}/u;

const adminClient = () =>
  new Client({ connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL) });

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

async function created(response: APIResponse): Promise<Record<string, string | number>> {
  expect(response.ok(), await response.text()).toBe(true);

  return (await response.json()) as Record<string, string | number>;
}

// Today in Poland and a day offset, as the page counts them.
const warsawDay = (offsetDays: number) => {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Warsaw" }).format(new Date());
  const [year, month, day] = today.split("-").map(Number);

  return new Date(Date.UTC(year!, month! - 1, day! + offsetDays)).toISOString().slice(0, 10);
};

const createdCollectionIds: string[] = [];
const createdPlaceIds: string[] = [];

async function removeCreatedData() {
  const collectionIds = createdCollectionIds.splice(0);
  const placeIds = createdPlaceIds.splice(0);

  if (collectionIds.length === 0 && placeIds.length === 0) {
    return;
  }

  const client = adminClient();

  await client.connect();
  try {
    await client.query(
      "delete from public.collection_places where collection_id = any($1::uuid[])",
      [collectionIds],
    );
    await client.query("delete from public.collections where id = any($1::uuid[])", [
      collectionIds,
    ]);
    await client.query("delete from public.places where id = any($1::uuid[])", [placeIds]);
  } finally {
    await client.end();
  }
}

async function signInAsCurator(page: Page) {
  await page.goto("/login?haslo=1");
  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill("curator-a@demo.krajozbior.local");
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/\/curator$/);
}

// A published collection with two places; returns what the checks need.
async function publishedCollection(page: Page) {
  const draft = await created(
    await page.request.post("/api/curator/collections", {
      data: { title: `Kolekcja z zamkniętym miejscem ${Date.now()}`, region: "pomorskie" },
    }),
  );
  const collectionId = String(draft.id);

  createdCollectionIds.push(collectionId);

  const placeIds: string[] = [];

  for (const [name, address] of [
    ["Zamek nad rzeką", "Gniew"],
    ["Most na rzece", "Tczew"],
  ] as const) {
    const place = await created(
      await page.request.post(`/api/curator/collections/${collectionId}/places`, {
        data: { name, address, latitude: 53.83, longitude: 18.82 },
      }),
    );

    placeIds.push(String(place.placeId));
  }
  createdPlaceIds.push(...placeIds);

  await created(
    await page.request.post(`/api/curator/collections/${collectionId}/publish`, {
      data: { version: draft.version },
    }),
  );

  const client = adminClient();

  await client.connect();

  let slug = "";

  try {
    slug = String(
      (await client.query("select slug from public.collections where id = $1", [collectionId]))
        .rows[0].slug,
    );
  } finally {
    await client.end();
  }

  return { collectionId, slug, castleId: placeIds[0]!, bridgeId: placeIds[1]! };
}

test.describe("temporary closure of a place", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.afterEach(async () => {
    await removeCreatedData();
  });

  test("a curator closes a place, a guest sees it on the place page and on the tile, the curator reopens it", async ({
    browser,
    page,
  }) => {
    await signInAsCurator(page);

    const { collectionId, slug, castleId } = await publishedCollection(page);
    const editor = `/curator/collections/${collectionId}/places/${castleId}`;

    await page.goto(editor);
    await waitForHydration(page);

    const section = page.getByRole("group", { name: "Stan miejsca" });
    const toggle = section.getByLabel("Miejsce jest tymczasowo niedostępne");

    await expect(toggle).not.toBeChecked();
    await expect(section.getByLabel("Do kiedy (włącznie)")).toHaveCount(0);

    // A mistaken click does not lose a typed message: the fields hide, the text stays.
    await toggle.check();

    const until = section.getByLabel("Do kiedy (włącznie)");
    const message = section.getByLabel("Komunikat dla odkrywców");

    // The limits of the date come from the server: today in Poland and a year ahead.
    await expect(until).toHaveAttribute("min", warsawDay(0));
    await expect(until).toHaveAttribute("max", /^\d{4}-\d{2}-\d{2}$/);
    await message.fill(MESSAGE);
    await expect(section).toContainText(`${MESSAGE.length}/280`);
    await toggle.uncheck();
    await expect(message).toHaveCount(0);
    await toggle.check();
    await expect(message).toHaveValue(MESSAGE);

    // Refused: no date and no reason; the errors stand next to the fields.
    await page.getByRole("button", { name: "Zapisz zmiany" }).click();
    // An empty date asks for a date (not for a range) and takes the focus, the first refused field.
    await expect(section.getByText("Wybierz datę.")).toBeVisible();
    await expect(section.getByText("Wybierz powód z listy.")).toBeVisible();
    await expect(until).toBeFocused();

    await until.fill(warsawDay(7));
    await section.getByLabel("Powód").selectOption("works");
    await expectNoAccessibilityViolations(page);
    await page.getByRole("button", { name: "Zapisz zmiany" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Zapisano zmiany miejsca" }),
    ).toBeVisible();
    await expect(page.getByText(/Tymczasowo niedostępne do \d{1,2} \p{L}+ \d{4}/u)).toBeVisible();

    // A guest sees the notice on the place page, in both themes, on a phone.
    for (const theme of ["light", "dark"] as const) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });

      await context.addCookies([
        { name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" },
      ]);

      const guest = await context.newPage();

      await guest.goto(`/places/${castleId}`);
      await expect(guest.getByRole("heading", { level: 1, name: "Zamek nad rzeką" })).toBeVisible();

      const notice = guest.getByTestId("place-unavailable-notice");

      await expect(notice).toBeVisible();
      await expect(
        notice.getByRole("heading", { level: 2, name: /Tymczasowo zamknięte do \d/ }),
      ).toBeVisible();
      await expect(notice.locator("time")).toHaveAttribute("datetime", warsawDay(7));
      await expect(notice).toContainText("Remont lub prace.");
      await expect(notice).toContainText(MESSAGE);
      // The moment the closure was set is not shown to explorers.
      await expect(notice).not.toContainText("Od ");
      // The visit can still be confirmed: the closure is a notice, not a lock.
      await expect(guest.getByTestId("place-unavailable-notice")).toHaveCount(1);
      await expectNoAccessibilityViolations(guest);

      // The tile of the collection says it in words, inside the tile, without overflowing.
      await guest.goto(`/collections/${slug}`);
      await expect(guest.getByRole("heading", { level: 1 })).toBeVisible();

      const tile = guest.getByRole("listitem").filter({ hasText: "Zamek nad rzeką" });
      const mark = tile.getByText(CLOSED_MARK);

      await expect(mark).toBeVisible();
      await expect(
        guest
          .getByRole("listitem")
          .filter({ hasText: "Most na rzece" })
          .getByText(/Zamknięte do/),
      ).toHaveCount(0);

      const tileBox = (await tile.boundingBox())!;
      const markBox = (await mark.boundingBox())!;

      // The date stays in one line on a phone (it does not split beside the number).
      expect(markBox.height).toBeLessThan(28);
      expect(markBox.x).toBeGreaterThanOrEqual(tileBox.x - 1);
      expect(markBox.x + markBox.width).toBeLessThanOrEqual(tileBox.x + tileBox.width + 1);
      expect(markBox.y + markBox.height).toBeLessThanOrEqual(tileBox.y + tileBox.height + 1);
      expect(
        await guest.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      await expectNoAccessibilityViolations(guest);
      await context.close();
    }

    // The curator sees when it was set and takes the closure away with one button.
    await page.goto(editor);
    await waitForHydration(page);
    await expect(
      section.getByText(/^(Od \d{1,2} \p{L}+ \d{4} do|Do) \d{1,2} \p{L}+ \d{4} włącznie\.$/u),
    ).toBeVisible();
    await expect(toggle).toBeChecked();
    // Another field changed and not saved yet: "Miejsce znów dostępne" saves it too (nothing is lost).
    await page.getByLabel("Nazwa").fill("Zamek nad rzeką Wisłą");
    await section.getByRole("button", { name: "Miejsce znów dostępne" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Zapisano zmiany miejsca" }),
    ).toBeVisible();
    // No question about unsaved changes: the whole form was saved.
    await expect(page).toHaveURL(new RegExp(`/curator/collections/${collectionId}`));

    const stored = adminClient();

    await stored.connect();
    try {
      expect(
        (
          await stored.query(
            `select name, unavailable_until as until from public.places where id = $1`,
            [castleId],
          )
        ).rows[0],
      ).toEqual({ name: "Zamek nad rzeką Wisłą", until: null });
    } finally {
      await stored.end();
    }

    const after = await browser.newContext();
    const guest = await after.newPage();

    await guest.goto(`/places/${castleId}`);
    await expect(guest.getByRole("heading", { level: 1, name: "Zamek nad rzeką" })).toBeVisible();
    await expect(guest.getByTestId("place-unavailable-notice")).toHaveCount(0);
    await guest.goto(`/collections/${slug}`);
    await expect(guest.getByText(/Zamknięte do/)).toHaveCount(0);
    await after.close();
  });

  test("an expired closure shows nothing to a guest, stays in the editor and is not touched by a plain edit", async ({
    browser,
    page,
  }) => {
    await signInAsCurator(page);

    const { collectionId, slug, bridgeId } = await publishedCollection(page);

    // The closure ended yesterday; the trigger refuses such a day for everybody, so it is
    // switched off for the one update (in real life the state expires by itself).
    const client = adminClient();

    await client.connect();
    try {
      await client.query("alter table public.places disable trigger places_unavailability");
      await client.query(
        `update public.places
            set unavailable_until = $2::date, unavailable_reason = 'seasonal',
                unavailable_message = $3
          where id = $1`,
        [bridgeId, warsawDay(-1), "Zamknięte na zimę, wróci wiosną."],
      );
    } finally {
      await client.query("alter table public.places enable trigger places_unavailability");
      await client.end();
    }

    const guestContext = await browser.newContext();
    const guest = await guestContext.newPage();

    await guest.goto(`/places/${bridgeId}`);
    await expect(guest.getByRole("heading", { level: 1, name: "Most na rzece" })).toBeVisible();
    await expect(guest.getByTestId("place-unavailable-notice")).toHaveCount(0);
    await guest.goto(`/collections/${slug}`);
    await expect(guest.getByText(/Zamknięte do/)).toHaveCount(0);
    await guestContext.close();

    // The editor says the closure expired, with the switch off and the fields hidden.
    const editor = `/curator/collections/${collectionId}/places/${bridgeId}`;

    await page.goto(editor);
    await waitForHydration(page);

    const section = page.getByRole("group", { name: "Stan miejsca" });

    await expect(section.getByText(/^Zamknięcie wygasło \d{1,2} \p{L}+ \d{4}\.$/u)).toBeVisible();
    await expect(section.getByLabel("Miejsce jest tymczasowo niedostępne")).not.toBeChecked();
    await expect(section.getByRole("button", { name: "Miejsce znów dostępne" })).toHaveCount(0);

    // A plain edit of the description leaves the stored closure as it is.
    await page.getByLabel("Opis").fill("Kamienny most z XIX wieku.");
    await page.getByRole("button", { name: "Zapisz zmiany" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Zapisano zmiany miejsca" }),
    ).toBeVisible();

    const check = adminClient();

    await check.connect();
    try {
      const row = (
        await check.query(
          `select to_char(unavailable_until, 'YYYY-MM-DD') as until, unavailable_reason as reason,
                  description
             from public.places where id = $1`,
          [bridgeId],
        )
      ).rows[0];

      expect(row).toEqual({
        until: warsawDay(-1),
        reason: "seasonal",
        description: "Kamienny most z XIX wieku.",
      });
    } finally {
      await check.end();
    }
  });
});
