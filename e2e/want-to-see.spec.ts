import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";
import { waitForEntrance, waitForImages } from "./scroll-support";

// E2-S5, PR8: the "Chcę zobaczyć" list. The button on the place page, the list
// at /my/want-to-see with the date of saving, and the privacy of the list
// (explorer B does not see the list of A). Uses the demo collection and the two
// demo explorers; needs a migrated, seeded database like the other specs that
// sign in; without it the spec is skipped.
const password = process.env.DEMO_ACCOUNT_PASSWORD;

const DEMO_SLUG = "demo-mosty-i-zamki-nad-wisla";
const EXPLORER_A = "user@demo.krajozbior.local";
const EXPLORER_B = "user2@demo.krajozbior.local";
const ADMIN = "admin@demo.krajozbior.local";
// About 6 km north of the bridge: out of the radius.
const FAR = { latitude: 54.1468, longitude: 18.7919 };
// The bridge itself (radius 200 m).
const BRIDGE = { latitude: 54.0928, longitude: 18.7919 };

async function expectNoAccessibilityViolations(page: Page) {
  // Wejście sekcji (E3-2b) przygasza treść; axe liczy kontrast dopiero po końcu animacji.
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

const openContexts: BrowserContext[] = [];

async function signedInPage(
  browser: Browser,
  email: string,
  position: { latitude: number; longitude: number } | null = null,
): Promise<Page> {
  const context = await browser.newContext(
    position === null
      ? {}
      : { permissions: ["geolocation"], geolocation: { ...position, accuracy: 20 } },
  );
  // Closed after the test (also when it fails), not inside it: a close at the end of a long test
  // fell outside the time limit.
  openContexts.push(context);

  const page = await context.newPage();

  await page.goto("/login?haslo=1");

  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(email);
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/(my)?$/);

  return page;
}

async function adminQuery<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    return (await client.query(sql, params)).rows as T[];
  } finally {
    await client.end();
  }
}

// Visits this spec created (the client ids of its own requests), removed by id.
const createdVisitIds: string[] = [];

// Removes only what this spec creates: list entries of the two explorers and the
// administrator for the places of the demo collection, the visits recorded here,
// by their client id, and the administrator's visits to those places (no other
// spec records visits for that account; an interrupted run leaves them behind).
// Other specs share the demo accounts and may run in parallel, so nothing is
// deleted by user alone.
async function cleanUp() {
  await adminQuery(
    `delete from public.want_to_see_places
      where user_id in (select id from auth.users where email = any($1::text[]))
        and place_id in (
          select cp.place_id from public.collection_places cp
            join public.collections c on c.id = cp.collection_id
           where c.slug = $2)`,
    [[EXPLORER_A, EXPLORER_B, ADMIN], DEMO_SLUG],
  );

  await adminQuery(
    `delete from public.visits
      where user_id in (select id from auth.users where email = $1)
        and place_id in (
          select cp.place_id from public.collection_places cp
            join public.collections c on c.id = cp.collection_id
           where c.slug = $2)`,
    [ADMIN, DEMO_SLUG],
  );

  if (createdVisitIds.length > 0) {
    await adminQuery(`delete from public.visits where client_visit_id = any($1::uuid[])`, [
      createdVisitIds.splice(0),
    ]);
  }
}

async function openBridge(page: Page) {
  await page.goto(`/collections/${DEMO_SLUG}`);
  // On a desktop screen a click on the card opens the panel (E12-4), so go by the address of the card.
  await page.goto(
    (await page.getByRole("link", { name: /Most Tczewski/ }).getAttribute("href")) ?? "",
  );
  await expect(page.getByRole("heading", { level: 1, name: "Most Tczewski" })).toBeVisible();
  // The button is a client component: wait until the page is interactive.
  await waitForHydration(page);
}

const wantButton = (page: Page) => page.getByRole("button", { name: "Chcę zobaczyć", exact: true });

