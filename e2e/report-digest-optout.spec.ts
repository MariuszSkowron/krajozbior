import { expect, test, type Browser, type Page } from "@playwright/test";
import axe from "axe-core";

// The personal switch of the daily e-mail about new reports, in the panel of the curator
// (/curator/reports). Needs a migrated, seeded database like the other curator specs; without it
// the spec is skipped. Two curators of two organizations: the switch of one does not touch the
// other. The spec puts the switch back on at the end, so the state of the demo accounts is as it
// was.
const password = process.env.DEMO_ACCOUNT_PASSWORD;

const emailOf = (name: string) => `${name}@demo.krajozbior.local`;
const desktop = { width: 1440, height: 900 };

async function signedInPage(browser: Browser, name: string): Promise<Page> {
  const context = await browser.newContext({ viewport: desktop });
  const page = await context.newPage();

  await page.goto("/login?haslo=1");
  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(emailOf(name));
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(/\/curator$/);

  return page;
}

async function expectNoAccessibilityViolations(page: Page) {
  // Wait for the entry animations, so the contrast is measured on the settled colours.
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

test.describe("switch of the daily e-mail about new reports", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test("a curator turns the e-mail off and on for themselves only", async ({ browser }) => {
    const first = await signedInPage(browser, "curator-a");
    const second = await signedInPage(browser, "curator-b");

    try {
      for (const page of [first, second]) {
        await page.goto("/curator/reports");
        await expect(
          page.getByText("Codzienny e-mail o nowych zgłoszeniach: włączony"),
        ).toBeVisible();
        await expect(page.getByRole("button", { name: "Wyłącz" })).toBeVisible();
      }

      await expectNoAccessibilityViolations(first);

      // Off: the state and the button change, and it stays after a reload.
      await first.getByRole("button", { name: "Wyłącz" }).click();
      await expect(
        first.getByText("Codzienny e-mail o nowych zgłoszeniach: wyłączony"),
      ).toBeVisible();
      await expect(first.getByRole("button", { name: "Włącz" })).toBeVisible();
      // The focus moves to the state text, so a screen reader reads the new state.
      await expect(first.locator("#digest-state")).toBeFocused();
      await first.reload();
      await expect(
        first.getByText("Codzienny e-mail o nowych zgłoszeniach: wyłączony"),
      ).toBeVisible();
      await expectNoAccessibilityViolations(first);

      // The other curator (another person, another organization) still has it on.
      await second.reload();
      await expect(
        second.getByText("Codzienny e-mail o nowych zgłoszeniach: włączony"),
      ).toBeVisible();

      // On again.
      await first.getByRole("button", { name: "Włącz" }).click();
      await expect(
        first.getByText("Codzienny e-mail o nowych zgłoszeniach: włączony"),
      ).toBeVisible();
      await first.reload();
      await expect(
        first.getByText("Codzienny e-mail o nowych zgłoszeniach: włączony"),
      ).toBeVisible();
    } finally {
      // Leave the demo account as it was, also when an assertion above failed.
      await first.goto("/curator/reports");
      if (await first.getByRole("button", { name: "Włącz" }).isVisible()) {
        await first.getByRole("button", { name: "Włącz" }).click();
        await expect(
          first.getByText("Codzienny e-mail o nowych zgłoszeniach: włączony"),
        ).toBeVisible();
      }
      await first.context().close();
      await second.context().close();
    }
  });
});
