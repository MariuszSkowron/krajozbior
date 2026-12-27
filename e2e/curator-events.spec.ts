import { expect, test, type Locator, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// E6-1b: the panel "Wydarzenia z kartą specjalną" in the editor of a collection with 160 places,
// with announcing switched off (the server of the run) and on (the second server of
// playwright.config.ts, E2E_PORT + 400): a draft, the masowy wybór miejsc (search, "Zaznacz
// wszystkie widoczne", "Odznacz wszystkie", the counter, a marked place that cannot be ticked), the
// save of the whole set, the announcement and its refusal, the cancellation, the delete, axe in
// both themes. Needs a migrated, seeded database; without one the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const defaultPort = process.env.E2E_PORT ?? "3000";
const disabledURL = `http://127.0.0.1:${defaultPort}`;
const enabledURL = `http://127.0.0.1:${process.env.E2E_EVENTS_PORT ?? String(Number(defaultPort) + 400)}`;

const PLACES = 160;
const MUSEUMS = 60;
const MARKED = "Muzeum 3";

let collectionId = "";
let placeIds: string[] = [];

const admin = () =>
  new Client({ connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL) });

async function seedCollection(): Promise<void> {
  const client = admin();

  await client.connect();
  try {
    const { rows: members } = await client.query<{ organization_id: string }>(
      `select m.organization_id from public.organization_members m
         join auth.users u on u.id = m.user_id
        where u.email = 'curator-a@demo.krajozbior.local' limit 1`,
    );
    const organizationId = members[0].organization_id;
    const slug = `e2e-wydarzenia-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const { rows: collections } = await client.query<{ id: string }>(
      `insert into public.collections (slug, organization_id, title, region, status, first_published_at)
       values ($1, $2, 'Muzea na szlaku (wydarzenia)', 'pomorskie', 'published', now()) returning id`,
      [slug, organizationId],
    );

    collectionId = collections[0].id;

    const { rows: places } = await client.query<{ id: string }>(
      `insert into public.places (organization_id, name, address, latitude, longitude)
       select $1,
              case when g <= $2 then 'Muzeum ' || g else 'Park ' || g end,
              'Gdańsk, ul. Testowa ' || g, 54.35, 18.65
         from generate_series(1, $3::int) g
       returning id`,
      [organizationId, MUSEUMS, PLACES],
    );

    placeIds = places.map((row) => row.id);

    await client.query(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       select $1, p, $2, o from unnest($3::uuid[]) with ordinality as t(p, o)`,
      [collectionId, organizationId, placeIds],
    );
    await client.query(
      `update public.places set event_exclusion = 'memorial' where name = $1 and id = any($2::uuid[])`,
      [MARKED, placeIds],
    );
  } finally {
    await client.end();
  }
}

async function removeCollection(): Promise<void> {
  if (collectionId === "") {
    return;
  }

  const client = admin();

  await client.connect();
  try {
    // Only a draft is deleted (the guard of the time of an event): the cleanup of an announced or
    // a cancelled event switches the two triggers off for this transaction, as events-notice.spec.ts.
    await client.query("begin");
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events disable trigger ${trigger}`);
    }
    await client.query("delete from public.collection_events where collection_id = $1", [
      collectionId,
    ]);
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events enable trigger ${trigger}`);
    }
    await client.query("commit");
    await client.query("delete from public.collection_places where collection_id = $1", [
      collectionId,
    ]);
    await client.query("delete from public.collections where id = $1", [collectionId]);
    await client.query("delete from public.places where id = any($1::uuid[])", [placeIds]);
  } finally {
    await client.end();
  }

  collectionId = "";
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

// The panel in each theme (the cookie is read on a fresh load), then the check; the state of the
// forms is rebuilt by `prepare` after each load.
async function inBothThemes(page: Page, url: string, prepare: () => Promise<void>) {
  for (const theme of ["dark", "light"]) {
    await page.context().addCookies([{ name: "krajozbior-theme", value: theme, url: page.url() }]);
    await page.goto(url);
    await waitForHydration(page);
    await expect(page.locator("html")).toHaveClass(new RegExp(`theme-${theme}`));
    await prepare();
    await expectNoAccessibilityViolations(page);
  }
}

const day = (offset: number, time: string) =>
  `${new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)}T${time}`;