// Confirms the visit on the open place page and records its id for the cleanup.
async function confirmVisit(page: Page) {
  const request = page.waitForRequest(
    (candidate) => candidate.method() === "POST" && candidate.url().includes("/visits"),
  );

  await page.getByRole("button", { name: "Potwierdzam wizytę" }).click();
  createdVisitIds.push(((await request).postDataJSON() as { clientVisitId: string }).clientVisitId);
  await expect(page.getByText("Most Tczewski jest w Twoim albumie.")).toBeVisible();
}

// The scroll position once it has stopped changing (the same in five readings, 100 ms apart).
async function settledScrollY(page: Page): Promise<number> {
  return page.evaluate(async () => {
    let previous = window.scrollY;
    let same = 0;

    for (let reading = 0; reading < 50 && same < 5; reading += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      same = window.scrollY === previous ? same + 1 : 0;
      previous = window.scrollY;
    }

    return previous;
  });
}

// The number in the title of a part of the list equals the number of its tiles (also hidden ones).
async function expectCountMatchesTiles(title: Locator, part: Locator) {
  await expect(title).toHaveText(/\(\d+\)$/);
  const count = Number(/\((\d+)\)$/.exec((await title.textContent()) ?? "")?.[1]);

  await expect(part.locator("li")).toHaveCount(count);
}

