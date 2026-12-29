import { expect, test, type Browser, type Page } from "@playwright/test";
import axe from "axe-core";

import { waitForHydration } from "../tests/support/e2e-hydration";

// E3-2a: powłoka i nawigacja. Dolny pasek zalogowanego odkrywcy na telefonie (5 pozycji,
// aria-current, cele dotykowe 44 × 44 px, fokus niezasłonięty przez pasek), menu boczne
// na komputerze oraz menu i komunikat panelu kuratora. Logowanie kontami demo wymaga
// zmigrowanej i zasianej bazy jak w innych specach; bez niej te testy są pomijane.
const password = process.env.DEMO_ACCOUNT_PASSWORD;

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };
const NAV = 'nav[aria-label="Główna"]';

async function expectNoViolations(page: Page) {
  // Kontrast liczymy po zakończeniu animacji wejścia strony i przejść menu.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))),
  );
  await page.waitForTimeout(400);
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
const emailOf = (name: string) => `${name}@demo.krajozbior.local`;

const COLLECTION = "demo-mosty-i-zamki-nad-wisla";

// Menu zalogowanego odkrywcy zaznacza „Moje kolekcje” tylko na kolekcji zapisanej i na miejscu
// otwartym z takiej kolekcji; na niezapisanej i na miejscu bez kontekstu nie zaznacza nic.
// Zapis, który test zmienił, na końcu wraca do stanu wyjściowego.
async function expectCollectionMenuFollowsSave(page: Page) {
  const current = page.locator(NAV).locator('a[aria-current="page"]');
  const remove = page.getByRole("button", { name: "Usuń z zapisanych" });
  const save = page.getByRole("button", { name: "Zapisuję kolekcję" });

  await page.goto(`/collections/${COLLECTION}`);
  await waitForHydration(page);

  const wasSaved = await remove.isVisible();

  if (wasSaved) {
    await remove.click();
  }

  await expect(save).toBeVisible();
  await expect(current).toHaveCount(0);

  const placeHref = await page
    .getByRole("main")
    .locator('a[href^="/places/"]')
    .first()
    .getAttribute("href");
  const placePath = placeHref?.split("?")[0] ?? "/places/none";

  // Miejsce z kolekcji niezapisanej, z kontekstem i bez niego: nic nie jest zaznaczone.
  await page.goto(`${placePath}?kolekcja=${COLLECTION}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(current).toHaveCount(0);

  await page.goto(`/collections/${COLLECTION}`);
  await waitForHydration(page);
  await save.click();
  await expect(remove).toBeVisible();
  await expect(current).toHaveCount(1);
  await expect(current).toHaveText("Moje kolekcje");

  await page.goto(`${placePath}?kolekcja=${COLLECTION}`);
  await expect(current).toHaveText("Moje kolekcje");
  await expect(current).toHaveCount(1);

  // Bez wskazanej kolekcji strona miejsca nie jest w żadnej z pozycji menu.
  await page.goto(placePath);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(current).toHaveCount(0);

  if (!wasSaved) {
    await page.goto(`/collections/${COLLECTION}`);
    await waitForHydration(page);
    await remove.click();
    await expect(save).toBeVisible();
  }
}

async function signedInPage(
  browser: Browser,
  name: string,
  viewport: { width: number; height: number },
  theme: "dark" | "light" = "dark",
): Promise<Page> {
  const context = await browser.newContext({ viewport });
  await context.addCookies([{ name: "krajozbior-theme", value: theme, url: "http://127.0.0.1" }]);
  const page = await context.newPage();

  await page.goto("/login?haslo=1");

  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(emailOf(name));
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  await expect(page).toHaveURL(
    name.startsWith("curator") ? /\/curator$/ : /^https?:\/\/[^/]+\/(my)?$/,
  );

  return page;
}

test.describe("gość", () => {
  test("nie ma głównej nawigacji, tylko nagłówek z aktualnościami i logowaniem", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: PHONE });
    const page = await context.newPage();
    await page.goto("/");

    await expect(page.locator(NAV)).toHaveCount(0);
    await expect(page.getByRole("banner").getByRole("link", { name: "Zaloguj się" })).toBeVisible();
    await expect(page.getByRole("banner").getByRole("link", { name: "Aktualności" })).toBeVisible();
    await context.close();
  });

  for (const width of [360, 375, 390]) {
    test(`nagłówek gościa mieści się w jednym rzędzie przy ${width} px, cele dotyku mają co najmniej 44 px`, async ({
      browser,
    }) => {
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await context.newPage();

      await page.goto("/");
      await waitForHydration(page);

      const header = page.getByRole("banner");
      const items = [
        header.getByRole("link", { name: "Krajozbiór" }),
        header.getByRole("button", { name: /motyw/i }),
        header.getByRole("link", { name: "Kolekcje" }),
        header.getByRole("link", { name: "Aktualności" }),
        header.getByRole("link", { name: "Zaloguj się" }),
      ];
      const boxes = [];

      for (const item of items) {
        await expect(item).toBeVisible();
        boxes.push((await item.boundingBox())!);
      }

      const tops = boxes.map((box) => box.y);

      // Jeden rząd: wszystkie cztery elementy zaczynają się na tej samej wysokości.
      expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(2);
      expect((await header.boundingBox())!.height).toBeLessThan(70);
      for (const box of boxes) {
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
        // Odstęp od krawędzi ekranu: co najmniej 8 px z każdej strony.
        expect(box.x).toBeGreaterThanOrEqual(8);
        expect(box.x + box.width).toBeLessThanOrEqual(width - 8);
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await context.close();
    });
  }
});

test.describe("dolny pasek na telefonie", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test("ma 5 pozycji, bieżąca ma aria-current, cele mają co najmniej 44 × 44 px", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, "user", PHONE);
    const nav = page.locator(NAV);

    await expect(nav.getByRole("link")).toHaveText([
      "Start",
      "Moje kolekcje",
      "Chcę zobaczyć",
      "Profil",
      "Aktualności",
    ]);

    // Pasek jest przypięty do dolnej krawędzi i ma półprzezroczyste tło z rozmyciem.
    const bar = await nav.evaluate((element) => {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return {
        position: style.position,
        backdrop: style.backdropFilter,
        bottom: box.bottom,
        height: box.height,
        viewport: window.innerHeight,
      };
    });
    expect(bar.position).toBe("fixed");
    expect(bar.backdrop).toContain("blur");
    expect(bar.bottom).toBe(bar.viewport);
    expect(bar.height).toBeGreaterThanOrEqual(50);

    for (const [path, name] of [
      ["/my", "Profil"],
      ["/my/collections", "Moje kolekcje"],
      ["/my/want-to-see", "Chcę zobaczyć"],
    ] as const) {
      await page.goto(path);
      const current = nav.locator('a[aria-current="page"]');
      await expect(current).toHaveCount(1);
      await expect(current).toHaveText(name);
    }

    for (const link of await nav.getByRole("link").all()) {
      const box = await link.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }

    // Aktywny napis ma kolor strong (D-23), nie akcent; akcentem jest ikona.
    const colors = await page.evaluate(() => {
      const link = document.querySelector('nav a[aria-current="page"]')!;
      const probe = document.createElement("span");
      probe.style.color = "var(--color-text-strong)";
      document.body.append(probe);
      const strong = getComputedStyle(probe).color;
      probe.remove();
      return { label: getComputedStyle(link).color, strong };
    });
    expect(colors.label).toBe(colors.strong);
    await page.context().close();
  });

  test("na kolekcji niezapisanej menu nie zaznacza nic, na zapisanej „Moje kolekcje”", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, "user", PHONE);

    await expectCollectionMenuFollowsSave(page);
    await page.context().close();
  });

  test("przy tekście powiększonym do 200% rezerwa pod pasek nadąża za jego wysokością", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, "user", { width: 320, height: 640 });
    await page.addStyleTag({ content: "html { font-size: 200%; }" });

    for (const path of ["/my/collections", "/my/want-to-see"]) {
      await page.goto(path);
      await page.addStyleTag({ content: "html { font-size: 200%; }" });
      await waitForHydration(page);

      // Etykieta zawija się i pasek rośnie ponad 50 px; treść i przewijanie do fokusu muszą
      // zostawiać pod spodem co najmniej tyle miejsca, ile zajmuje pasek.
      const sizes = await page.evaluate((navSelector) => {
        const bar = document.querySelector(navSelector)!.getBoundingClientRect().height;
        return {
          bar,
          scroll: Number.parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom),
          padding: Number.parseFloat(
            getComputedStyle(document.querySelector("main")!).paddingBottom,
          ),
        };
      }, NAV);
      expect(sizes.bar, `${path}: pasek powinien urosnąć ponad 50 px`).toBeGreaterThan(50);
      expect(sizes.scroll, `${path}: scroll-padding-bottom`).toBeGreaterThanOrEqual(sizes.bar);
      expect(sizes.padding, `${path}: padding-bottom treści`).toBeGreaterThanOrEqual(sizes.bar);

      // Ostatni element treści po przewinięciu do końca stoi nad paskiem.
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const gap = await page.evaluate((navSelector) => {
        const barTop = document.querySelector(navSelector)!.getBoundingClientRect().top;
        const main = document.querySelector("main")!;
        const last = [...main.querySelectorAll("*")]
          .map((element) => element.getBoundingClientRect())
          .filter((box) => box.height > 0)
          .reduce((max, box) => Math.max(max, box.bottom), 0);
        return barTop - last;
      }, NAV);
      expect(gap, `${path}: treść schowana pod paskiem`).toBeGreaterThanOrEqual(0);
    }
    await page.context().close();
  });

  for (const theme of ["dark", "light"] as const) {
    test(`fokus nie jest zasłonięty przez dolny pasek (motyw ${theme})`, async ({ browser }) => {
      const page = await signedInPage(browser, "user", PHONE, theme);

      for (const path of ["/my/collections", "/my/want-to-see"]) {
        await page.goto(path);
        await waitForHydration(page);
        // Strony „Moje kolekcje” i „Chcę zobaczyć” najpierw pokazują szkielet (loading.tsx) bez
        // elementów z fokusem; hydratacja <main> kończy się już na nim. Czekamy na prawdziwą treść.
        await page
          .locator("main a[href], main button, main input, main select, main textarea")
          .first()
          .waitFor();
        // Odstęp przed treścią ustawia pierwszy element z fokusem tuż nad dolną krawędzią
        // ekranu, czyli pod paskiem, ale w całości w oknie przeglądarki. Przeglądarka przewija
        // do fokusu tylko element, który uważa za niewidoczny; bez scroll-padding-bottom
        // pierwszy element zostałby pod paskiem.
        await page.evaluate(() => {
          const first = document.querySelector<HTMLElement>(
            "main a[href], main button, main input, main select, main textarea",
          )!;
          const box = first.getBoundingClientRect();
          const spacer = document.createElement("div");
          spacer.style.height = `${window.innerHeight - box.height - 2 - box.top}px`;
          document.querySelector("main")!.prepend(spacer);
        });

        let checked = 0;
        for (let i = 0; i < 40; i += 1) {
          await page.keyboard.press("Tab");
          const state = await page.evaluate((navSelector) => {
            const element = document.activeElement as HTMLElement;
            const box = element.getBoundingClientRect();
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2,
            );
            return {
              inMain: element.closest("main") !== null,
              covered: !(hit === element || element.contains(hit)),
              aboveBar:
                box.bottom <= document.querySelector(navSelector)!.getBoundingClientRect().top,
            };
          }, NAV);

          if (state.inMain) {
            checked += 1;
            expect(state.covered, `${path}, Tab ${i + 1}: element zasłonięty`).toBe(false);
            expect(state.aboveBar, `${path}, Tab ${i + 1}: element pod paskiem`).toBe(true);
          }
        }
        expect(checked, `${path}: w treści powinien być element z fokusem`).toBeGreaterThan(0);
      }
      await page.context().close();
    });
  }
});

test.describe("menu boczne na komputerze", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  const widthOf = (page: Page) =>
    page.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().width, NAV);

  for (const viewport of [
    { width: 1024, height: 800 },
    { width: 1440, height: 900 },
  ]) {
    for (const theme of ["dark", "light"] as const) {
      test(`menu jest domyślnie zwinięte do ikon, podpisy po fokusie, rozwijanie przyciskiem, bez zapamiętania (${viewport.width} px, motyw ${theme})`, async ({
        browser,
      }) => {
        const page = await signedInPage(browser, "user", viewport, theme);
        await page.goto("/my/collections");
        await waitForHydration(page);
        const nav = page.locator(NAV);
        const toggle = nav.getByRole("button", { name: "Rozwiń menu" });

        await expect(toggle).toHaveAttribute("aria-expanded", "false");
        await expect(toggle).toHaveAttribute("aria-controls", "main-nav-list");
        expect(await widthOf(page)).toBe(88);
        // Nazwy dostępne zostają, aktywna pozycja ma aria-current i kropkę.
        for (const name of ["Start", "Moje kolekcje", "Chcę zobaczyć", "Profil", "Aktualności"]) {
          await expect(nav.getByRole("link", { name })).toBeVisible();
        }
        await expect(nav.locator('a[aria-current="page"]')).toHaveText("Moje kolekcje");
        await expect(nav.locator('a[aria-current="page"] span[aria-hidden="true"]')).toBeVisible();

        // Treść zajmuje zwolnione miejsce.
        const collapsedMainWidth = await page.evaluate(
          () => document.querySelector("main")!.getBoundingClientRect().width,
        );

        // Podpis pojawia się na fokusie klawiatury.
        const profile = nav.getByRole("link", { name: "Profil" });
        await profile.focus();
        await expect(profile.locator("span").last()).toBeVisible();
        const labelBox = await profile.locator("span").last().boundingBox();
        expect(labelBox!.width).toBeGreaterThan(20);
        await page.locator("main").focus();

        await expectNoViolations(page);

        await toggle.click();
        const expanded = nav.getByRole("button", { name: "Zwiń menu" });
        await expect(expanded).toHaveAttribute("aria-expanded", "true");
        expect(await widthOf(page)).toBe(272);
        const expandedMainWidth = await page.evaluate(
          () => document.querySelector("main")!.getBoundingClientRect().width,
        );
        expect(expandedMainWidth).toBeLessThan(collapsedMainWidth);
        await expectNoViolations(page);

        // Bez zapamiętania: po przeładowaniu znów zwinięte, brak ciasteczka i localStorage.
        await page.reload();
        await waitForHydration(page);
        expect(await widthOf(page)).toBe(88);
        const cookies = await page.context().cookies();
        expect(cookies.map((c) => c.name).filter((n) => /nav|menu/i.test(n))).toEqual([]);
        expect(await page.evaluate(() => window.localStorage.length)).toBe(0);
        await page.context().close();
      });
    }
  }

  test("menu boczne: kolekcja niezapisana bez zaznaczenia, zapisana z „Moje kolekcje”", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, "user", DESKTOP);

    await expectCollectionMenuFollowsSave(page);
    await page.context().close();
  });

  test("menu stoi obok treści, ma 5 pozycji po 46 px i bieżącą z aria-current", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, "user", DESKTOP);
    await page.goto("/my/collections");
    await waitForHydration(page);
    const nav = page.locator(NAV);

    await nav.getByRole("button", { name: "Rozwiń menu" }).click();
    await expect(nav.getByRole("link")).toHaveCount(5);
    await expect(nav.locator('a[aria-current="page"]')).toHaveText("Moje kolekcje");

    const layout = await page.evaluate((navSelector) => {
      const navBox = document.querySelector(navSelector)!.getBoundingClientRect();
      const mainBox = document.querySelector("main")!.getBoundingClientRect();
      return {
        width: navBox.width,
        position: getComputedStyle(document.querySelector(navSelector)!).position,
        mainLeft: mainBox.left,
        navRight: navBox.right,
      };
    }, NAV);
    expect(layout.width).toBe(272);
    expect(layout.position).not.toBe("fixed");
    expect(layout.mainLeft).toBeGreaterThanOrEqual(layout.navRight);

    // Górny odstęp treści: 32 px od góry <main> do nagłówka strony (spec 5.6).
    await expect(page.getByRole("heading", { level: 1, name: "Moje kolekcje" })).toBeVisible();
    const top = await page.evaluate(
      () =>
        document.querySelector("main h1")!.getBoundingClientRect().top -
        document.querySelector("main")!.getBoundingClientRect().top,
    );
    expect(top).toBeGreaterThanOrEqual(32);

    for (const link of await nav.getByRole("link").all()) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(46);
    }
    await page.context().close();
  });
});

test.describe("panel kuratora", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test("na komputerze ma własne menu z odznaką Kurator, a menu powłoki ustępuje", async ({
    browser,
  }) => {
    const page = await signedInPage(browser, "curator-a", DESKTOP);
    await page.goto("/curator");

    const menu = page.getByRole("navigation", { name: "Panel kuratora" });
    await expect(menu).toBeVisible();
    await expect(menu.getByText("Kurator", { exact: true })).toBeVisible();
    await expect(menu.getByRole("link", { name: "Profil" })).toHaveAttribute("href", "/my");
    // Bieżąca pozycja menu panelu: jedna, z aria-current="page" na liście kolekcji.
    await expect(menu.locator("[aria-current]")).toHaveCount(1);
    await expect(menu.getByRole("link", { name: "Kolekcje" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.locator(NAV)).toBeHidden();
    await page.context().close();
  });

  test("na telefonie pokazuje komunikat o komputerze zamiast panelu", async ({ browser }) => {
    const page = await signedInPage(browser, "curator-a", PHONE);
    await page.goto("/curator");

    await expect(page.getByRole("note")).toContainText("Panel kuratora otworzysz na komputerze");
    await expect(
      page.getByRole("note").getByRole("link", { name: "Przejdź do profilu" }),
    ).toHaveAttribute("href", "/my");
    await expect(page.getByRole("navigation", { name: "Panel kuratora" })).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Twoje kolekcje" })).toBeHidden();
    // Dolny pasek zostaje, żeby dało się wyjść z panelu.
    await expect(page.locator(NAV)).toBeVisible();
    await page.context().close();
  });
});

// Paczka N (K-12…K-16): nagłówek konta z imieniem albo „Profil”, etykieta kuratora na komputerze,
// „Wyloguj” jako akcja drugorzędna i nagłówek w jednym wierszu.
test.describe("nagłówek konta", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  const oneRow = async (page: Page) => {
    const tops = await page
      .getByRole("banner")
      .locator("a, button")
      .evaluateAll((elements) =>
        elements
          .filter((element) => element.getBoundingClientRect().width > 0)
          .map((element) => Math.round(element.getBoundingClientRect().top / 10)),
      );

    expect(new Set(tops).size).toBe(1);
  };

  test("„Profil” jest raz w polu widzenia (menu), a „Wyloguj” jest na profilu — na telefonie i na komputerze (UX-06)", async ({
    browser,
  }) => {
    for (const viewport of [PHONE, DESKTOP]) {
      const page = await signedInPage(browser, "user", viewport);
      const banner = page.getByRole("banner");

      await expect(banner.getByRole("link", { name: /^Profil/ })).toHaveCount(0);
      // D-54 P20 B: „Wyloguj” w nagłówku tylko na komputerze (na telefonie jest ukryty).
      await expect(banner.getByRole("button", { name: "Wyloguj" })).toHaveCount(
        viewport === DESKTOP ? 1 : 0,
      );
      await expect(banner).not.toContainText("Użytkownik");
      await expect(banner).not.toContainText("Twoja rola");
      await expect(banner.getByRole("link", { name: /^Kurator ·/ })).toHaveCount(0);
      // Jedyny „Profil” w polu widzenia to pozycja menu.
      await expect(page.getByRole("link", { name: "Profil", exact: true })).toHaveCount(1);
      await oneRow(page);

      await page.getByRole("link", { name: "Profil", exact: true }).click();
      await expect(page).toHaveURL(/\/my$/);
      // Wylogowanie jest osiągalne z profilu na telefonie, a na komputerze z nagłówka (ten sam ekran).
      await expect(
        (viewport === DESKTOP ? page.getByRole("banner") : page.getByRole("main")).getByRole(
          "button",
          { name: "Wyloguj" },
        ),
      ).toBeVisible();
      await expect(page.getByRole("button", { name: "Wyloguj" })).toHaveCount(1);
      await page.context().close();
    }
  });

  test("kurator na komputerze widzi „Kurator · organizacja” prowadzące do panelu, na telefonie nie", async ({
    browser,
  }) => {
    const desktop = await signedInPage(browser, "curator-a", DESKTOP);
    const label = desktop.getByRole("banner").getByRole("link", { name: /^Kurator ·/ });

    await expect(label).toBeVisible();
    await expect(label).toHaveAttribute("href", "/curator");
    await oneRow(desktop);
    await desktop.context().close();

    const phone = await signedInPage(browser, "curator-a", PHONE);

    await expect(phone.getByRole("banner").getByRole("link", { name: /^Kurator ·/ })).toBeHidden();
    await expect(phone.getByRole("banner").getByRole("link", { name: /^Profil/ })).toHaveCount(0);
    await oneRow(phone);
    await phone.context().close();
  });

  test("profil kuratora opisuje rolę i prowadzi do panelu", async ({ browser }) => {
    const page = await signedInPage(browser, "curator-a", DESKTOP);

    // Po zalogowaniu kurator ląduje w panelu; profil otwiera się z menu panelu.
    await page.goto("/my");

    const main = page.getByRole("main");

    await expect(main).toContainText("Kurator ·");
    await expect(main.getByRole("link", { name: "Przejdź do panelu kuratora" })).toHaveAttribute(
      "href",
      "/curator",
    );
    await expect(main).not.toContainText("Tu są Twoje wizyty i liczby jako odkrywcy.");
    // Na komputerze dopisek „(na komputerze)” jest ukryty (D-54); „Wyloguj” jest w nagłówku, nie w treści.
    await expect(
      main.getByRole("link", { name: "Przejdź do panelu kuratora" }),
    ).toHaveAccessibleName("Przejdź do panelu kuratora");
    await expect(page.getByRole("banner").getByRole("button", { name: "Wyloguj" })).toBeVisible();
    await expect(main.getByRole("button", { name: "Wyloguj" })).toHaveCount(0);
    // Bez imienia profil mówi „Odkrywca” także kuratorowi (tak obiecują ustawienia).
    await expect(main.getByTestId("profile-name")).toHaveText("Odkrywca");
    await page.context().close();
  });
});
