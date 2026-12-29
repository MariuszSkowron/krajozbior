import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import {
  CURRENT_TERMS_VERSION,
  FIRST_TERMS_EFFECTIVE_DATE,
  FIRST_TERMS_VERSION,
  TERMS_EFFECTIVE_DATE,
} from "../src/features/terms/domain/terms-version";
import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";
import { skipWelcomeScene } from "./welcome-support";

// F-K3: strony prawne, stopka, linki na ekranie logowania, `noindex`
// i ekran „Zanim zaczniesz” (akceptuję / nie akceptuję), z kontrolą dostępności (axe) w obu
// motywach. Konta demo mają akceptację nadaną przed przebiegiem (e2e/global-setup.ts), więc ekran
// akceptacji sprawdzają konta, które ten plik zakłada kodem z e-maila (skrzynka lokalna serwera
// testowego `.data/e2e-email-outbox`, jak w account-deletion.spec.ts). Wymaga zmigrowanej bazy.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const OUTBOX = path.resolve(process.cwd(), ".data", "e2e-email-outbox");

const LEGAL = [
  { path: "/regulamin", title: "Regulamin" },
  { path: "/polityka-prywatnosci", title: "Polityka prywatności" },
  { path: "/zasady", title: "Najważniejsze zasady" },
  {
    path: "/oswiadczenie-o-zdjeciach",
    title: "Oświadczenie o prawach do zdjęcia i licencja (załącznik nr 1)",
  },
  {
    path: "/umowa-powierzenia",
    title: "Umowa powierzenia przetwarzania danych osobowych (załącznik nr 2)",
  },
] as const;

// Each address may ask for three codes in 15 minutes: every test makes its own.
const newAddress = (label: string) =>
  `k3-${label}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}@example.com`;

async function setTheme(page: Page, theme: "dark" | "light") {
  await page
    .context()
    .addCookies([{ name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" }]);
}

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

const outboxFiles = async () =>
  (await readdir(OUTBOX).catch(() => [] as string[])).filter((name) => name.endsWith(".eml"));

// The six digits of the newest message to `email` that was not there before `known`.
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

// Asks for a code on /login, reads it from the outbox and signs in; the first sign-in with an
// address creates the account. It does NOT accept the terms: the tests do that or refuse it.
async function signInWithCode(page: Page, email: string, entry: "login" | "signup" = "login") {
  const known = new Set(await outboxFiles());

  await page.goto(entry === "signup" ? "/login/zaloz-konto" : "/login");
  await page.locator("#code-request-email").fill(email);
  await page.getByRole("button", { name: "Wyślij kod" }).click();
  await expect(page.getByRole("main").getByRole("status")).toContainText("kod jest już w drodze");

  await page.locator("#code-verify-code").fill(await codeFor(email, known));
  await page
    .getByRole("button", { name: entry === "signup" ? "Załóż konto" : "Zaloguj się", exact: true })
    .click();
  await expect(page).not.toHaveURL(/\/login/);
}

async function accountCount(email: string): Promise<number> {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    return (await client.query(`select 1 from auth.users where email = $1`, [email])).rowCount ?? 0;
  } finally {
    await client.end();
  }
}

async function acceptances(email: string): Promise<{ terms_version: string }[]> {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    return (
      await client.query(
        `select t.terms_version from public.terms_acceptance t
           join auth.users u on u.id = t.user_id where u.email = $1`,
        [email],
      )
    ).rows;
  } finally {
    await client.end();
  }
}

// Konto, które przyjęło wcześniejszą wersję regulaminu (1.1): ekran pokazuje wykaz zmian.
async function acceptEarlierVersion(email: string): Promise<void> {
  const client = new Client({
    connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL),
  });

  await client.connect();
  try {
    await client.query(
      `insert into public.terms_acceptance (user_id, terms_version)
         select id, '1.1' from auth.users where email = $1`,
      [email],
    );
  } finally {
    await client.end();
  }
}

const gateHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Zanim zaczniesz" });

