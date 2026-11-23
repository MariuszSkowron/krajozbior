import { expect, test, type Browser, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";

// E1-S10: the history of changes of a place. A curator changes the description and the address in
// the editor and sees one entry on "Historia zmian" (date, author, source "w edytorze", "Było" and
// "Jest" of both fields); a curator of another organization gets "Nie znaleziono". Needs a migrated,
// seeded database like the other specs that sign in; without it the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const emailOf = (name: string) => `${name}@demo.krajozbior.local`;

const createdCollectionIds: string[] = [];

async function removeCreatedData() {
  const collectionIds = createdCollectionIds.splice(0);

  if (collectionIds.length === 0) {
    return;
  }

  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    const { rows } = await client.query(
      "select place_id from public.collection_places where collection_id = any($1::uuid[])",
      [collectionIds],
    );

    await client.query(
      "delete from public.collection_places where collection_id = any($1::uuid[])",
      [collectionIds],
    );
    await client.query("delete from public.collections where id = any($1::uuid[])", [
      collectionIds,
    ]);
    await client.query("delete from public.places where id = any($1::uuid[])", [
      rows.map((row: { place_id: string }) => row.place_id),
    ]);
  } finally {
    await client.end();
  }
}

async function signedInPage(browser: Browser, name: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto("/login");
  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(emailOf(name));
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/\/my$/);

  return page;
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

test.describe("history of changes of a place", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.afterEach(removeCreatedData);

  test("shows the change made in the editor to the team and gives a curator of another organization 'Nie znaleziono'", async ({
    browser,
  }) => {
    const a = await signedInPage(browser, "curator-a");
    const collection = await a.request.post("/api/curator/collections", {
      data: { title: `Kolekcja do sprawdzenia ${Date.now()}`, region: "pomorskie" },
    });

    expect(collection.ok(), await collection.text()).toBe(true);

    const collectionId = String(((await collection.json()) as { id: string }).id);

    createdCollectionIds.push(collectionId);

    const place = await a.request.post(`/api/curator/collections/${collectionId}/places`, {
      data: {
        name: "Stary młyn",
        description: "Pierwszy opis.",
        address: "Ul. Młyńska 1",
        latitude: 53.83,
        longitude: 18.82,
      },
    });

    expect(place.ok(), await place.text()).toBe(true);

    const placeId = String(((await place.json()) as { placeId: string }).placeId);
    const placePath = `/curator/collections/${collectionId}/places/${placeId}`;

    // The change in the editor.
    await a.goto(placePath);
    await waitForHydration(a);
    await a.getByLabel("Opis", { exact: true }).fill("Drugi opis, dłuższy.");
    await a.getByLabel("Adres", { exact: true }).fill("Ul. Nowa 2");
    await a.getByRole("button", { name: "Zapisz zmiany" }).click();
    await expect(
      a.getByRole("status").filter({ hasText: "Zapisano zmiany miejsca" }),
    ).toBeVisible();

    // From the editor to the history by the link.
    await a.goto(placePath);
    await a.getByRole("link", { name: "Historia zmian", exact: true }).click();
    await expect(a).toHaveURL(new RegExp(`${placePath}/history$`));
    await expect(a.getByRole("heading", { level: 1, name: /Historia zmian/ })).toBeVisible();

    const entries = a
      .getByRole("list", { name: "Zmiany miejsca, od najnowszej" })
      .getByRole("listitem");

    await expect(entries).toHaveCount(2);

    const latest = entries.first();

    await expect(latest).toContainText("Zmieniono miejsce");
    await expect(latest).toContainText("w edytorze");
    await expect(latest.getByRole("term")).toHaveText(["Opis", "Adres"]);
    await expect(latest).toContainText("Było: Pierwszy opis.");
    await expect(latest).toContainText("Jest: Drugi opis, dłuższy.");
    await expect(latest).toContainText("Było: Ul. Młyńska 1");
    await expect(latest).toContainText("Jest: Ul. Nowa 2");
    await expect(latest.locator("time")).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
    await expect(entries.last()).toContainText("Utworzono miejsce");
    await expect(a.getByText("Historia obejmuje zmiany z ostatnich 24 miesięcy.")).toBeVisible();
    await expect(a.getByRole("link", { name: "Pokaż starsze" })).toHaveCount(0);

    // No accessibility violations in both themes.
    for (const theme of ["dark", "light"]) {
      await a
        .context()
        .addCookies([{ name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" }]);
      await a.goto(`${placePath}/history`);
      await expect(a.locator("html")).toHaveClass(new RegExp(`theme-${theme}`));
      await expectNoAccessibilityViolations(a);
    }

    // A curator of another organization: the same "Nie znaleziono" as for a missing place.
    const b = await signedInPage(browser, "curator-b");

    await b.goto(`${placePath}/history`);
    await expect(b.getByRole("heading", { level: 1, name: "Nie znaleziono" })).toBeVisible();
    await expect(b.getByText("Pierwszy opis.")).toHaveCount(0);
    await b.goto(
      `/curator/collections/${collectionId}/places/00000000-0000-4000-8000-000000000000/history`,
    );
    await expect(b.getByRole("heading", { level: 1, name: "Nie znaleziono" })).toBeVisible();

    await a.context().close();
    await b.context().close();
  });
});
