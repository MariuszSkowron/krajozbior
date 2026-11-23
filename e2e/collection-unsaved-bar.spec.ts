import { randomUUID } from "node:crypto";

import { expect, test, type Browser, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { waitForHydration } from "../tests/support/e2e-hydration";
import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";

// E1-S8, faza 1: pasek niezapisanych zmian w edytorze kolekcji kuratora, ostrzeżenie przy
// wyjściu, blokada publikacji przy niezapisanych zmianach i konflikt wersji bez utraty tekstu.
// Każdy test zakłada własną kolekcję (szkic z dwoma miejscami) w organizacji demo i sprząta po sobie.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const emailOf = (name: string) => `${name}@demo.krajozbior.local`;

const adminClient = () =>
  new Client({ connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL) });

type Seeded = { id: string; title: string; places: [string, string] };

const createdCollectionIds: string[] = [];
const createdPlaceIds: string[] = [];

async function seed(options: { published?: boolean } = {}): Promise<Seeded> {
  const client = adminClient();
  const suffix = randomUUID().slice(0, 8);
  const title = `Pasek testowy ${suffix}`;

  await client.connect();
  try {
    const org = await client.query<{ id: string }>(
      `select id from public.organizations where name = 'Gmina A (demo)'`,
    );
    const organizationId = org.rows[0]!.id;
    const collection = await client.query<{ id: string }>(
      `insert into public.collections (slug, organization_id, title, summary, region, status)
       values ($1, $2, $3, 'Zapisany opis', 'pomorskie', 'draft') returning id`,
      [`pasek-e2e-${suffix}`, organizationId, title],
    );
    const id = collection.rows[0]!.id;
    const names: string[] = [];

    for (const [index, label] of ["Pierwsze", "Drugie"].entries()) {
      const name = `${label} miejsce paska ${suffix}`;
      const place = await client.query<{ id: string }>(
        `insert into public.places (organization_id, name, description, latitude, longitude)
         values ($1, $2, 'Opis miejsca testowego', 54.1, 18.7) returning id`,
        [organizationId, name],
      );

      await client.query(
        `insert into public.collection_places (collection_id, place_id, organization_id, position)
         values ($1, $2, $3, $4)`,
        [id, place.rows[0]!.id, organizationId, index + 1],
      );
      createdPlaceIds.push(place.rows[0]!.id);
      names.push(name);
    }

    if (options.published) {
      await client.query(`update public.collections set status = 'published' where id = $1`, [id]);
    }

    createdCollectionIds.push(id);

    return { id, title, places: [names[0]!, names[1]!] };
  } finally {
    await client.end();
  }
}

async function titleOf(id: string): Promise<string> {
  const client = adminClient();

  await client.connect();
  try {
    const result = await client.query<{ title: string }>(
      `select title from public.collections where id = $1`,
      [id],
    );

    return result.rows[0]!.title;
  } finally {
    await client.end();
  }
}