test.describe("strony prawne, stopka i pasek", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  for (const viewport of [
    { name: "telefon", width: 390, height: 844 },
    { name: "komputer", width: 1280, height: 800 },
  ]) {
    test(`stopka na ${viewport.name}: cztery odnośniki, każdy otwiera stronę`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();

      await page.goto("/");

      const footer = page.getByRole("contentinfo");

      await expect(footer.getByRole("link", { name: "Polityka prywatności" })).toBeVisible();
      await expect(footer.getByRole("link", { name: "Najważniejsze zasady" })).toBeVisible();
      await expect(footer.getByRole("link", { name: "Kontakt" })).toHaveAttribute(
        "href",
        "mailto:kontakt@krajozbior.pl",
      );

      await expect(footer.getByRole("link", { name: "Zgłoś naruszenie" })).toHaveAttribute(
        "href",
        /^mailto:zgloszenia@krajozbior\.pl\?subject=.+&body=.+/,
      );

      await footer.getByRole("link", { name: "Regulamin" }).click();
      await expect(page).toHaveURL(/\/regulamin$/);
      await expect(page.getByRole("heading", { level: 1, name: "Regulamin" })).toBeVisible();
      await context.close();
    });
  }

  test("ekrany logowania i zakładania konta nie mówią o regulaminie i nie mają pola akceptacji", async ({
    page,
  }) => {
    for (const address of ["/login", "/login/zaloz-konto"]) {
      await page.goto(address);

      // The terms are accepted in the next step, on the screen "Zanim zaczniesz".
      await expect(page.getByRole("main").getByRole("link", { name: "Regulamin" })).toHaveCount(0);
      await expect(page.getByRole("main").getByText(/regulamin/i)).toHaveCount(0);
      // Not telling a new address from a known one: no checkbox on these screens (E11-Q4 A).
      await expect(page.getByRole("checkbox")).toHaveCount(0);
    }
  });

  test("strony prawne są indeksowane, ekran logowania ma noindex; strony kolekcji też nie mają", async ({
    page,
  }) => {
    for (const legal of LEGAL) {
      await page.goto(legal.path);
      await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
    }

    await page.goto("/login");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);

    await page.goto("/");
    await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`strony prawne, motyw ${theme}: nagłówki po kolei i axe bez naruszeń`, async ({
      page,
    }) => {
      await setTheme(page, theme);

      for (const legal of LEGAL) {
        await page.goto(legal.path);
        await expect(page.getByRole("heading", { level: 1, name: legal.title })).toBeVisible();
        await expect(
          page.getByText(
            new RegExp(
              `Wersja (${escapeRegExp(CURRENT_TERMS_VERSION)}|${escapeRegExp(FIRST_TERMS_VERSION)}) — obowiązuje od (${escapeRegExp(FIRST_TERMS_EFFECTIVE_DATE)}|${escapeRegExp(TERMS_EFFECTIVE_DATE)})`,
            ),
          ),
        ).toBeVisible();
        await expectNoAccessibilityViolations(page);
      }
    });
  }
});

