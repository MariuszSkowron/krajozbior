import { randomUUID } from "node:crypto";

import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import axe from "axe-core";
import { Client } from "pg";

import { parseE2eAdminDatabaseUrl } from "../tests/support/e2e-database-url";
import { waitForHydration } from "../tests/support/e2e-hydration";
import { waitForEntrance } from "./scroll-support";

// D-58 pkt 4 (paczka 6): powody do powrotu na Starcie. Gość widzi „Miejsce dnia”, „Co kryją te
// miejsca” (nowe opisy, docs#129), „Nowe kolekcje” i „Aktualności i wydarzenia” (z demo aktualności seedu); odkrywca z zapisaną kolekcją w toku
// widzi też „Do odkrycia w Twoich kolekcjach”, a z wizytą w niezapisanej kolekcji zachętę do
// zapisu. Stany puste, oba motywy, telefon i komputer, axe. Wymaga zmigrowanej bazy z seedem;
// bez niej spec jest pomijany. Zdjęcie miejsca ma wiersz w bazie bez pliku (adres zdjęcia nie jest
// tu sprawdzany).
const password = process.env.DEMO_ACCOUNT_PASSWORD;
const EXPLORER = "user@demo.krajozbior.local";
const THEME_COOKIE = "krajozbior-theme";

const adminClient = () =>
  new Client({ connectionString: parseE2eAdminDatabaseUrl(process.env.DATABASE_ADMIN_URL) });

type Seeded = { collectionId: string; slug: string; title: string; placeIds: string[] };

let seeded: Seeded | null = null;

async function seed(client: Client): Promise<Seeded> {
  const org = await client.query<{ id: string }>(
    `select id from public.organizations where name = 'Gmina A (demo)'`,
  );
  const organizationId = org.rows[0]!.id;
  const suffix = randomUUID().slice(0, 8);
  const title = `Powody ${suffix}`;
  const slug = `powody-${suffix}`;
  const collection = await client.query<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, summary, region, status)
     values ($1, $2, $3, 'Trzy miejsca do sprawdzenia powodów do powrotu.', 'pomorskie', 'draft')
     returning id`,
    [slug, organizationId, title],
  );
  const collectionId = collection.rows[0]!.id;
  const placeIds: string[] = [];

  for (let index = 0; index < 3; index += 1) {
    const place = await client.query<{ id: string }>(
      `insert into public.places (organization_id, name, address, description, latitude, longitude)
       values ($1, $2, $3, 'Opis miejsca testowego. Drugie zdanie opisu.', 54.1, 18.7) returning id`,
      [organizationId, `Miejsce powodów ${index + 1} ${suffix}`, `Ulica ${index + 1}, Gdańsk`],
    );
    const placeId = place.rows[0]!.id;

    await client.query(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       values ($1, $2, $3, $4)`,
      [collectionId, placeId, organizationId, index + 1],
    );
    placeIds.push(placeId);
  }

  // Two places with a photo and sources of the description: one of them may be the place of the
  // day, which "Co kryją te miejsca" leaves out, so the section still has the other one.
  for (const [index, placeId] of placeIds.slice(0, 2).entries()) {
    await client.query(
      `insert into public.place_photos
         (organization_id, place_id, position, file_state, storage_key, width, height, alt_text,
          source_kind, title, author_text, source_url, license_code, license_url, license_label,
          rights_statement, commons_file)
       values ($1, $2, 1, 'ready', $3, 1600, 1067, 'Zamek testowy', 'commons_import',
               'Zamek testowy', 'Fikcyjny Autor',
               'https://commons.wikimedia.org/wiki/File:Zamek_powody.jpg',
               'cc-by-sa-3.0', 'https://creativecommons.org/licenses/by-sa/3.0/pl/',
               'CC BY-SA 3.0 PL', 'commons-import/1', $4)`,
      [organizationId, placeId, randomUUID(), `Zamek-powody-${index}-${suffix}.jpg`],
    );
    await client.query(
      `update public.places set description_references = '[{"text":"Strona gminy"}]'::jsonb
        where id = $1`,
      [placeId],
    );
  }
  await client.query(
    `update public.collections set status = 'published', first_published_at = now() where id = $1`,
    [collectionId],
  );

  return { collectionId, slug, title, placeIds };
}