test.describe("the want-to-see list", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeEach(cleanUp);
  test.afterEach(async () => {
    await Promise.all(openContexts.splice(0).map((context) => context.close().catch(() => {})));
    await cleanUp();
  });

  test("a guest is sent to sign in and comes back to the place; the list needs a session", async ({
    page,
  }) => {
    await page.goto(`/collections/${DEMO_SLUG}`);
    await page.goto(
      (await page.getByRole("link", { name: /Most Tczewski/ }).getAttribute("href")) ?? "",
    );
    await expect(page).toHaveURL(new RegExp(`/places/[0-9a-f-]{36}\\?kolekcja=${DEMO_SLUG}$`));

    const { pathname, search } = new URL(page.url());
    const placePath = `${pathname}${search}`;
    const placeId = pathname.split("/").pop() ?? "";

    const signIn = page.getByRole("main").getByRole("link", { name: "Zaloguj się", exact: true });

    await expect(signIn).toHaveCount(1);
    await signIn.click();
    await expect(page).toHaveURL(new RegExp(`/login\\?returnTo=${encodeURIComponent(placePath)}$`));

    // The route refuses a guest, and a foreign origin.
    const origin = new URL(page.url()).origin;

    expect(
      (await page.request.put(`/api/me/want-to-see/${placeId}`, { headers: { origin } })).status(),
    ).toBe(401);
    expect(
      (
        await page.request.put(`/api/me/want-to-see/${placeId}`, {
          headers: { origin: "https://evil.example" },
        })
      ).status(),
    ).toBe(403);

    await page.goto("/my/want-to-see");
    await expect(page).toHaveURL(/\/login\?returnTo=%2Fmy%2Fwant-to-see$/);
  });

  test("an explorer adds and removes a place; the list shows the date; B sees nothing", async ({
    browser,
  }) => {
    // Two sign-ins, five accessibility checks and the list round trip: about 25-30 s on a loaded
    // machine, so the default 30 s ended it at random. The sign-ins run side by side.
    test.setTimeout(90_000);
    const [a, b] = await Promise.all([
      signedInPage(browser, EXPLORER_A),
      signedInPage(browser, EXPLORER_B),
    ]);

    // The list opens without the demo place (other specs may keep entries of
    // their own places for the same accounts, so it is not asserted empty).
    await a.goto("/my/want-to-see");
    await expect(a.getByRole("heading", { level: 1, name: "Chcę zobaczyć" })).toBeVisible();
    await expect(a.getByRole("link", { name: /Most Tczewski/ })).toHaveCount(0);
    await expectNoAccessibilityViolations(a);

    await openBridge(a);
    await expectNoAccessibilityViolations(a);
    await wantButton(a).click();
    await expect(a.getByText("Zapisane w „Chcę zobaczyć”.")).toBeVisible();
    await expect(a.getByRole("button", { name: "Usuń z „Chcę zobaczyć”" })).toBeVisible();

    await a.goto("/my/want-to-see");
    await expect(a.getByRole("heading", { level: 1, name: "Chcę zobaczyć" })).toBeVisible();

    const item = a.getByRole("link", { name: /Most Tczewski/ });

    await expect(item).toContainText("Zapisano:");
    // The list has no order: no position number, no "Do odkrycia", no dimming of the photo.
    await expect(item).not.toContainText("Do odkrycia");
    // The number would sit in a state row of its own; the only row here is the "Zapisano: DD.MM"
    // note, whose date also looks like "0X", so the check skips the note and reads the other texts.
    const otherTexts = await item.evaluate((link) =>
      [...link.querySelectorAll("span")]
        .filter((span) => span.children.length === 0)
        .map((span) => span.textContent ?? "")
        .filter((text) => !text.startsWith("Zapisano:")),
    );

    expect(otherTexts.length).toBeGreaterThan(0);
    expect(otherTexts.filter((text) => /^\s*0\d\b/.test(text))).toEqual([]);
    expect(
      await item.locator("xpath=..").evaluate((tile) => {
        const photo = tile.querySelector("span");

        return photo === null ? "missing" : getComputedStyle(photo, "::after").content;
      }),
    ).toBe("none");
    await expectNoAccessibilityViolations(a);

    // B has nothing, and B's own page of the same place offers the button.
    await b.goto("/my/want-to-see");
    await expect(b.getByRole("heading", { level: 1, name: "Chcę zobaczyć" })).toBeVisible();
    await expect(b.getByRole("link", { name: /Most Tczewski/ })).toHaveCount(0);

    // Removing from the place page empties the list again.
    await item.click();
    await waitForHydration(a);
    await a.getByRole("button", { name: "Usuń z „Chcę zobaczyć”" }).click();
    await expect(a.getByText("Usunięto z listy „Chcę zobaczyć”.")).toBeVisible();
    await a.goto("/my/want-to-see");
    await expect(a.getByRole("heading", { level: 1, name: "Chcę zobaczyć" })).toBeVisible();
    await expect(a.getByRole("link", { name: /Most Tczewski/ })).toHaveCount(0);
  });

  test("after a visit the place can still be removed from the list (W1)", async ({ browser }) => {
    // Sign-in, a visit, a reload and an accessibility check: it ran 30.5 s on a loaded machine.
    test.setTimeout(90_000);
    const page = await signedInPage(browser, EXPLORER_A, BRIDGE);

    await openBridge(page);
    await wantButton(page).click();
    await expect(page.getByText("Zapisane w „Chcę zobaczyć”.")).toBeVisible();
    await confirmVisit(page);

    // The page of the visited place still offers the removal.
    await page.reload();
    await waitForHydration(page);
    await expect(page.getByText(/^Odwiedzone · /)).toBeVisible();
    await expect(page.getByRole("button", { name: "Potwierdzam wizytę" })).toHaveCount(0);
    await expectNoAccessibilityViolations(page);

    await page.getByRole("button", { name: "Usuń z „Chcę zobaczyć”" }).click();
    await expect(page.getByText("Usunięto z listy „Chcę zobaczyć”.")).toBeVisible();
    await page.goto("/my/want-to-see");
    await expect(page.getByRole("heading", { level: 1, name: "Chcę zobaczyć" })).toBeVisible();
    // A plain locator: it also sees a link hidden in the collapsed part.
    await expect(page.getByRole("main").locator("a", { hasText: "Most Tczewski" })).toHaveCount(0);
  });

  test("visited places are in a collapsed part of the list", async ({ browser }) => {
    test.setTimeout(90_000);
    // The administrator's list is written by no other spec, so it can be left without plans.
    const page = await signedInPage(browser, ADMIN, BRIDGE);

    await openBridge(page);
    await wantButton(page).click();
    await expect(page.getByText("Zapisane w „Chcę zobaczyć”.")).toBeVisible();
    await confirmVisit(page);

    // A second place, not visited, stays a plan.
    await page.goto(`/collections/${DEMO_SLUG}`);
    await page.goto(
      (await page.getByRole("link", { name: /Zamek w Gniewie/ }).getAttribute("href")) ?? "",
    );
    await waitForHydration(page);
    await wantButton(page).click();
    await expect(page.getByText("Zapisane w „Chcę zobaczyć”.")).toBeVisible();

    // The list keeps the visited place apart from the plans, collapsed (docs#131).
    await page.goto("/my/want-to-see");

    const main = page.getByRole("main");
    const bridge = page.getByRole("link", { name: /Most Tczewski/ });
    const castle = page.getByRole("link", { name: /Zamek w Gniewie/ });
    const summary = main.locator("summary", { hasText: "Już odwiedzone (" });
    const details = main.locator("details");
    const plans = main.getByRole("region", { name: /^Przed Tobą \(\d+\)$/ });
    const visitedPart = main.getByRole("region", { name: /^Już odwiedzone \(\d+\)$/ });

    await expectCountMatchesTiles(plans.getByRole("heading", { level: 2 }), plans);
    await expectCountMatchesTiles(summary, visitedPart);
    await expect(castle).toBeVisible();
    await expect(plans.locator("a", { hasText: "Zamek w Gniewie" })).toHaveCount(1);
    await expect(plans.locator("a", { hasText: "Most Tczewski" })).toHaveCount(0);
    await expect(visitedPart.locator("a", { hasText: "Most Tczewski" })).toHaveCount(1);
    await expect(visitedPart.locator("a", { hasText: "Zamek w Gniewie" })).toHaveCount(0);
    await expect(details).not.toHaveAttribute("open", "");
    await expect(bridge).toBeHidden();
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    // The keyboard opens and closes it, and the focus stays on the summary.
    await summary.focus();
    await page.keyboard.press("Enter");
    await expect(bridge).toBeVisible();
    await expect(bridge).toContainText("Odwiedzone");
    await expect(summary).toBeFocused();
    await page.keyboard.press("Space");
    await expect(bridge).toBeHidden();
    await page.keyboard.press("Space");
    await expect(bridge).toBeVisible();
    await expect(summary).toBeFocused();
    await expectNoAccessibilityViolations(page);

    await page.setViewportSize({ width: 320, height: 640 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    expect((await summary.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    // Text at 200%: the open part still fits the narrowest phone.
    await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
    await waitForEntrance(page);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      "text 200%",
    ).toBeLessThanOrEqual(0);

    // The state is not remembered.
    await page.reload();
    await expect(details).not.toHaveAttribute("open", "");

    // Without any plan left the list asks where to go next, above the collapsed part.
    await castle.click();
    await waitForHydration(page);
    await page.getByRole("button", { name: "Usuń z „Chcę zobaczyć”" }).click();
    await expect(page.getByText("Usunięto z listy „Chcę zobaczyć”.")).toBeVisible();
    await page.goto("/my/want-to-see");
    await expect(main.getByRole("heading", { name: "Dokąd teraz?" })).toBeVisible();
    await expect(main.getByRole("link", { name: "Zobacz kolekcje" })).toHaveAttribute(
      "href",
      "/search",
    );
    await expect(main.getByText("Od najnowszych.")).toHaveCount(0);
    await expect(main.getByText(/Przed Tobą \(/)).toHaveCount(0);
    await expect(details).not.toHaveAttribute("open", "");

    await summary.click();
    await bridge.click();
    await waitForHydration(page);
    await page.getByRole("button", { name: "Usuń z „Chcę zobaczyć”" }).click();
    await expect(page.getByText("Usunięto z listy „Chcę zobaczyć”.")).toBeVisible();
    await page.goto("/my/want-to-see");
    await expect(main.getByRole("heading", { level: 1, name: "Chcę zobaczyć" })).toBeVisible();
    // Not hidden in the collapsed part either: the whole part is gone.
    await expect(details).toHaveCount(0);
  });

  test("Back after a removal does not bring the place back to the list", async ({ browser }) => {
    test.setTimeout(90_000);
    const page = await signedInPage(browser, EXPLORER_A);

    await openBridge(page);
    await wantButton(page).click();
    await expect(page.getByText("Zapisane w „Chcę zobaczyć”.")).toBeVisible();

    const main = page.getByRole("main");
    const title = main.getByRole("heading", { level: 1, name: "Chcę zobaczyć" });

    await page.goto("/my/want-to-see");
    await waitForHydration(page);
    // A click on the tile, not `goto`: Back then stays in the same document.
    await main.getByRole("link", { name: /Most Tczewski/ }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Most Tczewski" })).toBeVisible();
    await waitForHydration(page);
    await page.getByRole("button", { name: "Usuń z „Chcę zobaczyć”" }).click();
    await expect(page.getByText("Usunięto z listy „Chcę zobaczyć”.")).toBeVisible();

    await page.goBack();
    await expect(title).toBeVisible();
    await expect(main.locator("a", { hasText: "Most Tczewski" })).toHaveCount(0);
  });

  test("on a phone Back after saving returns to the same spot of the collection", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const page = await signedInPage(browser, EXPLORER_A);

    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto(`/collections/${DEMO_SLUG}`);
    await waitForHydration(page);

    // The last place of the collection: the list is scrolled far down.
    const main = page.getByRole("main");
    const link = main.locator('a[href*="/places/"]').last();
    const collectionTitle = await main.getByRole("heading", { level: 1 }).innerText();

    await link.evaluate((element) => element.scrollIntoView({ block: "center" }));
    await waitForEntrance(page);
    await waitForImages(page);
    const before = await settledScrollY(page);

    expect(before).toBeGreaterThan(300);
    await link.click();
    await waitForHydration(page);
    await wantButton(page).click();
    await expect(page.getByText("Zapisane w „Chcę zobaczyć”.")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(new RegExp(`/collections/${DEMO_SLUG}$`));
    // The address changes at once, the place stays on the screen until the collection arrives, and it
    // has a link of the same form. Only the heading tells the two pages apart.
    await expect(main.getByRole("heading", { level: 1, name: collectionTitle })).toBeVisible();
    await waitForHydration(page);
    await waitForEntrance(page);
    await waitForImages(page);
    const after = await settledScrollY(page);

    expect(Math.abs(after - before), `before ${before}, after ${after}`).toBeLessThanOrEqual(50);
  });

  test("under the message 'out of range' the place can be put on the list (R-02)", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, EXPLORER_A, FAR);

    await openBridge(page);
    await page.getByRole("button", { name: "Potwierdzam wizytę" }).click();

    const message = page.getByRole("status").filter({ hasText: /Jesteś .*\skm od miejsca\./ });

    await expect(message).toBeVisible();
    await wantButton(page).click();
    await expect(page.getByText("Zapisane w „Chcę zobaczyć”.")).toBeVisible();
    await expectNoAccessibilityViolations(page);
  });

  test("the list fits a phone screen", async ({ browser }) => {
    const page = await signedInPage(browser, EXPLORER_A);

    await page.setViewportSize({ width: 320, height: 640 });
    await openBridge(page);
    await wantButton(page).click();
    await expect(page.getByRole("button", { name: "Usuń z „Chcę zobaczyć”" })).toBeVisible();
    await page.goto("/my/want-to-see");
    await expect(page.getByRole("link", { name: /Most Tczewski/ })).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );

    expect(overflow).toBeLessThanOrEqual(0);
  });
});