test.describe("ekran „Zanim zaczniesz”", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test("nowe konto widzi tylko ten ekran, akceptuje i wchodzi dalej; zapis ma wersję i czas", async ({
    page,
  }) => {
    const email = newAddress("accept");

    await signInWithCode(page, email);

    await expect(gateHeading(page)).toBeVisible();
    // Only the screen and the logout: no main navigation, no explorer pages behind it.
    await expect(page.getByRole("navigation", { name: "Główna" })).toHaveCount(0);
    await expect(page.getByRole("banner").getByRole("button", { name: "Wyloguj" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    expect(await acceptances(email)).toEqual([]);

    await page.goto("/my");
    await expect(gateHeading(page)).toBeVisible();

    // The checkbox is required: the form is not sent without it, and the message is in Polish
    // (not the browser's own bubble), tied to the field (UX-12).
    await page.getByRole("button", { name: "Akceptuję", exact: true }).click();
    await expect(gateHeading(page)).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Zaznacz pole" })).toContainText(
      "Zaznacz pole z akceptacją regulaminu.",
    );
    await expect(page.getByLabel(/Akceptuję regulamin/)).toBeFocused();
    await expect(page.getByLabel(/Akceptuję regulamin/)).toHaveAttribute("aria-invalid", "true");
    expect(await acceptances(email)).toEqual([]);

    await page.getByLabel(/Akceptuję regulamin/).check();
    await page.getByRole("button", { name: "Akceptuję", exact: true }).click();
    // The first acceptance of an account leads through the welcome scene; "Pomiń" returns here.
    await skipWelcomeScene(page);

    await expect(page).toHaveURL(/\/my$/);
    await expect(gateHeading(page)).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1, name: "Profil" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Główna" })).toBeVisible();
    expect(await acceptances(email)).toEqual([{ terms_version: CURRENT_TERMS_VERSION }]);

    // The next visit does not ask again.
    await page.goto("/my/settings");
    await expect(gateHeading(page)).toHaveCount(0);
  });

  test("konto z wcześniejszą akceptacją widzi wykaz zmian w 1.2, nowe konto nie", async ({
    page,
  }) => {
    const changes = page.getByText("Co się zmienia w regulaminie");
    const email = newAddress("changes");

    await signInWithCode(page, email);
    await expect(gateHeading(page)).toBeVisible();
    await expect(changes).toHaveCount(0);

    await acceptEarlierVersion(email);
    await page.goto("/my");
    await expect(gateHeading(page)).toBeVisible();
    await expect(changes).toBeVisible();
    await expect(page.getByText("Karta legendarna to pamiątka")).toBeVisible();
    await expect(page.getByRole("button", { name: "Nie akceptuję — wyloguj" })).toBeVisible();
    await expectNoAccessibilityViolations(page);

    await page.getByRole("link", { name: "pełny tekst" }).click();
    await expect(page).toHaveURL(/\/regulamin$/);
    await page.getByRole("link", { name: "Poprzednie wersje" }).click();
    await page.getByRole("link", { name: /Wersja 1\.1 z dnia/ }).click();
    await expect(page).toHaveURL(/\/regulamin\/1\.1$/);
    await expect(page.getByRole("heading", { level: 1, name: "Regulamin" })).toBeVisible();
    await expect(gateHeading(page)).toHaveCount(0);
    await expectNoAccessibilityViolations(page);
  });

  test("po „Zaloguj się” z nowym adresem ekran wyjaśnia, że założono konto; po „Załóż konto” nie", async ({
    page,
  }) => {
    const notice = page.getByText("Założyliśmy nowe konto dla tego adresu.");

    await signInWithCode(page, newAddress("first-login"), "login");
    await expect(gateHeading(page)).toBeVisible();
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(
      "Masz konto na innym adresie? Wyloguj się i zaloguj tamtym adresem.",
    );

    // The explanation does not stay in the address after the acceptance.
    await page.getByLabel(/Akceptuję regulamin/).check();
    await page.getByRole("button", { name: "Akceptuję", exact: true }).click();
    await skipWelcomeScene(page);
    await expect(gateHeading(page)).toHaveCount(0);
    expect(page.url()).not.toContain("wejscie");

    const other = await page.context().browser()!.newContext();
    const signup = await other.newPage();

    await signInWithCode(signup, newAddress("signup"), "signup");
    await expect(gateHeading(signup)).toBeVisible();
    await expect(signup.getByText("Założyliśmy nowe konto dla tego adresu")).toHaveCount(0);
    await other.close();
  });

  test("strony prawne dają się czytać przed akceptacją, a ekran wraca po powrocie", async ({
    page,
  }) => {
    await signInWithCode(page, newAddress("legal"));
    await expect(gateHeading(page)).toBeVisible();

    await page.getByRole("main").getByRole("link", { name: "Regulamin", exact: true }).click();
    await expect(page).toHaveURL(/\/regulamin$/);
    await expect(page.getByRole("heading", { level: 1, name: "Regulamin" })).toBeVisible();
    await expect(gateHeading(page)).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Główna" })).toHaveCount(0);

    await page.goto("/my/collections");
    await expect(gateHeading(page)).toBeVisible();
  });

  // Regression (M1 of the level A review): Next.js does not draw the layout again on a
  // `next/link` navigation, so the application name in the header led from a legal page to
  // the start page without the screen.
  test("nawigacja klienta ze strony prawnej nie omija ekranu", async ({ page }) => {
    await signInWithCode(page, newAddress("client-nav"));
    await page.goto("/regulamin");
    await expect(page.getByRole("heading", { level: 1, name: "Regulamin" })).toBeVisible();

    // A marker on the window survives only a client navigation, not a full page load.
    await page.evaluate(() => {
      (window as unknown as { k3ClientNav?: boolean }).k3ClientNav = true;
    });
    await page.getByRole("banner").getByRole("link", { name: "Krajozbiór" }).click();

    await expect(page).toHaveURL(/\/$/);
    expect(
      await page.evaluate(() => (window as unknown as { k3ClientNav?: boolean }).k3ClientNav),
    ).toBe(true);
    await expect(gateHeading(page)).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Główna" })).toHaveCount(0);
  });

  test("„Nie akceptuję” wylogowuje i od razu usuwa konto; ponowne logowanie zakłada nowe", async ({
    page,
  }) => {
    const email = newAddress("decline");

    await signInWithCode(page, email);
    await expect(gateHeading(page)).toBeVisible();
    expect(await accountCount(email)).toBe(1);

    await page.getByRole("button", { name: "Nie akceptuję — usuń konto" }).click();

    await expect(page).toHaveURL(/\/\?wylogowano=odmowa$/);
    await expect(
      page.getByRole("status").filter({ hasText: "Usunęliśmy konto razem z adresem e-mail." }),
    ).toBeVisible();
    await expect(page.getByRole("banner").getByRole("link", { name: "Zaloguj się" })).toBeVisible();
    expect(await accountCount(email)).toBe(0);
    expect(await acceptances(email)).toEqual([]);

    await signInWithCode(page, email);
    await expect(gateHeading(page)).toBeVisible();
    expect(await accountCount(email)).toBe(1);
  });

  test("odmowa akceptacji bez zaznaczonego pola po stronie serwera wraca na ekran z komunikatem", async ({
    page,
  }) => {
    await signInWithCode(page, newAddress("nobox"));

    // A post without the field (a client that skips the native validation).
    const response = await page.request.post("/api/me/terms-acceptance", {
      form: { returnTo: "/my" },
      maxRedirects: 0,
    });

    expect(response.status()).toBe(303);
    expect(response.headers()["location"]).toBe("/?zgoda=wymagana");

    await page.goto("/?zgoda=wymagana");
    // Next.js adds its own empty route announcer with role=alert, so pick ours by its text.
    await expect(page.getByRole("alert").filter({ hasText: "Zaznacz pole" })).toBeVisible();
  });

  test("gość nie zapisze akceptacji", async ({ request }) => {
    const response = await request.post("/api/me/terms-acceptance", { data: { accepted: true } });

    expect(response.status()).toBe(401);
  });

  for (const width of [360, 390]) {
    test(`ekran akceptacji przy ${width} px nie przesuwa się w bok, a „Wyloguj” mieści się w oknie`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await signInWithCode(page, newAddress(`wide-${width}`));
      await expect(gateHeading(page)).toBeVisible();

      const overflow = await page.evaluate(() => {
        const root = document.documentElement;

        return root.scrollWidth - root.clientWidth;
      });

      expect(overflow).toBe(0);

      const logout = await page
        .getByRole("banner")
        .getByRole("button", { name: "Wyloguj" })
        .boundingBox();

      expect(logout).not.toBeNull();
      expect(logout!.x).toBeGreaterThanOrEqual(0);
      expect(logout!.x + logout!.width).toBeLessThanOrEqual(width);
      expect(logout!.height).toBeGreaterThanOrEqual(44);
    });
  }

  for (const theme of ["dark", "light"] as const) {
    test(`ekran akceptacji, motyw ${theme}: axe bez naruszeń`, async ({ page }) => {
      await setTheme(page, theme);
      await signInWithCode(page, newAddress(`axe-${theme}`));
      await expect(gateHeading(page)).toBeVisible();

      await expectNoAccessibilityViolations(page);
    });
  }
});