const section = (page: Page) => page.getByRole("region", { name: "Wydarzenia z kartą specjalną" });
const status = (scope: Locator, text: string) =>
  scope.getByRole("status").filter({ hasText: text });

// Records, at the moment each `<dialog>` is opened with `showModal`, the text of the element its
// `aria-labelledby` points at (the name a screen reader reads when the window opens).
async function recordDialogTitles(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __dialogTitles: string[] };

    w.__dialogTitles = [];

    const original = HTMLDialogElement.prototype.showModal;

    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      const id = this.getAttribute("aria-labelledby");

      w.__dialogTitles.push(
        (id ? document.getElementById(id)?.textContent : null)?.trim() ?? "(no title)",
      );
      original.call(this);
    };
  });
}

const openedWithTitles = (page: Page) =>
  page.evaluate(() => (window as unknown as { __dialogTitles: string[] }).__dialogTitles);

async function fillNewEvent(page: Page, name: string, offset: number) {
  const events = section(page);

  await events.getByRole("button", { name: "Nowe wydarzenie" }).click();

  const form = events.getByTestId("event-form");

  await form.getByLabel("Nazwa wydarzenia").fill(name);
  await form.getByLabel("Początek").fill(day(offset, "19:00"));
  await form.getByLabel("Koniec").fill(day(offset, "23:00"));
  await form.getByRole("radio", { name: "Wybrane miejsca" }).check();
  await form.getByRole("radio", { name: "Dziedzictwo" }).check();

  return form;
}

