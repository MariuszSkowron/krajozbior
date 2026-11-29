import { expect, type Page } from "@playwright/test";

// Pierwsza akceptacja regulaminu prowadzi przez scenę powitalną (`/witaj`). Testy, którym
// scena nie jest potrzebna, przechodzą ją odnośnikiem „Pomiń” (zwykły odnośnik, bez odsłaniania
// karty) i trafiają na stronę, z której konto przyszło. Wołaj zaraz po kliknięciu „Akceptuję”
// na nowym koncie. Scenę sprawdza `terms-acceptance.spec.ts`.
export async function skipWelcomeScene(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/witaj\?dalej=/);
  await page.getByRole("link", { name: "Pomiń", exact: true }).click();
  await expect(page).not.toHaveURL(/\/witaj/);
}
