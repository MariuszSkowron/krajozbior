import { expect, test, type APIResponse, type Locator, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// D-79: the description of a place in paragraphs with „Czytaj dalej” (also without scripts), the
// folded list of its sources, and the curator who removes a source. Needs a migrated, seeded
// database like the other specs that sign in; without it the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;

const FIRST =
  "Według miejscowego podania pod jeziorem biegł tajemniczy korytarz do warowni na wyspie, " +
  "którą zbudowano dla obrony przeprawy przez bagniste okolice.";
const SECOND =
  "Mieszkańcy opowiadali, że przechowywano tam najcenniejsze przedmioty, a niebezpieczeństwo " +
  "ostrzegawczo zapowiadały dzwony z pobliskiego kościoła.";
const THIRD = "Dzisiaj zachowane zabudowania oglądać można z zewnątrz, spacerując nadbrzeżem.";

// The sources are written by the loader of files only, so the test puts them in the database.
const REFERENCES = [
  { text: "Historia zamku, strona gminy", url: "https://example.org/historia" },
  { text: "Zamek na wyspie, encyklopedia regionu", url: "https://example.org/encyklopedia" },
  { text: "J. Kowalski, Dzieje Przykładowa, 1998, s. 45" },
  { text: "Die Burg am See", url: "https://example.org/burg", lang: "de" },
  { text: "Castle stories", lang: "en" },
  { text: "Spacer po mieście, blog o okolicy", url: "https://example.org/spacer" },
];

const collections: string[] = [];
const places: string[] = [];

async function admin(work: (client: Client) => Promise<void>) {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    await work(client);
  } finally {
    await client.end();
  }
}

async function created(response: APIResponse): Promise<Record<string, string | number>> {
  expect(response.ok(), await response.text()).toBe(true);

  return (await response.json()) as Record<string, string | number>;
}

async function setUp(page: Page) {
  await page.goto("/login?haslo=1");
  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill("curator-a@demo.krajozbior.local");
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/\/curator$/);

  const draft = await created(
    await page.request.post("/api/curator/collections", {
      data: { title: "Zamki z podaniami", region: "warminsko_mazurskie" },
    }),
  );
  const collectionId = String(draft.id);

  collections.push(collectionId);

  const place = await created(
    await page.request.post(`/api/curator/collections/${collectionId}/places`, {
      data: {
        name: "Zamek na wyspie",
        address: "Ełk",
        description: `${FIRST}\n\n${SECOND}\n\n${THIRD}`,
        latitude: 53.82,
        longitude: 22.36,
      },
    }),
  );
  const placeId = String(place.placeId);

  places.push(placeId);
  await admin(async (client) => {
    await client.query("update public.places set description_references = $2 where id = $1", [
      placeId,
      JSON.stringify(REFERENCES),
    ]);
  });
  await created(
    await page.request.post(`/api/curator/collections/${collectionId}/publish`, {
      data: { version: draft.version },
    }),
  );

  return { collectionId, placeId };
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

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);
const height = async (locator: Locator) => (await locator.boundingBox())!.height;
// The window only (a full page screenshot comes out empty here), with the description in it.
async function shot(page: Page, name: string) {
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
  await page.locator("dt", { hasText: "Opis" }).evaluate((node) => node.scrollIntoView());
  await page.screenshot({ path: `.ai/tmp/opis-miejsca/${name}.png` });
}

