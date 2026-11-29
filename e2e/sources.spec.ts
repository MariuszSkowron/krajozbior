import { expect, test, type Page } from "@playwright/test";
import axe from "axe-core";

// Podpisy źródeł (PR-B kolekcji): gość otwiera stronę „Źródła danych” ze stopki, bez logowania,
// widzi licencje z odnośnikami, a strona nie ma naruszeń dostępności (axe) w obu motywach.
// Linia źródeł pod opisem miejsca jest sprawdzona w teście renderowania strony miejsca i w teście
// integracyjnym odczytu; konta i miejsca demo nie mają wiersza w źródłach.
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
  test(`gość otwiera „Źródła danych” ze stopki na ${viewport.name}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();

    await page.goto("/");
    await page.getByRole("contentinfo").getByRole("link", { name: "Źródła danych" }).click();

    await expect(page).toHaveURL(/\/zrodla$/);
    await expect(page.getByRole("heading", { level: 1, name: "Źródła danych" })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "CC BY 4.0" })).toHaveAttribute(
      "href",
      "https://creativecommons.org/licenses/by/4.0/",
    );
    await expect(page.getByText("Wydawcy danych nie odpowiadają za aplikację")).toBeVisible();
    await context.close();
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`strona „Źródła danych” nie ma naruszeń dostępności (motyw ${theme})`, async ({
    browser,
  }) => {
    const context = await browser.newContext();

    await context.addCookies([{ name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" }]);

    const page = await context.newPage();

    await page.goto("/zrodla");
    await expect(page.getByRole("heading", { level: 1, name: "Źródła danych" })).toBeVisible();
    await expectNoAccessibilityViolations(page);
    await context.close();
  });
}

// Spis treści dokumentów (regulamin, źródła danych): od 1200 px stoi w pustym pasie po prawej
// stronie kolumny tekstu, a odnośniki przewijają do rozdziału; na telefonie nie ma pasa bocznego.
for (const path of ["/regulamin", "/zrodla"]) {
  test(`spis treści ${path} jest z boku na komputerze i przewija do rozdziału`, async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    await page.goto(path);

    const toc = page.getByRole("navigation", { name: "Spis treści" });
    const title = page.getByRole("heading", { level: 1 });

    await expect(toc).toBeVisible();
    await expect(toc.getByRole("heading", { name: "W tym dokumencie" })).toBeVisible();

    const tocBox = (await toc.boundingBox())!;
    const titleBox = (await title.boundingBox())!;

    expect(tocBox.x).toBeGreaterThan(titleBox.x + 600);

    // At the top of the page the first item is the current one.
    await expect(toc.getByRole("link").first()).toHaveAttribute("aria-current", "location");

    const last = toc.getByRole("link").last();
    const target = (await last.getAttribute("href"))!.slice(1);

    await last.click();
    await expect(page).toHaveURL(new RegExp(`#${target}$`));
    await expect
      .poll(async () => (await page.locator(`[id="${target}"]`).boundingBox())!.y)
      .toBeLessThan(900);
    expect((await page.locator(`[id="${target}"]`).boundingBox())!.y).toBeGreaterThanOrEqual(0);
    await expect(last).toHaveAttribute("aria-current", "location");

    // Spis jest przyklejony: po przewinięciu nadal widać go w oknie.
    await expect(toc).toBeInViewport();
    await context.close();
  });

  test(`spis treści ${path} na telefonie nie stoi z boku`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();

    await page.goto(path);

    const tocBox = (await page.getByRole("navigation", { name: "Spis treści" }).boundingBox())!;

    expect(tocBox.x + tocBox.width).toBeLessThanOrEqual(390);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await context.close();
  });

  for (const theme of ["light", "dark"] as const) {
    test(`spis treści ${path} nie ma naruszeń dostępności na komputerze i telefonie (motyw ${theme})`, async ({
      browser,
    }) => {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({ viewport: { width, height: 900 } });

        await context.addCookies([
          { name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" },
        ]);

        const page = await context.newPage();

        await page.goto(path);
        await expect(page.getByRole("navigation", { name: "Spis treści" })).toBeVisible();
        await expectNoAccessibilityViolations(page);
        await context.close();
      }
    });
  }
}

// Układ stron dokumentów na szerokich ekranach: pozycje liczone względem obszaru treści (`main`),
// nie okna. Tekst zaczyna się tam, gdzie na innych stronach (przy lewej krawędzi obszaru treści
// albo ramy 90 rem), a artykuł wychodzi poza ramę aż do prawej krawędzi `main`; spis stoi przy
// niej (18 rem przy 1280 px, szerszy na dużych ekranach, nie więcej niż 28 rem). Spis przewija się
// wewnętrznie tylko wtedy, gdy jest wyższy niż okno.
for (const path of ["/regulamin", "/zrodla"]) {
  for (const width of [1280, 1440, 1920]) {
    test(`tekst ${path} zajmuje całą szerokość, a spis stoi przy prawej krawędzi przy ${width} px`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport: { width, height: 1080 } });
      const page = await context.newPage();

      await page.goto(path);

      const toc = page.getByRole("navigation", { name: "Spis treści" });

      await expect(toc).toBeVisible();

      const tocBox = (await toc.boundingBox())!;
      const titleBox = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
      const article = page.locator("article").first();
      const articleBox = (await article.boundingBox())!;
      const mainBox = (await page.getByRole("main").boundingBox())!;
      const padding = await article.evaluate((element) => {
        const style = getComputedStyle(element);

        return { left: parseFloat(style.paddingLeft), right: parseFloat(style.paddingRight) };
      });
      const rem = 16;

      // Lewa krawędź tekstu: lewa krawędź obszaru treści (albo ramy 90 rem na bardzo szerokim
      // ekranie) plus margines boczny strony.
      const frameLeft = mainBox.x + Math.max(0, (mainBox.width - 90 * rem) / 2);

      expect(Math.abs(articleBox.x - frameLeft)).toBeLessThanOrEqual(2);
      expect(Math.abs(titleBox.x - (frameLeft + padding.left))).toBeLessThanOrEqual(2);

      // Prawa krawędź spisu: prawa krawędź `main` minus ten sam margines boczny.
      expect(
        Math.abs(tocBox.x + tocBox.width - (mainBox.x + mainBox.width - padding.right)),
      ).toBeLessThanOrEqual(2);

      // Szerokość spisu: co najmniej 14 rem; przy 1920 px szerszy niż 18 rem, nigdy ponad 28 rem.
      expect(tocBox.width).toBeGreaterThanOrEqual(14 * rem);
      expect(tocBox.width).toBeLessThanOrEqual(28 * rem + 1);

      if (width === 1920) {
        expect(tocBox.width).toBeGreaterThan(18 * rem + 8);
      }

      // Kolumna tekstu jest szersza niż dawne 40 rem (przy 1920 px).
      if (width === 1920) {
        const textWidth = await page
          .locator("article h2")
          .filter({ hasNotText: "W tym dokumencie" })
          .first()
          .evaluate((heading) => heading.parentElement!.getBoundingClientRect().width);

        expect(textWidth).toBeGreaterThan(40 * rem);
      }

      // Spis przewija się wewnętrznie tylko wtedy, gdy jest wyższy niż okno.
      const scroll = await toc.evaluate((element) => ({
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }));

      if (scroll.scrollHeight <= 1080 - 2 * 24) {
        expect(scroll.scrollHeight).toBeLessThanOrEqual(scroll.clientHeight);
      }

      await context.close();
    });
  }
}