// Karta powitalna: pierwsza akceptacja konta prowadzi na scenę odsłonięcia (`/witaj`), potem
// karta leży w Profilu. Testy są tu, bo korzystają z pomocników logowania kodem z tego pliku.
test.describe("karta powitalna", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  const today = new Intl.DateTimeFormat("pl-PL", {
    timeZone: "Europe/Warsaw",
    day: "numeric",
    month: "numeric",
    year: "numeric",
  }).format(new Date());

  async function acceptAsNewAccount(page: Page, label: string) {
    await signInWithCode(page, newAddress(label));
    await expect(gateHeading(page)).toBeVisible();
    await page.getByLabel(/Akceptuję regulamin/).check();
    await page.getByRole("button", { name: "Akceptuję", exact: true }).click();
    await expect(page).toHaveURL(/\/witaj\?dalej=/);
    await waitForHydration(page);
  }

  const veil = (page: Page) =>
    page.getByRole("button", { name: "Odsłoń Krajozbiór (Witaj w Krajozbiorze)", exact: true });
  const card = (page: Page) =>
    page.getByRole("group", { name: "Karta powitalna: Witaj w Krajozbiorze" });

  test("nowe konto: scena, odsłonięcie, karta z datą założenia, „Ruszam w drogę”, karta w Profilu", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await acceptAsNewAccount(page, "welcome");

    await expect(page).toHaveTitle("Witaj — Krajozbiór");
    await expect(page.getByRole("heading", { level: 1, name: "Witaj w Krajozbiorze" })).toHaveCount(
      1,
    );
    await expect(page.getByRole("link", { name: "Pomiń", exact: true })).toBeVisible();

    await veil(page).click();

    await expect(card(page)).toBeFocused();
    await expect(page.getByRole("heading", { name: "Cała Polska przed Tobą" })).toBeVisible();
    await expect(card(page)).toContainText("Witaj w Krajozbiorze");
    await expect(card(page)).toContainText(today);
    await expect(card(page)).toContainText("Powitalna");
    await expect(page.getByRole("link", { name: "Pomiń", exact: true })).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(/legendarn/i);

    await page.getByRole("link", { name: "Ruszam w drogę" }).click();
    await expect(page).not.toHaveURL(/\/witaj/);

    await page.goto("/my");
    const vault = page.getByRole("region", { name: "Skrytka" });

    await expect(
      vault.getByRole("heading", { level: 3, name: "Witaj w Krajozbiorze" }),
    ).toBeVisible();
    await expect(vault).toContainText(today);
    await expect(vault).toContainText("Powitalna");

    // Karta w Skrytce jest linkiem: otwiera scenę, a „Ruszam w drogę” wraca do Profilu.
    const vaultLink = vault.getByRole("link", {
      name: "Obejrzyj kartę powitalną: Witaj w Krajozbiorze",
    });

    await expect(vaultLink).toHaveAttribute("href", "/witaj?dalej=%2Fmy");
    await vaultLink.focus();
    await expect(vaultLink).toBeFocused();
    await vaultLink.click();
    await expect(page).toHaveURL(/\/witaj\?dalej=%2Fmy$/);
    await waitForHydration(page);
    await veil(page).click();
    await page.getByRole("link", { name: "Ruszam w drogę" }).click();
    await expect(page).toHaveURL(/\/my$/);
  });

  test("ograniczony ruch: karta jest od razu odsłonięta, fokus na karcie, Tab na „Ruszam w drogę”", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await acceptAsNewAccount(page, "welcome-reduced");

    await veil(page).click();

    await expect(page.locator("section[data-state='revealed']")).toBeVisible();
    await expect(page.locator("section[data-playing='true']")).toHaveCount(0);
    await expect(card(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Ruszam w drogę" })).toBeFocused();
  });

  test("„Pomiń” prowadzi na stronę, z której konto przyszło, bez odsłaniania karty", async ({
    page,
  }) => {
    await acceptAsNewAccount(page, "welcome-skip");

    await page.getByRole("link", { name: "Pomiń", exact: true }).click();
    await expect(page).not.toHaveURL(/\/witaj/);
  });

  for (const viewport of [
    { width: 360, height: 640 },
    { width: 360, height: 740 },
  ]) {
    for (const theme of ["dark", "light"] as const) {
      test(`„Pomiń” jest w widoku i nad dolnym paskiem, a tło strony jest nocne: ${viewport.width}×${viewport.height}, motyw ${theme}`, async ({
        page,
      }) => {
        await page.setViewportSize(viewport);
        await acceptAsNewAccount(page, `welcome-skip-vis-${theme}`);
        await page.evaluate((value) => {
          document.documentElement.classList.remove("theme-dark", "theme-light");
          document.documentElement.classList.add(`theme-${value}`);
        }, theme);

        const skip = await page.getByRole("link", { name: "Pomiń", exact: true }).boundingBox();
        const bar = await page.locator("nav[aria-label]").last().boundingBox();

        expect(skip).not.toBeNull();
        expect(skip!.y).toBeGreaterThanOrEqual(0);
        expect(skip!.y + skip!.height).toBeLessThanOrEqual(viewport.height);
        if (bar) expect(skip!.y + skip!.height).toBeLessThanOrEqual(bar.y);

        // Strona jest nocna w całości: tło ciała to nocny kolor kanwy także w jasnym motywie.
        const bodyBackground = await page.evaluate(
          () => getComputedStyle(document.body).backgroundColor,
        );
        expect(bodyBackground).toBe("rgb(11, 13, 18)");
      });
    }
  }

  test("gość na /witaj trafia na logowanie i nie widzi karty", async ({ page }) => {
    await page.goto("/witaj?dalej=%2F");

    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText("Witaj w Krajozbiorze")).toHaveCount(0);
  });

  test("adres spoza serwisu w `dalej` nie wyprowadza poza serwis", async ({ page }) => {
    await acceptAsNewAccount(page, "welcome-open-redirect");
    await page.goto("/witaj?dalej=https%3A%2F%2Fevil.example");

    await expect(page.getByRole("link", { name: "Pomiń", exact: true })).toHaveAttribute(
      "href",
      "/",
    );
  });
});