test.describe("description of a place and its sources", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.afterEach(async () => {
    const collectionIds = collections.splice(0);
    const placeIds = places.splice(0);

    await admin(async (client) => {
      await client.query(
        "delete from public.collection_places where collection_id = any($1::uuid[])",
        [collectionIds],
      );
      await client.query("delete from public.collections where id = any($1::uuid[])", [
        collectionIds,
      ]);
      await client.query("delete from public.places where id = any($1::uuid[])", [placeIds]);
    });
  });

  test("an explorer reads on and opens the sources with the keyboard on a phone", async ({
    browser,
    page,
  }) => {
    const { placeId } = await setUp(page);
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const phone = await context.newPage();

    await phone.goto(`/places/${placeId}`);
    await waitForHydration(phone);

    const more = phone.locator("summary", { hasText: "Czytaj dalej" });
    const paragraphs = phone.locator("dd p");
    const sources = phone.locator("summary", { hasText: "Źródła opisu (6)" });

    await expect(paragraphs.nth(0)).toBeVisible();
    await expect(paragraphs.nth(1)).toBeHidden();
    await expect(sources).toBeHidden();
    await expect(paragraphs.nth(0)).toHaveCSS("text-align", "justify");
    expect(await paragraphs.nth(0).innerHTML()).toContain("\u00ad");
    await shot(phone, "miejsce-390-zwiniete");

    await more.focus();
    expect(await height(more)).toBeGreaterThanOrEqual(44);

    const before = await scrollY(phone);

    await phone.keyboard.press("Enter");
    await expect(paragraphs.nth(2)).toBeVisible();
    await expect(more).toBeHidden();
    await expect(paragraphs.nth(1)).toBeFocused();
    // The paragraph is not a control: it takes the focus without an outline around it.
    await expect(paragraphs.nth(1)).toHaveCSS("outline-style", "none");
    expect(await scrollY(phone)).toBe(before);

    await expect(phone.getByRole("link", { name: "Die Burg am See" })).toBeHidden();
    await sources.focus();
    await phone.keyboard.press("Enter");

    const items = phone.locator("dd li");

    await expect(items).toHaveCount(6);
    await expect(items.nth(2)).toHaveText("J. Kowalski, Dzieje Przykładowa, 1998, s. 45");
    await expect(items.nth(3)).toHaveText("Die Burg am See (po niemiecku)");
    await expect(phone.getByRole("link", { name: "Die Burg am See" })).toHaveAttribute(
      "lang",
      "de",
    );
    // The second paragraph keeps no second move of the focus when the list opens.
    await expect(sources).toBeFocused();
    expect(await height(sources)).toBeGreaterThanOrEqual(44);
    expect(await height(items.nth(0).getByRole("link"))).toBeGreaterThanOrEqual(44);
    await expectNoAccessibilityViolations(phone);
    await shot(phone, "miejsce-390-rozwiniete");
    await context.close();

    const wide = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const desktop = await wide.newPage();

    await desktop.goto(`/places/${placeId}`);
    await waitForHydration(desktop);
    await shot(desktop, "miejsce-1280-zwiniete");
    await desktop.locator("summary", { hasText: "Czytaj dalej" }).click();
    await desktop.locator("summary", { hasText: "Źródła opisu" }).click();
    await expect(desktop.locator("dd li")).toHaveCount(6);
    await expect(desktop.locator("dd p").nth(0)).toHaveCSS("text-align", "justify");
    await shot(desktop, "miejsce-1280-rozwiniete");
    await wide.close();
  });

  test("„Czytaj dalej” shows the rest without scripts", async ({ browser, page }) => {
    const { placeId } = await setUp(page);
    const context = await browser.newContext({ javaScriptEnabled: false });
    const guest = await context.newPage();

    await guest.goto(`/places/${placeId}`);
    await expect(guest.locator("dd p").nth(1)).toBeHidden();
    await guest.locator("summary", { hasText: "Czytaj dalej" }).click();
    await expect(guest.locator("dd p").nth(2)).toBeVisible();
    await context.close();
  });

  test("a copied description has no soft hyphens and can be saved in the form", async ({
    page,
  }) => {
    const { collectionId, placeId } = await setUp(page);

    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(`/places/${placeId}`);
    await waitForHydration(page);
    await page.locator("summary", { hasText: "Czytaj dalej" }).click();
    await expect(page.locator("dd p").nth(2)).toBeVisible();
    expect(await page.locator("dd p").nth(0).innerHTML()).toContain("\u00ad");

    const copySelection = async () => {
      await page.keyboard.press("ControlOrMeta+c");

      return page.evaluate(async () => {
        const [item] = await navigator.clipboard.read();
        const read = async (type: string) => (await item!.getType(type)).text();

        return { text: await read("text/plain"), html: await read("text/html") };
      });
    };
    // Selects from the start of `from` to the end of the last paragraph, copies, reads back.
    const copyFrom = async (from: string) => {
      await page.evaluate((selector) => {
        const paragraphs = document.querySelectorAll("dd p");
        const last = paragraphs[paragraphs.length - 1]!;
        const start = [...document.querySelectorAll(selector)].find((node) =>
          selector === "dt" ? node.textContent === "Opis" : true,
        )!;
        const range = document.createRange();

        range.setStart(start, 0);
        range.setEnd(last, last.childNodes.length);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(range);
      }, from);

      return copySelection();
    };

    const pageClass = await page.evaluate(() => document.documentElement.className);
    // A selection that starts outside the description is cleaned too.
    const wider = await copyFrom("dt");

    // The label is in capitals only on the screen; a copy keeps its letters, as the browser does.
    expect(wider.text).toContain("Opis");
    expect(wider.text).toContain(THIRD);
    expect(wider.text + wider.html).not.toContain("\u00ad");

    // The whole page: only what is on the screen, with links that work outside the site.
    await page.evaluate(() => getSelection()!.selectAllChildren(document.querySelector("main")!));
    const whole = await copySelection();

    expect(whole.html).toContain("Źródła opisu");
    expect(whole.html).toContain(THIRD);
    expect.soft(whole.html).toContain(`href="${new URL("/collections/", page.url()).href}`);
    expect.soft(whole.html).not.toMatch(/href="(?:"|\/)/);
    expect.soft(whole.html).not.toContain("Czytaj dalej");
    expect.soft(whole.html).not.toContain("Historia zamku, strona gminy");
    expect.soft(whole.text + whole.html).not.toContain("\u00ad");
    expect.soft(whole.html).toMatch(/<h1[^>]*>Zamek na wyspie/);
    // An editor writes its own "Details" for a `<details>` that lost its `<summary>`.
    expect.soft(whole.html).not.toContain("<details");
    // The page is as it was before the copy.
    await expect(page.locator("[data-not-copied]")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.className)).toBe(pageClass);

    // Without soft hyphens in the selection the browser copies alone, here a title with its link.
    await page.locator("summary", { hasText: "Źródła opisu" }).click();
    await page
      .getByRole("link", { name: "Historia zamku, strona gminy" })
      .evaluate((link) => getSelection()!.selectAllChildren(link));

    const title = await copySelection();

    expect.soft(title.text).toBe("Historia zamku, strona gminy");
    expect.soft(title.html).toContain('href="https://example.org/historia"');

    const copied = await copyFrom("dd p");

    expect(copied.html).not.toContain("<details");
    expect(copied.html).not.toContain("Czytaj dalej");
    expect(copied.text + copied.html).not.toContain("\u00ad");
    expect(copied.text.replace(/\r\n/g, "\n")).toBe(`${FIRST}\n\n${SECOND}\n\n${THIRD}`);
    expect(copied.html).toContain("<p");

    await page.goto(`/curator/collections/${collectionId}/places/${placeId}`);
    await waitForHydration(page);

    const field = page.getByLabel("Opis", { exact: true });

    await field.fill("");
    await expect(field).toHaveValue("");
    await field.press("ControlOrMeta+v");
    await expect(field).toHaveValue(`${FIRST}\n\n${SECOND}\n\n${THIRD}`);
    await page.getByRole("button", { name: "Zapisz zmiany" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Zapisano zmiany miejsca" }),
    ).toBeVisible();
  });

  test("a curator removes a source, brings it back, removes it and saves", async ({ page }) => {
    const { collectionId, placeId } = await setUp(page);
    const editor = `/curator/collections/${collectionId}/places/${placeId}`;

    await page.goto(editor);
    await waitForHydration(page);

    const remove = page.getByRole("button", {
      name: "Usuń źródło: Historia zamku, strona gminy",
    });
    const restore = page.getByRole("button", {
      name: "Przywróć źródło: Historia zamku, strona gminy",
    });

    await expect(page.getByLabel("Opis", { exact: true })).not.toHaveValue(/\u00ad/);
    await remove.focus();
    await page.keyboard.press("Enter");
    await expect(restore).toBeFocused();
    await expect(page.getByText("(do usunięcia)")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(remove).toBeFocused();
    await remove.click();
    await page.getByRole("heading", { level: 2, name: "Źródła opisu" }).evaluate((node) => {
      node.scrollIntoView({ block: "center" });
    });
    await page.screenshot({ path: ".ai/tmp/opis-miejsca/kurator.png" });
    await expectNoAccessibilityViolations(page);

    // Leaving with a source marked asks first: a click of a button counts as a change.
    await page
      .getByRole("navigation", { name: "Ścieżka" })
      .getByRole("link", { name: "Kolekcje" })
      .click();
    await page.getByRole("button", { name: "Zostań" }).click();

    await page.getByRole("button", { name: "Zapisz zmiany" }).click();
    await expect(
      page.getByRole("status").filter({ hasText: "Zapisano zmiany miejsca" }),
    ).toBeVisible();

    await page.goto(`/places/${placeId}`);
    await expect(page.locator("summary", { hasText: "Źródła opisu (5)" })).toHaveCount(1);
    await expect(page.getByText("Historia zamku, strona gminy")).toHaveCount(0);

    await page.goto(editor);
    await waitForHydration(page);
    await page.getByLabel("Opis", { exact: true }).fill("Zupełnie inny opis.");
    await expect(page.getByText("Sprawdź, czy źródła nadal pasują do opisu.")).toBeVisible();
    await page.getByLabel("Opis", { exact: true }).fill("   ");
    await expect(page.getByText("Bez opisu źródła też znikną po zapisaniu.")).toBeVisible();
    await expect(page.getByText("Sprawdź, czy źródła nadal pasują do opisu.")).toHaveCount(0);
  });
});