async function explorerData(setup: (client: Client, userId: string) => Promise<void>) {
  const client = adminClient();

  await client.connect();
  try {
    const user = await client.query<{ id: string }>(`select id from auth.users where email = $1`, [
      EXPLORER,
    ]);

    await setup(client, user.rows[0]!.id);
  } finally {
    await client.end();
  }
}

const clearExplorer = () =>
  explorerData(async (client, userId) => {
    await client.query(`delete from public.visits where user_id = $1`, [userId]);
    await client.query(`delete from public.saved_collections where user_id = $1`, [userId]);
  });

// Odkrywca z `visited` wizytami w kolekcji testowej; zapisaną kolekcję ma tylko z `save`.
// Kolekcja zapisana jako ostatnia jest na Starcie w banerze i nie powtarza się na liście „Do
// odkrycia w Twoich kolekcjach” (P6). Dlatego z `withBanner` odkrywca zapisał kolekcję testową
// wcześniej, a inną opublikowaną kolekcję później: ta druga jest w banerze, testowa na liście.
const visitOf = (visited: number, save: boolean, withBanner = false) =>
  explorerData(async (client, userId) => {
    if (save) {
      await client.query(
        `insert into public.saved_collections (user_id, collection_id, saved_at)
         values ($1, $2, now() - interval '1 hour')`,
        [userId, seeded!.collectionId],
      );
    }
    if (save && withBanner) {
      await client.query(
        // The banner is the collection with the latest use (the save or the last visit), and the
        // visits of this setup come right after it, so the save is set clearly later.
        `insert into public.saved_collections (user_id, collection_id, saved_at)
         select $1, id, now() + interval '1 hour' from public.collections
          where status = 'published' and id <> $2
          order by id limit 1`,
        [userId, seeded!.collectionId],
      );
    }
    for (const placeId of seeded!.placeIds.slice(0, visited)) {
      await client.query(
        `insert into public.visits (user_id, place_id, kind, date_precision)
         values ($1, $2, 'past', 'unknown')`,
        [userId, placeId],
      );
    }
  });

async function signedInPage(browser: Browser, viewport: { width: number; height: number }) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();

  await page.goto("/login?haslo=1");
  await page.getByText("Logowanie hasłem").click();

  const form = page.locator("form", { has: page.getByLabel("Hasło") });

  await form.getByLabel("E-mail").fill(EXPLORER);
  await form.getByLabel("Hasło").fill(password ?? "");
  await form.getByRole("button", { name: "Zaloguj się" }).click();
  // Every explorer lands on the start page after signing in, not on the profile.
  await expect(page).toHaveURL(/^https?:\/\/[^/]+\/$/);

  return page;
}