for (const enabled of [false, true]) {
  test.describe(`events panel, announcing ${enabled ? "on" : "off"}`, () => {
    test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");
    test.use({ baseURL: enabled ? enabledURL : disabledURL });

    test.beforeAll(seedCollection);
    test.afterAll(removeCollection);

    test("draft, the choice of places in bulk, the announcement, the cancellation", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await recordDialogTitles(page);
      await signInAsCurator(page);

      const editor = `/curator/collections/${collectionId}`;

      await page.goto(editor);
      await waitForHydration(page);

      const events = section(page);

      await expect(events.getByText("Karta nie może być warunkiem nagrody.")).toBeVisible();
      await expect(events.getByText("Ogłaszanie wydarzeń jest wyłączone.")).toHaveCount(
        enabled ? 0 : 1,
      );

      // The form: the category with the preview of the card, the range with the request for contact.
      const form = await fillNewEvent(page, "Noc Muzeów", 30);

      await expect(form.locator("article").getByText("Dziedzictwo")).toBeVisible();
      await form.getByLabel("Spodziewana liczba uczestników").selectOption("100_500");
      await expect(form.getByText("najpóźniej 7 dni przed startem")).toBeVisible();
      await form.getByLabel("Spodziewana liczba uczestników").selectOption("up_to_100");
      await expect(form.getByText("najpóźniej 7 dni przed startem")).toHaveCount(0);
      await expectNoAccessibilityViolations(page);

      const item = events.getByTestId("event-item").filter({ hasText: "Noc Muzeów" });

      // K5-03: the refresh after the save is held here, so the state is checked, not the time. The
      // form stays and says "Zapisuję…" until the card of the new event is on the list.
      let releaseRefresh: () => void = () => undefined;
      const refreshGate = new Promise<void>((resolve) => {
        releaseRefresh = resolve;
      });

      await page.route("**/*_rsc=*", async (route) => {
        await refreshGate;
        await route.continue();
      });
      await form.getByRole("button", { name: "Zapisz szkic" }).click();

      const saving = form.getByRole("button", { name: "Zapisuję…" });

      await expect(saving).toHaveAttribute("aria-disabled", "true");
      await expect(item).toHaveCount(0);
      releaseRefresh();

      // The result stands at the new event, in the window, and the focus is on its heading.
      const arrivalStatus = status(item, "Zapisano szkic wydarzenia");

      await expect(arrivalStatus).toBeVisible();
      await expect(arrivalStatus).toBeInViewport({ ratio: 1 });
      await expect(item.getByRole("heading", { name: "Noc Muzeów" })).toBeFocused();
      await expect(form).toHaveCount(0);
      await page.unroute("**/*_rsc=*");

      await expect(item.getByText("Szkic", { exact: true })).toBeVisible();
      await expect(item.getByText("Wybrane miejsca: 0.")).toBeVisible();

      // The bulk choice of places.
      await item.getByRole("button", { name: "Miejsca" }).click();

      const counter = item.getByTestId("picker-counter");
      const list = item.getByRole("list", { name: "Miejsca kolekcji" });

      await expect(counter).toHaveText(`Zaznaczono 0 z ${PLACES} miejsc`);
      await item.getByLabel("Szukaj w nazwie i adresie").fill("muzeum");
      await expect(list.getByRole("listitem")).toHaveCount(MUSEUMS);

      const marked = list.getByRole("checkbox", { name: new RegExp(`^${MARKED}\\b`) });

      await expect(marked).toBeDisabled();
      await expect(
        item.getByText("Miejsce kultu, pamięci lub teren wojskowy — bez kart"),
      ).toBeVisible();

      await item.getByRole("button", { name: "Zaznacz wszystkie widoczne" }).click();
      await expect(counter).toHaveText(
        `Zaznaczono ${MUSEUMS - 1} z ${PLACES} miejsc. Pominięto 1 miejsce bez kart`,
      );
      await expect(marked).not.toBeChecked();

      await item.getByRole("button", { name: "Odznacz wszystkie" }).click();
      await expect(counter).toHaveText(`Zaznaczono 0 z ${PLACES} miejsc`);

      // From the keyboard: a box is ticked with the space bar.
      await list.getByRole("checkbox", { name: /^Muzeum 1\b/ }).focus();
      await page.keyboard.press("Space");
      await expect(counter).toHaveText(`Zaznaczono 1 z ${PLACES} miejsc`);

      await item.getByRole("button", { name: "Zaznacz wszystkie widoczne" }).click();
      await expect(counter).toContainText(`Zaznaczono ${MUSEUMS - 1} z ${PLACES} miejsc`);
      await expectNoAccessibilityViolations(page);

      // K5-03: while the card waits for the new version it is locked and the button says
      // "Zapisuję…" (the refresh is held); then the picker folds and the result stands in the card.
      let releasePlaces: () => void = () => undefined;
      const placesGate = new Promise<void>((resolve) => {
        releasePlaces = resolve;
      });

      await page.route("**/*_rsc=*", async (route) => {
        await placesGate;
        await route.continue();
      });
      await item.getByRole("button", { name: "Zapisz miejsca" }).click();
      await expect(item.getByRole("button", { name: "Zapisuję…" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await expect(item.getByRole("button", { name: "Edytuj" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      releasePlaces();

      const placesStatus = status(item, `Zapisano miejsca wydarzenia: ${MUSEUMS - 1}.`);

      await expect(placesStatus).toBeVisible();
      await expect(placesStatus).toBeInViewport({ ratio: 1 });
      await expect(item.getByRole("heading", { name: "Noc Muzeów" })).toBeFocused();
      await expect(item.getByRole("checkbox")).toHaveCount(0);
      await expect(item.getByText(`Wybrane miejsca: ${MUSEUMS - 1}.`)).toBeVisible();
      await page.unroute("**/*_rsc=*");

      // The filter of the state shows what was saved (the picker is opened again).
      await item.getByRole("button", { name: "Miejsca", exact: true }).click();
      await item.getByLabel("Pokaż").selectOption("selected");
      await expect(list.getByRole("listitem")).toHaveCount(MUSEUMS - 1);

      // The announcement: not offered while the switch is off, done while it is on.
      if (enabled) {
        // The picker stays open here on purpose: it must be gone after the cancellation.
        await expect(item.getByRole("checkbox").first()).toBeVisible();

        // The question before the announcement: "Wróć" sends nothing.
        const announceQuestion = item.getByRole("dialog", { name: "Ogłosić wydarzenie?" });
        const announcements: string[] = [];

        page.on("request", (request) => {
          if (request.method() === "POST" && request.url().endsWith("/announce")) {
            announcements.push(request.url());
          }
        });

        await item.getByRole("button", { name: "Ogłoś", exact: true }).click();
        await expect(announceQuestion).toBeVisible();
        // The title recorded at the moment of `showModal` is the one of this question: the locator
        // above retries, so only the record proves the window did not open with the previous one.
        expect(await openedWithTitles(page)).toEqual(["Ogłosić wydarzenie?"]);
        await expect(
          announceQuestion.getByText(
            "Odkrywcy zobaczą je na stronie kolekcji. Ogłoszonego wydarzenia nie usuniesz, możesz je tylko odwołać.",
          ),
        ).toBeVisible();
        await announceQuestion.getByRole("button", { name: "Wróć" }).click();
        await expect(announceQuestion).toBeHidden();
        expect(announcements).toHaveLength(0);
        await expect(item.getByText("Szkic", { exact: true })).toBeVisible();

        // After the confirmation the whole card is locked until the answer arrives (the answer
        // is held here, so the state is checked, not the time), and a second click sends nothing.
        let release: () => void = () => undefined;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });

        await page.route("**/events/*/announce", async (route) => {
          await gate;
          await route.continue();
        });
        await item.getByRole("button", { name: "Ogłoś", exact: true }).click();
        await announceQuestion.getByRole("button", { name: "Ogłoś wydarzenie" }).click();

        const announcing = item.getByRole("button", { name: "Ogłaszam…" });

        await expect(announcing).toHaveAttribute("aria-disabled", "true");
        await expect(item.getByRole("button", { name: "Edytuj" })).toHaveAttribute(
          "aria-disabled",
          "true",
        );
        // Playwright treats `aria-disabled` as not enabled, so the click is forced: it sends nothing.
        await announcing.click({ force: true });
        release();

        // The result stays in the card.
        await expect(status(item, "Wydarzenie ogłoszone.")).toBeVisible();
        await page.unroute("**/events/*/announce");
        await expect(item.getByText("Ogłoszone", { exact: true })).toBeVisible();
        // The result is in and the card shows the new state: the focus is on the heading of the card.
        await expect(item.getByRole("heading", { name: "Noc Muzeów" })).toBeFocused();
        expect(announcements).toHaveLength(1);

        // An announced event cannot be deleted, only cancelled.
        await expect(item.getByRole("button", { name: "Usuń" })).toHaveCount(0);

        await item.getByRole("button", { name: "Odwołaj", exact: true }).click();

        const dialog = item.getByRole("dialog", { name: "Odwołać wydarzenie?" });

        await expect(dialog).toBeVisible();
        // Opened for "Ogłoś", "Ogłoś" (confirmed), and now "Odwołaj": each with its own title.
        expect(await openedWithTitles(page)).toEqual([
          "Ogłosić wydarzenie?",
          "Ogłosić wydarzenie?",
          "Odwołać wydarzenie?",
        ]);
        // A destructive question starts on "Wróć".
        await expect(dialog.getByRole("button", { name: "Wróć" })).toBeFocused();
        await expect(dialog.getByText("Odwołania nie cofniesz.")).toBeVisible();
        await dialog.getByRole("button", { name: "Odwołaj wydarzenie" }).click();
        await expect(status(item, "Wydarzenie odwołane.")).toBeVisible();
        await expect(item.getByText("Odwołane", { exact: true })).toBeVisible();
        await expect(item.getByRole("heading", { name: "Noc Muzeów" })).toBeFocused();
        // The picker of places is gone with the cancellation, the button too.
        await expect(item.getByRole("checkbox")).toHaveCount(0);
        await expect(item.getByRole("button", { name: "Zapisz miejsca" })).toHaveCount(0);
        await expect(item.getByRole("button", { name: "Miejsca", exact: true })).toHaveCount(0);
        await expect(item.getByRole("button", { name: "Edytuj" })).toHaveCount(0);
        await expect(item.getByRole("button", { name: "Usuń" })).toHaveCount(0);

        // The scope no longer changes: the places are listed read-only.
        await item.getByRole("button", { name: `Pokaż miejsca (${MUSEUMS - 1})` }).click();
        await expect(item.getByRole("checkbox")).toHaveCount(0);
        await expect(
          item.getByRole("list").getByRole("listitem").filter({ hasText: "Muzeum 1" }).first(),
        ).toBeVisible();
        await item.getByRole("button", { name: "Ukryj miejsca" }).click();
        await expect(
          item.getByRole("button", { name: `Pokaż miejsca (${MUSEUMS - 1})` }),
        ).toBeVisible();
      } else {
        await expect(item.getByRole("button", { name: "Ogłoś" })).toHaveCount(0);
        await expect(events.getByText("Ogłaszanie wydarzeń jest wyłączone.")).toBeVisible();
        await expect(events.getByRole("alert")).toHaveCount(0);
        await expect(item.getByText("Szkic", { exact: true })).toBeVisible();

        // A draft is deleted after a question; the result and the focus are in the section.
        await item.getByRole("button", { name: "Usuń" }).click();
        const deleteQuestion = item.getByRole("dialog", { name: "Usunąć szkic?" });

        await expect(deleteQuestion.getByRole("button", { name: "Wróć" })).toBeFocused();
        await deleteQuestion.getByRole("button", { name: "Usuń szkic" }).click();
        await expect(status(events, "Szkic usunięty.")).toBeVisible();
        await expect(events.getByTestId("event-item")).toHaveCount(0);
        await expect(
          events.getByRole("heading", { name: "Wydarzenia z kartą specjalną" }),
        ).toBeFocused();
      }
    });

    test("announcing a draft without the number of participants opens the form at that field", async ({
      page,
    }) => {
      test.skip(!enabled, "needs announcing switched on");
      await signInAsCurator(page);
      await page.goto(`/curator/collections/${collectionId}`);
      await waitForHydration(page);

      const events = section(page);
      const draft = await fillNewEvent(page, "Noc bez liczby", 50);

      await draft.getByRole("radio", { name: "Wszystkie miejsca kolekcji" }).check();
      await draft.getByRole("button", { name: "Zapisz szkic" }).click();

      const item = events.getByTestId("event-item").filter({ hasText: "Noc bez liczby" });
      const announce = async () => {
        await item.getByRole("button", { name: "Ogłoś", exact: true }).click();
        await item
          .getByRole("dialog", { name: "Ogłosić wydarzenie?" })
          .getByRole("button", { name: "Ogłoś wydarzenie" })
          .click();
      };

      await expect(status(item, "Zapisano szkic wydarzenia")).toBeVisible();
      await announce();

      const attendance = item.getByLabel("Spodziewana liczba uczestników");

      await expect(item.getByRole("alert")).toContainText(
        "Zapisz liczbę uczestników, zanim ogłosisz wydarzenie.",
      );
      await expect(attendance).toBeFocused();
      await expect(attendance).toHaveAttribute("aria-invalid", "true");

      // The summary may be out of the window, so the field says what to do as well.
      const atField = item.locator("[id$='-event-attendance-error']");

      await expect(atField).toContainText("Wybierz przedział i zapisz zmiany.");
      await expect(attendance).toBeInViewport();
      await expect(atField).toBeInViewport();
      await expectNoAccessibilityViolations(page);

      // Chosen but not saved: the same refusal, and the choice stays.
      await attendance.selectOption({ index: 1 });
      const chosen = await attendance.inputValue();

      await announce();
      await expect(attendance).toBeFocused();
      await expect(attendance).toHaveValue(chosen);
      await expect(atField).toContainText("Wybierz przedział i zapisz zmiany.");

      // Another refusal takes the place of this one: one message, not two.
      await page.route("**/events/*/announce", (route) =>
        route.fulfill({ status: 429, json: { error: "rate_limited" } }),
      );
      await announce();
      await expect(item.getByRole("alert")).toHaveCount(1);
      await expect(item.getByRole("alert")).toContainText("Za dużo zapisów.");
      await expect(attendance).toHaveValue(chosen);
      await page.unroute("**/events/*/announce");

      await item.getByRole("button", { name: "Zapisz zmiany" }).click();
      await expect(status(item, "Zapisano zmiany wydarzenia")).toBeVisible();
      await expect(item.getByRole("alert")).toHaveCount(0);

      // Opened again, the form has forgotten the refusal.
      await item.getByRole("button", { name: "Edytuj" }).click();
      await expect(attendance).toBeVisible();
      await expect(item.getByRole("alert")).toHaveCount(0);
      await item.getByRole("button", { name: "Anuluj" }).click();

      await announce();
      await expect(status(item, "Wydarzenie ogłoszone.")).toBeVisible();
    });

    test("the lock of the card goes off after 10 s without the refreshed data, the focus stays", async ({
      page,
    }) => {
      test.skip(!enabled, "needs announcing switched on");
      test.setTimeout(120_000);
      // The clock is installed before the page loads, so the timer of the lock is a fake one.
      await page.clock.install();
      await signInAsCurator(page);
      await page.goto(`/curator/collections/${collectionId}`);
      await waitForHydration(page);

      const events = section(page);
      const form = await fillNewEvent(page, "Noc Zegara", 45);

      await form.getByRole("button", { name: "Zapisz szkic" }).click();

      const item = events.getByTestId("event-item").filter({ hasText: "Noc Zegara" });

      await expect(status(item, "Zapisano szkic wydarzenia")).toBeVisible();
      await item.getByRole("button", { name: "Miejsca" }).click();
      await item.getByRole("checkbox", { name: /^Muzeum 1\b/ }).check();
      await item.getByRole("button", { name: "Zapisz miejsca" }).click();
      await expect(item.getByText("Wybrane miejsca: 1.")).toBeVisible();

      // The answer of the server is faked (204), so the event keeps its version: the refreshed data
      // never shows a new state, and only the 10 s limit can take the lock off.
      await page.route("**/events/*/announce", (route) => route.fulfill({ status: 204 }));
      await item.getByRole("button", { name: "Ogłoś", exact: true }).click();
      await item
        .getByRole("dialog", { name: "Ogłosić wydarzenie?" })
        .getByRole("button", { name: "Ogłoś wydarzenie" })
        .click();

      // The answer of the server is in, the new data is not: the card stays locked.
      await expect(status(item, "Wydarzenie ogłoszone.")).toBeVisible();
      await expect(item.getByRole("button", { name: "Edytuj" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );

      await page.clock.fastForward(10_000);

      // After the limit the lock only goes off; the focus is not moved to the heading.
      await expect(item.getByRole("button", { name: "Edytuj" })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
      await expect(item.getByRole("heading", { name: "Noc Zegara" })).not.toBeFocused();

      await page.unrouteAll({ behavior: "ignoreErrors" });
    });

    test("accessibility of the panel with the form and the choice of places, in both themes", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await signInAsCurator(page);

      const editor = `/curator/collections/${collectionId}`;

      await page.goto(editor);
      await waitForHydration(page);

      await inBothThemes(page, editor, async () => {
        const events = section(page);
        const form = await fillNewEvent(page, "Dostępność", 40);

        await expect(form).toBeVisible();
        await expect(events.getByRole("heading", { name: "Nowe wydarzenie" })).toBeVisible();
        await expect(
          form.getByText("Nie uzależniaj nagrody od karty i nie pisz w opisie o nagrodach."),
        ).toBeVisible();
        await expect(
          form.getByText(
            "Miejsca kultu, pamięci i tereny wojskowe oznacz w ich ustawieniach, inaczej dadzą kartę.",
          ),
        ).toBeVisible();
        await expect(form.getByRole("link", { name: "Przejdź do miejsc kolekcji" })).toBeVisible();
      });
    });
  });
}

test.describe("the mark of a place for events in the form of a place", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeAll(seedCollection);
  test.afterAll(removeCollection);

  test("a curator sets the mark and sees it again", async ({ page }) => {
    await signInAsCurator(page);
    await page.goto(`/curator/collections/${collectionId}/places/${placeIds[MUSEUMS + 1]}`);
    await waitForHydration(page);

    const field = page.getByLabel("Udział w wydarzeniach z kartą specjalną");

    await expect(field).toHaveValue("none");
    await field.selectOption("worship");
    await page.getByRole("button", { name: "Zapisz zmiany" }).click();
    // Back on the collection (the address of the place also starts with this path).
    await expect(page).toHaveURL(new RegExp(`/curator/collections/${collectionId}(\\?.*)?$`));

    const client = admin();

    await client.connect();
    try {
      const { rows } = await client.query<{ event_exclusion: string }>(
        "select event_exclusion from public.places where id = $1",
        [placeIds[MUSEUMS + 1]],
      );

      expect(rows[0].event_exclusion).toBe("worship");
    } finally {
      await client.end();
    }

    await page.goto(`/curator/collections/${collectionId}/places/${placeIds[MUSEUMS + 1]}`);
    await waitForHydration(page);
    await expect(page.getByLabel("Udział w wydarzeniach z kartą specjalną")).toHaveValue("worship");
  });
});