async function removeSeeded() {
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

async function signedInCurator(
  browser: Browser,
  theme: "light" | "dark" = "light",
  reducedMotion: "reduce" | "no-preference" = "no-preference",
): Promise<Page> {
  const context = await browser.newContext({ reducedMotion });

  await context.addCookies([{ name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" }]);

  const page = await context.newPage();

  await page.goto("/login");
  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(emailOf("curator-a"));
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/\/my$/);

  return page;
}

async function openEditor(page: Page, id: string) {
  await page.goto(`/curator/collections/${id}`);
  await waitForHydration(page);
}

// A real click first: a page without a user gesture gets no `beforeunload` window.
async function type(page: Page, label: string, text: string) {
  const field = page.getByLabel(label);

  await field.click();
  await field.fill(text);
}

const bar = (page: Page) => page.locator("main").getByRole("button", { name: "Odrzuć zmiany" });
const barSave = (page: Page) => page.locator("#collection-bar-save");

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

test.describe("pasek niezapisanych zmian w edytorze kolekcji", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.afterAll(async () => {
    await removeSeeded();
  });

  test("the bar appears with a change and goes away when the saved text is back; the status says it once", async ({
    browser,
  }) => {
    const { id, title } = await seed();
    const curator = await signedInCurator(browser);

    await openEditor(curator, id);
    await expect(bar(curator)).toHaveCount(0);

    // The status region is in the page from the start; count its changes while typing.
    await curator.evaluate(() => {
      const counter = { changes: 0 };
      const said = () =>
        [...document.querySelectorAll("[role=status]")].filter(
          (region) => region.textContent === "Masz niezapisane zmiany",
        ).length;
      let before = said();

      (window as unknown as { __statusChanges: typeof counter }).__statusChanges = counter;
      new MutationObserver(() => {
        const now = said();

        if (now > before) {
          counter.changes += now - before;
        }

        before = now;
      }).observe(document.body, { childList: true, characterData: true, subtree: true });
    });

    await curator.getByLabel("Nazwa").click();
    await curator.keyboard.type("abc");
    await expect(bar(curator)).toBeVisible();
    await expect(
      curator.getByRole("status").filter({ hasText: /^Masz niezapisane zmiany$/ }),
    ).toHaveCount(1);
    expect(
      await curator.evaluate(
        () =>
          (window as unknown as { __statusChanges: { changes: number } }).__statusChanges.changes,
      ),
    ).toBe(1);

    await curator.getByLabel("Nazwa").fill(title);
    await expect(bar(curator)).toHaveCount(0);

    await curator.context().close();
  });

  test("saving from the bar sends a PATCH, hides the bar, says it and moves the focus to the heading", async ({
    browser,
  }) => {
    const { id } = await seed();
    const curator = await signedInCurator(browser);

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Nowa nazwa z paska");

    const request = curator.waitForRequest(
      (r) => r.method() === "PATCH" && r.url().includes(`/api/curator/collections/${id}`),
    );

    await barSave(curator).click();
    expect((await request).postDataJSON()).toMatchObject({ title: "Nowa nazwa z paska" });

    await expect(bar(curator)).toHaveCount(0);
    await expect(
      curator.getByRole("status").filter({
        hasText: "Zapisano. To szkic, odkrywcy go jeszcze nie widzą.",
      }),
    ).toBeVisible();
    await expect(curator.getByRole("heading", { name: "Dane kolekcji" })).toBeFocused();
    expect(await titleOf(id)).toBe("Nowa nazwa z paska");

    await curator.context().close();
  });

  test("a published collection says the readers already see the change", async ({ browser }) => {
    const { id } = await seed({ published: true });
    const curator = await signedInCurator(browser);

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Zmieniona opublikowana");
    await barSave(curator).click();

    await expect(
      curator.getByRole("status").filter({ hasText: "Zapisano. Zmiany już widzą odkrywcy." }),
    ).toBeVisible();

    await curator.context().close();
  });

  test("discarding asks first, restores the saved text without a request and focuses the first field", async ({
    browser,
  }) => {
    const { id, title } = await seed();
    const curator = await signedInCurator(browser);
    const writes: string[] = [];

    curator.on("request", (r) => {
      if (r.method() !== "GET" && r.url().includes("/api/")) {
        writes.push(`${r.method()} ${r.url()}`);
      }
    });

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Do odrzucenia");
    await bar(curator).click();

    const dialog = curator.getByRole("dialog", { name: "Odrzucić niezapisane zmiany?" });

    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Wróć do edycji" })).toBeFocused();
    await dialog.getByRole("button", { name: "Odrzuć zmiany" }).click();

    await expect(curator.getByLabel("Nazwa")).toHaveValue(title);
    await expect(curator.getByLabel("Nazwa")).toBeFocused();
    await expect(bar(curator)).toHaveCount(0);
    await expect(
      curator.getByRole("status").filter({ hasText: "Przywrócono ostatnio zapisaną treść." }),
    ).toHaveCount(1);
    expect(writes).toEqual([]);

    await curator.context().close();
  });

  test("a refresh asks in the browser only when something is unsaved", async ({ browser }) => {
    const { id } = await seed();
    const curator = await signedInCurator(browser);
    const kinds: string[] = [];

    curator.on("dialog", (dialog) => {
      kinds.push(dialog.type());
      void dialog.accept();
    });

    await openEditor(curator, id);
    await curator.reload();
    expect(kinds).toEqual([]);

    await waitForHydration(curator);
    await type(curator, "Nazwa", "Niezapisana");
    await curator.reload();
    expect(kinds).toEqual(["beforeunload"]);

    await curator.context().close();
  });

  test("signing out from the menu asks only once", async ({ browser }) => {
    const { id } = await seed();
    const curator = await signedInCurator(browser);
    const kinds: string[] = [];

    curator.on("dialog", (dialog) => {
      kinds.push(dialog.type());
      void dialog.accept();
    });

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Niezapisana");
    await curator.getByRole("button", { name: "Wyloguj" }).click();
    await curator.waitForURL((url) => !url.pathname.startsWith("/curator"));

    expect(kinds).toEqual(["beforeunload"]);

    await curator.context().close();
  });

  test("a click on a link asks; going back keeps the text and gives the focus back to the link", async ({
    browser,
  }) => {
    const { id } = await seed();
    const curator = await signedInCurator(browser);
    const crumb = curator.getByRole("navigation", { name: "Ścieżka" }).getByRole("link", {
      name: "Kolekcje",
    });

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Zostaje");
    await crumb.click();

    const dialog = curator.getByRole("dialog", { name: "Masz niezapisane zmiany" });

    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByText("Jeśli wyjdziesz teraz, zmiany w danych kolekcji przepadną."),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Wróć do edycji" })).toBeFocused();
    await dialog.getByRole("button", { name: "Wróć do edycji" }).click();
    await expect(dialog).toBeHidden();
    await expect(curator).toHaveURL(new RegExp(`/curator/collections/${id}$`));
    await expect(curator.getByLabel("Nazwa")).toHaveValue("Zostaje");
    await expect(crumb).toBeFocused();

    // Esc works the same.
    await crumb.click();
    await expect(dialog).toBeVisible();
    await curator.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(curator).toHaveURL(new RegExp(`/curator/collections/${id}$`));
    await expect(curator.getByLabel("Nazwa")).toHaveValue("Zostaje");
    await expect(crumb).toBeFocused();

    await curator.context().close();
  });

  test("leaving without saving goes to the address and does not ask a second time", async ({
    browser,
  }) => {
    const { id, title } = await seed();
    const curator = await signedInCurator(browser);
    const kinds: string[] = [];

    curator.on("dialog", (dialog) => {
      kinds.push(dialog.type());
      void dialog.accept();
    });

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Przepadnie");
    await curator
      .getByRole("navigation", { name: "Ścieżka" })
      .getByRole("link", { name: "Kolekcje" })
      .click();
    await curator
      .getByRole("dialog", { name: "Masz niezapisane zmiany" })
      .getByRole("button", { name: "Wyjdź bez zapisywania" })
      .click();

    await expect(curator).toHaveURL(/\/curator$/);
    expect(kinds).toEqual([]);
    expect(await titleOf(id)).toBe(title);

    await curator.context().close();
  });

  test("save and leave saves and goes to the address", async ({ browser }) => {
    const { id } = await seed();
    const curator = await signedInCurator(browser);

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Zapisane przy wyjściu");
    await curator
      .getByRole("navigation", { name: "Ścieżka" })
      .getByRole("link", { name: "Kolekcje" })
      .click();
    await curator
      .getByRole("dialog", { name: "Masz niezapisane zmiany" })
      .getByRole("button", { name: "Zapisz i wyjdź" })
      .click();

    await expect(curator).toHaveURL(/\/curator$/);
    expect(await titleOf(id)).toBe("Zapisane przy wyjściu");

    await curator.context().close();
  });

  test("Ctrl+click and the skip link are not stopped", async ({ browser }) => {
    const { id } = await seed();
    const curator = await signedInCurator(browser);
    const dialog = curator.getByRole("dialog", { name: "Masz niezapisane zmiany" });

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Niezapisana");

    const popup = curator.context().waitForEvent("page");

    await curator
      .getByRole("navigation", { name: "Ścieżka" })
      .getByRole("link", { name: "Kolekcje" })
      .click({ modifiers: ["Control"] });
    await (await popup).close();
    await expect(dialog).toBeHidden();

    await curator.getByRole("link", { name: "Przejdź do treści" }).focus();
    await curator.keyboard.press("Enter");
    await expect(curator).toHaveURL(/#tresc$/);
    await expect(dialog).toBeHidden();
    await expect(curator.getByLabel("Nazwa")).toHaveValue("Niezapisana");

    await curator.context().close();
  });

  test("publishing, withdrawing and deleting with unsaved text send nothing and keep the text", async ({
    browser,
  }) => {
    const { id } = await seed();
    const curator = await signedInCurator(browser);
    const writes: string[] = [];

    curator.on("request", (r) => {
      if (r.method() !== "GET" && r.url().includes("/api/")) {
        writes.push(`${r.method()} ${r.url()}`);
      }
    });

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Nie opublikuje");
    await curator.getByRole("button", { name: "Publikuj" }).click();

    await expect(
      curator.getByText("Najpierw zapisz albo odrzuć zmiany w danych kolekcji."),
    ).toBeVisible();
    await expect(barSave(curator)).toBeFocused();
    await expect(curator.getByLabel("Nazwa")).toHaveValue("Nie opublikuje");

    await curator.getByRole("button", { name: "Usuń szkic" }).first().click();
    await expect(curator.getByRole("dialog", { name: "Usunąć ten szkic?" })).toBeHidden();
    expect(writes).toEqual([]);
    await expect(curator.getByRole("button", { name: "Publikuj" })).toBeVisible();

    await curator.context().close();
  });

  // The refresh of the page after a save is held back, so the publication controls still hold
  // the version from before the save when the click comes: they must send the saved one.
  for (const action of ["publish", "unpublish"] as const) {
    test(`${action === "publish" ? "publishing" : "withdrawing"} right after a save does not end in a false conflict (saveact)`, async ({
      browser,
    }) => {
      const { id } = await seed({ published: action === "unpublish" });
      const curator = await signedInCurator(browser);

      await openEditor(curator, id);
      await curator.route(`**/curator/collections/${id}*`, async (route) => {
        if (route.request().headers()["rsc"] === "1") {
          await new Promise((resolve) => setTimeout(resolve, 4000));
        }

        await route.continue();
      });
      await type(curator, "Nazwa", `Zapisana tuż przed: ${action}`);
      await barSave(curator).click();
      await expect(curator.getByRole("status").filter({ hasText: "Zapisano." })).toBeVisible();

      await curator
        .getByRole("button", { name: action === "publish" ? "Publikuj" : "Wycofaj publikację" })
        .click();
      await expect(
        curator.getByRole("status").filter({
          hasText:
            action === "publish"
              ? "Kolekcja jest opublikowana."
              : "Publikacja wycofana. Kolekcja wróciła do szkiców.",
        }),
      ).toBeVisible();
      await expect(curator.locator("main [role=alert]")).toHaveCount(0);

      await curator.context().close();
    });
  }

  test("changing the order of places keeps the typed text", async ({ browser }) => {
    const { id, places } = await seed();
    const curator = await signedInCurator(browser);

    await openEditor(curator, id);
    await type(curator, "Nazwa", "Tekst przy zmianie kolejności");

    const items = curator.getByRole("list", { name: "Miejsca w kolejności" }).getByRole("listitem");

    await curator.getByRole("button", { name: `Przesuń niżej: ${places[0]}` }).click();
    await expect(items.nth(0)).toContainText(places[1]);
    await expect(curator.getByLabel("Nazwa")).toHaveValue("Tekst przy zmianie kolejności");
    await expect(bar(curator)).toBeVisible();

    await curator.context().close();
  });

  test("a conflict keeps the text; staying shows the saved text and the next save goes through", async ({
    browser,
  }) => {
    const { id } = await seed();
    const mine = await signedInCurator(browser);
    const theirs = await signedInCurator(browser);

    await openEditor(mine, id);
    await openEditor(theirs, id);

    await type(mine, "Nazwa", "Nazwa Ani");
    await type(theirs, "Nazwa", "Nazwa Bartka");
    await barSave(theirs).click();
    await expect(theirs.getByRole("status").filter({ hasText: "Zapisano." })).toBeVisible();

    await barSave(mine).click();

    const alert = mine.locator("main [role=alert]");

    await expect(alert).toContainText("Ktoś zmienił tę kolekcję w międzyczasie.");
    await expect(alert).toContainText("Twoje zmiany są nadal w formularzu.");
    await expect(mine.getByLabel("Nazwa")).toHaveValue("Nazwa Ani");
    await expect(bar(mine)).toBeVisible();

    await alert.getByRole("button", { name: "Zostań przy moich zmianach" }).click();
    await expect(mine.getByText("Zapisana wersja: Nazwa Bartka")).toBeVisible();
    await expect(mine.getByLabel("Nazwa")).toHaveValue("Nazwa Ani");

    await barSave(mine).click();
    await expect(mine.getByRole("status").filter({ hasText: "Zapisano." })).toBeVisible();
    await expect(bar(mine)).toHaveCount(0);
    expect(await titleOf(id)).toBe("Nazwa Ani");

    await mine.context().close();
    await theirs.context().close();
  });

  test("after a conflict, typing the saved text makes the bar go away", async ({ browser }) => {
    const { id } = await seed();
    const mine = await signedInCurator(browser);
    const theirs = await signedInCurator(browser);

    await openEditor(mine, id);
    await openEditor(theirs, id);
    await type(mine, "Nazwa", "Nazwa Ani");
    await type(theirs, "Nazwa", "Nazwa Bartka");
    await barSave(theirs).click();
    await expect(theirs.getByRole("status").filter({ hasText: "Zapisano." })).toBeVisible();

    await barSave(mine).click();
    await mine
      .locator("main [role=alert]")
      .getByRole("button", { name: "Zostań przy moich zmianach" })
      .click();
    await expect(mine.getByText("Zapisana wersja: Nazwa Bartka")).toBeVisible();

    await mine.getByLabel("Nazwa").fill("Nazwa Bartka");
    await expect(bar(mine)).toHaveCount(0);

    await mine.context().close();
    await theirs.context().close();
  });

  test("loading the saved version asks and replaces the typed text", async ({ browser }) => {
    const { id } = await seed();
    const mine = await signedInCurator(browser);
    const theirs = await signedInCurator(browser);

    await openEditor(mine, id);
    await openEditor(theirs, id);
    await type(mine, "Nazwa", "Nazwa Ani");
    await type(theirs, "Nazwa", "Nazwa Bartka");
    await barSave(theirs).click();
    await expect(theirs.getByRole("status").filter({ hasText: "Zapisano." })).toBeVisible();

    await barSave(mine).click();

    const browserDialogs: string[] = [];

    mine.on("dialog", (dialog) => {
      browserDialogs.push(dialog.type());
      void dialog.dismiss();
    });
    await mine
      .locator("main [role=alert]")
      .getByRole("button", { name: "Wczytaj zapisaną wersję" })
      .click();

    const question = mine.getByRole("dialog", { name: "Wczytać zapisaną wersję?" });

    await expect(question).toBeVisible();
    await expect(question).toContainText("Wpisane zmiany przepadną.");
    await expect(question.getByRole("button", { name: "Wróć do edycji" })).toBeFocused();

    // "Wróć do edycji" keeps the typed text.
    await question.getByRole("button", { name: "Wróć do edycji" }).click();
    await expect(question).toBeHidden();
    await expect(mine.getByLabel("Nazwa")).toHaveValue("Nazwa Ani");

    await mine
      .locator("main [role=alert]")
      .getByRole("button", { name: "Wczytaj zapisaną wersję" })
      .click();
    await question.getByRole("button", { name: "Wczytaj zapisaną wersję" }).click();

    await expect(mine.getByLabel("Nazwa")).toHaveValue("Nazwa Bartka");
    await expect(bar(mine)).toHaveCount(0);
    expect(browserDialogs).toEqual([]);

    await mine.context().close();
    await theirs.context().close();
  });

  test("a conflict after a refresh: a save still goes with the version the editing started from", async ({
    browser,
  }) => {
    const { id, places } = await seed();
    const mine = await signedInCurator(browser);
    const theirs = await signedInCurator(browser);

    await openEditor(mine, id);
    await openEditor(theirs, id);
    await type(mine, "Nazwa", "Nazwa Ani");
    await type(theirs, "Nazwa", "Nazwa Bartka");
    await barSave(theirs).click();
    await expect(theirs.getByRole("status").filter({ hasText: "Zapisano." })).toBeVisible();

    // A refresh of the page (the order of places) brings the new version to the first editor.
    const items = mine.getByRole("list", { name: "Miejsca w kolejności" }).getByRole("listitem");

    await mine.getByRole("button", { name: `Przesuń niżej: ${places[0]}` }).click();
    await expect(items.nth(0)).toContainText(places[1]);
    await expect(mine.getByLabel("Nazwa")).toHaveValue("Nazwa Ani");

    await barSave(mine).click();
    await expect(mine.locator("main [role=alert]")).toContainText(
      "Ktoś zmienił tę kolekcję w międzyczasie.",
    );
    expect(await titleOf(id)).toBe("Nazwa Bartka");

    await mine.context().close();
    await theirs.context().close();
  });

  for (const theme of ["light", "dark"] as const) {
    test(`the focus is not hidden under the bar when tabbing through the screen (theme ${theme})`, async ({
      browser,
    }) => {
      const { id } = await seed();
      const curator = await signedInCurator(browser, theme);

      await curator.setViewportSize({ width: 1280, height: 520 });
      await openEditor(curator, id);
      await type(curator, "Nazwa", "Niezapisana");
      await curator.getByLabel("Nazwa").focus();

      let checked = 0;

      for (let i = 0; i < 70; i += 1) {
        await curator.keyboard.press("Tab");

        const state = await curator.evaluate(() => {
          const element = document.activeElement as HTMLElement;
          const box = element.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);

          return {
            inMain: element.closest("main") !== null,
            covered: !(hit === element || element.contains(hit)),
          };
        });

        if (state.inMain) {
          checked += 1;
          expect(state.covered, `Tab ${i + 1}: element zasłonięty`).toBe(false);
        }
      }

      expect(checked).toBeGreaterThan(10);

      await curator.context().close();
    });

    test(`the screen with the bar and with the dialogs has no accessibility violations (theme ${theme})`, async ({
      browser,
    }) => {
      const { id } = await seed();
      const curator = await signedInCurator(browser, theme, "reduce");

      await openEditor(curator, id);
      await type(curator, "Nazwa", "Niezapisana");
      await expect(bar(curator)).toBeVisible();
      await expectNoAccessibilityViolations(curator);

      await bar(curator).click();
      await expect(
        curator.getByRole("dialog", { name: "Odrzucić niezapisane zmiany?" }),
      ).toBeVisible();
      await expectNoAccessibilityViolations(curator);
      await curator.keyboard.press("Escape");

      await curator
        .getByRole("navigation", { name: "Ścieżka" })
        .getByRole("link", { name: "Kolekcje" })
        .click();
      await expect(curator.getByRole("dialog", { name: "Masz niezapisane zmiany" })).toBeVisible();
      await expectNoAccessibilityViolations(curator);

      await curator.context().close();
    });
  }
});
