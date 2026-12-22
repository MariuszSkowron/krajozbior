import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";

// Strona „O Krajozbiorze”: gość otwiera ją ze stopki na telefonie i komputerze, bez logowania,
// zdjęcie autora się wczytuje, a strona nie ma naruszeń dostępności (axe) w obu motywach ani
// poziomego przewijania na telefonie.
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

for (const viewport of [
  { name: "telefon", width: 390, height: 844 },
  { name: "komputer", width: 1280, height: 800 },
]) {
  test(`gość otwiera „O Krajozbiorze” ze stopki na ${viewport.name}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();

    await page.goto("/");
    await page.getByRole("contentinfo").getByRole("link", { name: "O Krajozbiorze" }).click();

    await expect(page).toHaveURL(/\/o-krajozbiorze$/);
    await expect(page.getByRole("heading", { level: 1, name: "O Krajozbiorze" })).toBeVisible();

    const photo = page.getByRole("main").getByRole("img", { name: "Mariusz Skowron" });

    // The photo loads lazily, so it must come into view first.
    await photo.scrollIntoViewIfNeeded();
    await expect
      .poll(() => photo.evaluate((element) => (element as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    );
    await context.close();
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`strona „O Krajozbiorze” nie ma naruszeń dostępności (motyw ${theme})`, async ({
    browser,
  }) => {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 844 } });

      await context.addCookies([
        { name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" },
      ]);

      const page = await context.newPage();

      await page.goto("/o-krajozbiorze");
      await expect(page.getByRole("heading", { level: 1, name: "O Krajozbiorze" })).toBeVisible();
      await expectNoAccessibilityViolations(page);
      await context.close();
    }
  });
}
