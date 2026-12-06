import { expect, test } from "@playwright/test";

import { waitForHydration } from "../tests/support/e2e-hydration";

// Niewidoczny znak w nazwie kolekcji: serwer odrzuca zapis, a komunikat w ramce błędów i przy polu
// podaje prawdziwą przyczynę (nie „Wpisz nazwę…”, bo nazwa jest wpisana). Wymaga zasianej bazy.
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const HINT =
  "W tekście są niewidoczne znaki, zwykle z kopiowania. Usuń je albo wpisz tekst ręcznie.";

test.describe("hidden character in a curator field", () => {
  test.skip(!password, "needs a seeded database");

  test("names the hidden character as the cause, in the summary and at the field", async ({
    page,
  }) => {
    await page.goto("/login?haslo=1");
    await page.getByText("Logowanie hasłem").click();

    const form = page.locator("form", { has: page.getByLabel("Hasło") });

    await form.getByLabel("E-mail").fill("curator-a@demo.krajozbior.local");
    await form.getByLabel("Hasło").fill(password ?? "");
    await form.getByRole("button", { name: "Zaloguj się" }).click();
    await expect(page).toHaveURL(/\/curator$/);

    await page.getByRole("link", { name: "Nowa kolekcja" }).click();
    await waitForHydration(page);
    await page.getByLabel("Nazwa", { exact: true }).fill("Zamek​ Stary");
    await page.getByRole("button", { name: "Utwórz szkic kolekcji" }).click();

    const summary = page.getByRole("alert").filter({ hasText: "Popraw zaznaczone pola" });

    await expect(summary).toContainText(`Nazwa: ${HINT.charAt(0).toLowerCase()}${HINT.slice(1)}`);
    await expect(summary).not.toContainText("Wpisz nazwę");
    await expect(page.locator("main")).toContainText(HINT);
    await expect(page.locator("main")).not.toContainText("Wpisz nazwę kolekcji");
  });
});