async function expectNoAccessibilityViolations(page: Page) {
  await waitForEntrance(page);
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

async function inBothThemes(page: Page, check: () => Promise<void>) {
  for (const theme of ["dark", "light"]) {
    await page
      .context()
      .addCookies([{ name: THEME_COOKIE, value: theme, url: "http://127.0.0.1" }]);
    await page.reload();
    await waitForHydration(page);
    await expect(page.locator("html")).toHaveClass(new RegExp(`theme-${theme}`));
    await check();
  }
}

const overflowOf = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

const region = (page: Page, name: string) => page.getByRole("region", { name });

const SIZES = [
  { name: "390", width: 390, height: 844 },
  { name: "1440", width: 1440, height: 900 },
];

test.describe("home page: reasons to return", () => {
  test.skip(!password, "DEMO_ACCOUNT_PASSWORD and a migrated, seeded database are required");

  test.beforeAll(async () => {
    const client = adminClient();

    await client.connect();
    try {
      seeded = await seed(client);
    } finally {
      await client.end();
    }
  });

  test.afterEach(clearExplorer);

  test.afterAll(async () => {
    if (seeded === null) {
      return;
    }

    const client = adminClient();

    await client.connect();
    try {
      await client.query("delete from public.place_photos where place_id = any($1::uuid[])", [
        seeded.placeIds,
      ]);
      await client.query("delete from public.collection_places where collection_id = $1", [
        seeded.collectionId,
      ]);
      await client.query("delete from public.collections where id = $1", [seeded.collectionId]);
      await client.query("delete from public.places where id = any($1::uuid[])", [seeded.placeIds]);
    } finally {
      await client.end();
    }
  });

  for (const size of [...SIZES, { name: "320", width: 320, height: 640 }]) {
    test(`a guest sees the place of the day, the new descriptions, the new collections and the news at ${size.name}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.goto("/");
      await waitForHydration(page);

      const day = region(page, "Miejsce dnia");

      await expect(day).toBeVisible();
      await expect(day.getByRole("link", { name: "Zobacz miejsce" })).toHaveAttribute(
        "href",
        /^\/places\/[0-9a-f-]{36}$/,
      );
      await expect(day.getByText(/^z kolekcji /)).toBeVisible();

      const described = region(page, "Co kryją te miejsca");

      // The heading takes one line at normal text, also at 320 px.
      expect(
        await described.getByRole("heading", { level: 2 }).evaluate((heading) => {
          const text = document.createRange();

          text.selectNodeContents(heading);

          return text.getClientRects().length;
        }),
      ).toBe(1);

      await expect(
        described.getByRole("link", { name: /^Miejsce powodów [12] / }).first(),
      ).toHaveAttribute("href", /^\/places\/[0-9a-f-]{36}$/);
      await expect(described.getByText("Opis miejsca testowego.").first()).toBeVisible();
      await expect(described.getByText(/^z kolekcji /).first()).toBeVisible();
      expect(await described.getByRole("listitem").count()).toBeLessThanOrEqual(3);
      // Below "Miejsce dnia", and without the place shown there.
      expect((await described.boundingBox())!.y).toBeGreaterThan((await day.boundingBox())!.y);
      await expect(
        described.locator(
          `a[href="${await day.getByRole("link", { name: "Zobacz miejsce" }).getAttribute("href")}"]`,
        ),
      ).toHaveCount(0);

      const fresh = region(page, "Nowe kolekcje");

      await expect(fresh.getByRole("link", { name: seeded!.title })).toHaveAttribute(
        "href",
        `/collections/${seeded!.slug}`,
      );
      await expect(fresh.getByText(/dodana \d{2}\.\d{2} · 3 miejsca · /).first()).toBeVisible();
      // No link to "all new collections": there is no such view yet (search sorts by title).
      await expect(fresh.getByRole("link", { name: "Wszystkie nowe kolekcje" })).toHaveCount(0);

      const news = region(page, "Aktualności i wydarzenia");

      await expect(news).toBeVisible();
      await expect(news.getByRole("link", { name: "Wszystkie aktualności" })).toHaveAttribute(
        "href",
        "/news",
      );
      expect(await news.getByRole("listitem").count()).toBeLessThanOrEqual(3);

      // The personal sections are not for a guest.
      await expect(
        page.getByRole("heading", { name: "Do odkrycia w Twoich kolekcjach" }),
      ).toHaveCount(0);
      await expect(
        page.getByRole("heading", { name: "Masz już miejsca z tej kolekcji" }),
      ).toHaveCount(0);

      expect(await overflowOf(page)).toBeLessThanOrEqual(0);
      await inBothThemes(page, () => expectNoAccessibilityViolations(page));
    });
  }

  // The lists of places and of news share the row with a photo. A news post about the place with a
  // photo and a long church name make both rows as tight as they get; the data is put back after.
  async function withLongNamesAndNews(check: (name: RegExp, slug: string) => Promise<void>) {
    const client = adminClient();
    const suffix = randomUUID().slice(0, 8);
    const longName = `Kościół pw. Wniebowzięcia Najświętszej Maryi Panny i św. Stanisława Kostki ${suffix}`;
    const slug = `powody-wpis-${suffix}`;
    const photographed = seeded!.placeIds.slice(0, 2);

    await client.connect();
    try {
      const names = await client.query<{ id: string; name: string }>(
        `select id, name from public.places where id = any($1::uuid[])`,
        [photographed],
      );

      try {
        await client.query(`update public.places set name = $2 where id = any($1::uuid[])`, [
          photographed,
          longName,
        ]);
        await client.query(
          `insert into public.news_posts
             (organization_id, slug, kind, title, lead, body, place_id, collection_id, status)
           select organization_id, $1, 'guide', $2, 'Krótki tekst wpisu.', 'Treść wpisu.', $3, id,
                  'published'
             from public.collections where id = $4`,
          [slug, longName, photographed[0], seeded!.collectionId],
        );
        await check(new RegExp(suffix), slug);
      } finally {
        await client.query(`delete from public.news_posts where slug = $1`, [slug]);
        for (const place of names.rows) {
          await client.query(`update public.places set name = $2 where id = $1`, [
            place.id,
            place.name,
          ]);
        }
      }
    } finally {
      await client.end();
    }
  }

  const rowWithPhoto = (page: Page, section: string, name: RegExp) => {
    const item = region(page, section)
      .getByRole("listitem")
      .filter({ has: page.getByRole("link", { name }) })
      .first();
    const link = item.getByRole("link", { name });

    return { item, link, photo: item.locator("img").last(), text: link.locator("xpath=..") };
  };

  for (const width of [320, 390]) {
    test(`the rows with a photo fit the screen with text at 200% at ${width}`, async ({ page }) => {
      await withLongNamesAndNews(async (name) => {
        await page.setViewportSize({ width, height: 844 });
        await page.goto("/");
        await waitForHydration(page);
        await page.addStyleTag({ content: "html { font-size: 200%; }" });
        await waitForEntrance(page);

        expect(await overflowOf(page)).toBeLessThanOrEqual(0);

        for (const section of ["Co kryją te miejsca", "Aktualności i wydarzenia"]) {
          const row = rowWithPhoto(page, section, name);
          const item = (await row.item.boundingBox())!;
          const photo = (await row.photo.boundingBox())!;
          const text = (await row.text.boundingBox())!;

          // The photo is above the text, and the text has most of the width of the card.
          expect(text.y, section).toBeGreaterThanOrEqual(photo.y + photo.height);
          expect(text.width / item.width, section).toBeGreaterThan(0.7);
        }
      });
    });
  }

  test("a tap on the photo or the sentence of a row opens the place or the news", async ({
    page,
  }) => {
    await withLongNamesAndNews(async (name, slug) => {
      await page.setViewportSize({ width: 390, height: 844 });

      const open = async (section: string) => {
        await page.goto("/");
        await waitForHydration(page);
        await waitForEntrance(page);

        const row = rowWithPhoto(page, section, name);

        await row.item.evaluate((element) => element.scrollIntoView({ block: "center" }));

        return row;
      };
      const tap = async (target: Locator) => {
        const box = (await target.boundingBox())!;

        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      };

      const place = await open("Co kryją te miejsca");
      const href = (await place.link.getAttribute("href"))!;

      // At normal text the photo stays beside the text.
      const photo = (await place.photo.boundingBox())!;

      expect((await place.text.boundingBox())!.x).toBeGreaterThanOrEqual(photo.x + photo.width);
      // The name of the link is the name of the place alone.
      await expect(place.link).toHaveAccessibleName((await place.link.textContent())!.trim());
      // The link is hit in the corners of the card, so the target is the whole card (44 px or more).
      expect((await place.item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      expect(
        await place.link.evaluate((link) => {
          const card = link.closest("li")!.getBoundingClientRect();

          return [
            [card.left + 8, card.top + 8],
            [card.right - 8, card.bottom - 8],
          ].every(([x, y]) => document.elementFromPoint(x!, y!) === link);
        }),
      ).toBe(true);
      // Keyboard focus is drawn around the whole card.
      await place.link.focus();
      await expect(place.item).toHaveCSS("outline-style", "solid");

      await tap(place.photo);
      await expect(page).toHaveURL(new RegExp(`${href}$`));

      await tap((await open("Co kryją te miejsca")).item.getByText("Opis miejsca testowego."));
      await expect(page).toHaveURL(new RegExp(`${href}$`));

      // The link to the collection stays above the card.
      await tap(
        (await open("Co kryją te miejsca")).item.getByRole("link", { name: seeded!.title }),
      );
      await expect(page).toHaveURL(new RegExp(`/collections/${seeded!.slug}$`));

      await tap((await open("Aktualności i wydarzenia")).photo);
      await expect(page).toHaveURL(new RegExp(`/news/${slug}$`));
    });
  });

  // „Jak to działa” i „Miejsce dnia” u gościa: na komputerze jeden rząd na całą ramę, niżej jedno
  // pod drugim przed kolekcjami. Ze zmienną HOME_SHOTS_DIR zapisuje zrzuty do ręcznego przeglądu.
  for (const width of [390, 1280, 1758]) {
    test(`a guest has the place of the day by „Jak to działa” at ${width}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/");
      await waitForHydration(page);
      await waitForEntrance(page);

      const how = (await region(page, "Jak to działa").boundingBox())!;
      const day = (await region(page, "Miejsce dnia").boundingBox())!;
      const collections = (await page.locator("#do-odkrycia").boundingBox())!;
      // The footer has the same class, so the frame of the page is looked for in `main`.
      const frame = await page.locator("main .content-width-wide").evaluate((element) => {
        const box = element.getBoundingClientRect();
        const style = getComputedStyle(element);

        return {
          left: box.left + parseFloat(style.paddingLeft),
          right: box.right - parseFloat(style.paddingRight),
        };
      });

      expect(day.y + day.height).toBeLessThanOrEqual(collections.y);

      if (width >= 1024) {
        expect(Math.abs(day.y - how.y)).toBeLessThanOrEqual(1);
        expect(how.x).toBeCloseTo(frame.left, 0);
        expect(day.x).toBeGreaterThanOrEqual(how.x + how.width);
        expect(day.x + day.width).toBeCloseTo(frame.right, 0);
      } else {
        expect(day.y).toBeGreaterThanOrEqual(how.y + how.height);
      }

      expect(await overflowOf(page)).toBeLessThanOrEqual(0);

      const shots = process.env.HOME_SHOTS_DIR;

      if (shots !== undefined) {
        // The whole page, cut to the two sections.
        await page.screenshot({
          path: `${shots}/gosc-${width}.png`,
          fullPage: true,
          clip: {
            x: 0,
            y: how.y - 24,
            width,
            height: Math.max(how.y + how.height, day.y + day.height) - how.y + 48,
          },
        });
      }
    });
  }

  test("nothing sticks out of a guest's start page at 320 with doubled text", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto("/");
    await waitForHydration(page);
    await page.addStyleTag({ content: "html { font-size: 200%; }" });
    await waitForEntrance(page);

    await expect(region(page, "Miejsce dnia")).toBeVisible();
    expect(await overflowOf(page)).toBeLessThanOrEqual(0);
  });

  test("the place of the day is the same on every request of the day", async ({ page }) => {
    await page.goto("/");

    const href = () =>
      region(page, "Miejsce dnia")
        .getByRole("link", { name: "Zobacz miejsce" })
        .getAttribute("href");
    const first = await href();

    await page.reload();
    expect(await href()).toBe(first);
  });

  for (const size of SIZES) {
    test(`an explorer with a collection in progress sees the next goal under the banner at ${size.name}`, async ({
      browser,
    }) => {
      await visitOf(1, true, true);

      const page = await signedInPage(browser, size);

      await page.goto("/");
      await waitForHydration(page);

      // The list "Do odkrycia w Twoich kolekcjach" is gone: the banner carries the next goal.
      await expect(
        page.getByRole("heading", { name: "Do odkrycia w Twoich kolekcjach" }),
      ).toHaveCount(0);

      const mine = region(page, "Moje kolekcje");

      // The banner is the first saved collection of the demo account (not always this one), so only
      // the shape of the goal is checked: a named place and a link that opens the visit.
      await expect(mine.getByText(/^Kolejny cel: \S/)).toBeVisible();
      await expect(mine.getByRole("link", { name: "Jestem na miejscu" })).toHaveAttribute(
        "href",
        /^\/places\/[0-9a-f-]{36}\?kolekcja=[a-z0-9-]+&sprawdz=1$/,
      );
      // The collection is saved, so there is no nudge to save it.
      await expect(
        page.getByRole("heading", { name: "Masz już miejsca z tej kolekcji" }),
      ).toHaveCount(0);

      expect(await overflowOf(page)).toBeLessThanOrEqual(0);
      await inBothThemes(page, () => expectNoAccessibilityViolations(page));
      await page.context().close();
    });
  }

  // The next goal with "Jestem na miejscu" is in the first screen (on a phone above the bottom bar,
  // about 64 px).
  for (const size of [
    { name: "1024x768", width: 1024, height: 768, reserved: 0 },
    { name: "1280x800", width: 1280, height: 800, reserved: 0 },
    { name: "1440x900", width: 1440, height: 900, reserved: 0 },
    { name: "360x740", width: 360, height: 740, reserved: 72 },
    { name: "390x844", width: 390, height: 844, reserved: 72 },
  ]) {
    test(`"Jestem na miejscu" is in the first screen at ${size.name}`, async ({ browser }) => {
      await visitOf(1, true, true);

      const page = await signedInPage(browser, size);

      await page.goto("/");
      await waitForHydration(page);
      await waitForEntrance(page);

      const button = region(page, "Moje kolekcje").getByRole("link", { name: "Jestem na miejscu" });
      const box = (await button.boundingBox())!;

      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(size.height - size.reserved);
      // Nothing lies over the button: a tap in its middle reaches it.
      expect(
        await button.evaluate((link) => {
          const { x, y, width, height } = link.getBoundingClientRect();

          return link.contains(document.elementFromPoint(x + width / 2, y + height / 2));
        }),
      ).toBe(true);
      expect(await overflowOf(page)).toBeLessThanOrEqual(0);
      await page.context().close();
    });
  }

  test("'Jestem na miejscu' opens the place with its name and the confirm button in the window at 390", async ({
    browser,
  }) => {
    await visitOf(1, true, true);

    const page = await signedInPage(browser, { width: 390, height: 844 });

    await page.goto("/");
    await waitForHydration(page);
    await region(page, "Moje kolekcje").getByRole("link", { name: "Jestem na miejscu" }).click();
    await expect(page).toHaveURL(/\/places\/[0-9a-f-]{36}\?kolekcja=[a-z0-9-]+$/);

    const name = page.getByRole("heading", { level: 1 });
    // The position is checked at once; this context has no permission, so the button offers a repeat.
    const confirm = page.getByRole("button", { name: "Sprawdź ponownie" });

    await expect(name).toBeInViewport({ ratio: 1 });
    await expect(confirm).toBeInViewport({ ratio: 1 });
    expect((await name.boundingBox())!.y).toBeGreaterThanOrEqual(0);
    await page.context().close();
  });

  test("an explorer who completed every saved collection has no next goal on the banner", async ({
    browser,
  }) => {
    await visitOf(3, true);

    const page = await signedInPage(browser, SIZES[0]!);

    await page.goto("/");

    await expect(region(page, "Moje kolekcje").getByText("Kolejny cel:")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Jestem na miejscu" })).toHaveCount(0);
    await expectNoAccessibilityViolations(page);
    await page.context().close();
  });

  for (const size of SIZES) {
    test(`an explorer with a visit in an unsaved collection is asked to save it at ${size.name}`, async ({
      browser,
    }) => {
      await visitOf(1, false);

      const page = await signedInPage(browser, size);

      await page.goto("/");
      await waitForHydration(page);

      const nudge = region(page, "Masz już miejsca z tej kolekcji");

      await expect(
        nudge.getByText(
          `Z kolekcji „${seeded!.title}” masz już 1 z 3 miejsc. Zapisz ją i zbieraj dalej.`,
        ),
      ).toBeVisible();
      await expect(nudge.getByRole("link", { name: "Zobacz kolekcję" })).toHaveAttribute(
        "href",
        `/collections/${seeded!.slug}`,
      );
      // „Do odkrycia w Twoich kolekcjach” is absent: nothing is saved yet.
      await expect(
        page.getByRole("heading", { name: "Do odkrycia w Twoich kolekcjach" }),
      ).toHaveCount(0);

      expect(await overflowOf(page)).toBeLessThanOrEqual(0);
      await inBothThemes(page, () => expectNoAccessibilityViolations(page));

      await nudge.getByRole("button", { name: "Zapisuję kolekcję" }).click();
      await expect(
        page.getByRole("heading", { name: "Masz już miejsca z tej kolekcji" }),
      ).toHaveCount(0);
      // The collection is saved last now, so it is the one of the banner (P6), with its progress.
      await expect(
        region(page, "Moje kolekcje")
          .getByRole("link", { name: seeded!.title })
          .filter({ hasText: "1/3 odwiedzone" }),
      ).toBeVisible();
      await page.context().close();
    });
  }

  test("a new explorer sees neither the left-over section nor the nudge", async ({ browser }) => {
    const page = await signedInPage(browser, SIZES[0]!);

    await page.goto("/");
    await expect(
      page.getByRole("heading", { name: "Do odkrycia w Twoich kolekcjach" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Masz już miejsca z tej kolekcji" }),
    ).toHaveCount(0);
    // The public reasons stay.
    await expect(region(page, "Nowe kolekcje")).toBeVisible();
    await page.context().close();
  });
});
