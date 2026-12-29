import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { skipWelcomeScene } from "./welcome-support";

// PS-03: kto zaczyna rejestrację przyciskiem „Tak, zakładam konto” na stronie kolekcji, po
// rejestracji, akceptacji regulaminu i karcie powitalnej wraca na kolekcję, która jest już
// zapisana. Konto zakładamy kodem z e-maila (skrzynka lokalna serwera testowego, jak w
// terms-acceptance.spec.ts). Wymaga zmigrowanej i zasianej bazy.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const OUTBOX = path.resolve(process.cwd(), ".data", "e2e-email-outbox");
const DEMO_SLUG = "demo-mosty-i-zamki-nad-wisla";

const newAddress = (label: string) =>
  `ps3-${label}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.com`;

const outboxFiles = async () =>
  (await readdir(OUTBOX).catch(() => [] as string[])).filter((name) => name.endsWith(".eml"));

async function codeFor(email: string, known: ReadonlySet<string>): Promise<string> {
  const deadline = Date.now() + 20_000;

  while (Date.now() < deadline) {
    for (const file of (await outboxFiles())
      .filter((name) => !known.has(name))
      .sort()
      .reverse()) {
      const raw = await readFile(path.join(OUTBOX, file), "utf8");

      if (!raw.includes(`To: ${email}`)) {
        continue;
      }

      for (const [, body] of raw.matchAll(
        /Content-Transfer-Encoding: base64\r?\n\r?\n([A-Za-z0-9+/=\r\n]+?)(?=\r?\n--)/g,
      )) {
        const text = Buffer.from(body.replace(/\s/g, ""), "base64").toString("utf8");
        const code = /\b(\d{6})\b/.exec(text)?.[1];

        if (code !== undefined) {
          return code;
        }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }

  throw new Error("The sign-in code did not arrive in the outbox");
}

async function savedCount(email: string): Promise<number> {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    const rows = await client.query(
      `select count(*)::int as n from public.saved_collections s
        join auth.users u on u.id = s.user_id
        where u.email = $1`,
      [email],
    );

    return Number(rows.rows[0].n);
  } finally {
    await client.end();
  }
}

async function signUpFromCollection(page: Page, email: string) {
  const known = new Set(await outboxFiles());

  await page.goto(`/collections/${DEMO_SLUG}`);
  await page.getByRole("link", { name: "Tak, zakładam konto", exact: true }).click();
  await page.locator("#code-request-email").fill(email);
  await page.getByRole("button", { name: "Wyślij kod" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText("kod jest już w drodze");
  await page.locator("#code-verify-code").fill(await codeFor(email, known));
  await page.getByRole("button", { name: "Załóż konto", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
}

// A new account that accepted the terms (the screen "Zanim zaczniesz" and the welcome card are
// passed), left on the home page.
async function newAcceptedAccount(page: Page, email: string) {
  const known = new Set(await outboxFiles());

  await page.goto("/login/zaloz-konto");
  await page.locator("#code-request-email").fill(email);
  await page.getByRole("button", { name: "Wyślij kod" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText("kod jest już w drodze");
  await page.locator("#code-verify-code").fill(await codeFor(email, known));
  await page.getByRole("button", { name: "Załóż konto", exact: true }).click();
  await expect(page).not.toHaveURL(/\/login/);
  await page.getByLabel(/Akceptuję regulamin/).check();
  await page.getByRole("button", { name: "Akceptuję", exact: true }).click();
  await skipWelcomeScene(page);
}

test.describe("saving the collection after signing up from its page", () => {
  test.skip(!password, "needs a seeded database");

  test("no-marker: an address with ?zapisz=1 and no marker of this tab saves nothing", async ({
    page,
  }) => {
    const email = newAddress("nomarker");

    await newAcceptedAccount(page, email);

    // The same entry as a link from another site would make: the address alone, no click on
    // "Tak, zakładam konto" or "Mam konto" in this tab.
    await page.goto(`/collections/${DEMO_SLUG}?zapisz=1`);
    await expect(page.getByRole("button", { name: "Zapisuję kolekcję" })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/collections/${DEMO_SLUG}$`));
    expect(await savedCount(email)).toBe(0);
    await expect(page.getByRole("button", { name: "Usuń z zapisanych" })).toHaveCount(0);
  });

  test('the collection is saved after signing in with "Mam konto"', async ({ page }) => {
    const email = newAddress("login");

    await newAcceptedAccount(page, email);
    await page.context().clearCookies();

    const known = new Set(await outboxFiles());

    await page.goto(`/collections/${DEMO_SLUG}`);
    await page.getByRole("link", { name: "Mam konto", exact: true }).click();
    await page.locator("#code-request-email").fill(email);
    await page.getByRole("button", { name: "Wyślij kod" }).click();
    await expect(page.getByRole("main").getByRole("status")).toContainText("kod jest już w drodze");
    await page.locator("#code-verify-code").fill(await codeFor(email, known));
    await page.getByRole("button", { name: "Zaloguj się", exact: true }).click();

    await expect(page).toHaveURL(new RegExp(`/collections/${DEMO_SLUG}$`));
    await expect(page.getByRole("button", { name: "Usuń z zapisanych" })).toBeVisible();
    await expect(page.getByText("Zapisano w „Moich kolekcjach”.")).toBeVisible();
    expect(await savedCount(email)).toBe(1);
  });

  test("the collection is saved once the new account got through the terms and the welcome card", async ({
    page,
  }) => {
    const email = newAddress("save");

    await signUpFromCollection(page, email);

    // The screen "Zanim zaczniesz" stands on the collection; nothing is saved before the terms.
    await expect(page.getByRole("heading", { level: 1, name: "Zanim zaczniesz" })).toBeVisible();
    expect(await savedCount(email)).toBe(0);

    await page.getByLabel(/Akceptuję regulamin/).check();
    await page.getByRole("button", { name: "Akceptuję", exact: true }).click();
    await skipWelcomeScene(page);

    await expect(page).toHaveURL(new RegExp(`/collections/${DEMO_SLUG}$`));
    await expect(page.getByRole("button", { name: "Usuń z zapisanych" })).toBeVisible();
    await expect(page.getByText("Zapisano w „Moich kolekcjach”.")).toBeVisible();
    expect(await savedCount(email)).toBe(1);

    // A second entry (reload, the old address again) does not save a second time.
    await page.goto(`/collections/${DEMO_SLUG}?zapisz=1`);
    await expect(page.getByRole("button", { name: "Usuń z zapisanych" })).toBeVisible();
    expect(await savedCount(email)).toBe(1);
  });
});
