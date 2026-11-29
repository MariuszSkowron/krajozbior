import { randomInt } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import {
  searchPublicCatalog,
  type SearchOutcome,
} from "@/features/catalog/application/public-search";
import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext } from "@/lib/db/user-context";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// The order of the public search results (trafność): the name beats the address, the start
// of a word beats the middle of one, and the best results come before the limit of 20, in the
// guest context (RLS on). Every test uses its own phrase, so the data of one does not leak
// into another.
let db: ScratchDatabase;
let app: MikroORM;
let orgId = "";
let counter = 0;

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

const deps: CatalogDeps = {
  withUserContext: () => {
    throw new Error("not used");
  },
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository: postgresCatalogRepository,
  random: (max) => randomInt(max),
};

async function collection(
  title: string,
  options: { summary?: string; region?: string; status?: "draft" | "published" } = {},
) {
  counter += 1;

  return (
    await admin$<{ id: string }>(
      `insert into public.collections (slug, organization_id, title, summary, region, status)
       values ($1, $2, $3, $4, $5, $6) returning id`,
      [
        `ranking-${counter}`,
        orgId,
        title,
        options.summary ?? "",
        options.region ?? "pomorskie",
        options.status ?? "published",
      ],
    )
  )[0]!.id;
}

async function place(name: string, collections: readonly string[], address = "Tczew") {
  const id = (
    await admin$<{ id: string }>(
      `insert into public.places (organization_id, name, address, latitude, longitude)
       values ($1, $2, $3, 54.09, 18.79) returning id`,
      [orgId, name, address],
    )
  )[0]!.id;

  for (const collectionId of collections) {
    await admin$(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       values ($1, $2, $3, (select count(*) + 1 from public.collection_places where collection_id = $1))`,
      [collectionId, id, orgId],
    );
  }

  return id;
}

const search = (phrase: string) => searchPublicCatalog(phrase, undefined, deps);
const titles = (outcome: SearchOutcome) =>
  outcome.status === "ok" ? outcome.collections.map((c) => c.title) : [];
const names = (outcome: SearchOutcome) =>
  outcome.status === "ok" ? outcome.places.map((p) => p.name) : [];
const first = (outcome: SearchOutcome) =>
  outcome.status === "ok" ? (outcome as { firstSection?: string }).firstSection : undefined;

describe("order of the public search results (guest context, RLS on)", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_search_ranking");
    await db.migrate();
    orgId = (
      await admin$<{ id: string }>(
        `insert into public.organizations (name, slug, kind)
         values ('Gmina Kolejności', 'gmina-kolejnosci', 'municipality') returning id`,
      )
    )[0]!.id;
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  // Regression "zamek": before the change the region with the word only in the summary came
  // before the collection named after it (alphabetical), and places went by the alphabet.
  it("puts the name before the summary and the address, and the start of a name before its middle", async () => {
    const land = await collection("Aaa kraina", { summary: "Dawny zamek i okolice" });
    const named = await collection("Dawny Zamek Rodu");

    await place("Kamienica Zamek Dolny", [land]);
    await place("Parking Zamek Wschodni", [land]);
    await place("Ruiny: Zamek w Ojcowie", [land]);
    await place("Zamek w Pieskowej Skale", [land]);
    await place("Rynek 1", [land], "ul. Zamek 3");
    await place("Dwór", [named]);

    const outcome = await search("zamek");

    expect(titles(outcome)).toEqual(["Dawny Zamek Rodu", "Aaa kraina"]);
    // The start of the name (24), then the start of a word in the name, the earlier the better
    // (18), and the address last (6).
    expect(names(outcome)).toEqual([
      "Zamek w Pieskowej Skale",
      "Ruiny: Zamek w Ojcowie",
      "Parking Zamek Wschodni",
      "Kamienica Zamek Dolny",
      "Rynek 1",
    ]);
    expect(first(outcome)).toBe("places");
  });

  it("shows the best 20, not the first 20 by the alphabet", async () => {
    await admin$(
      `insert into public.collections (slug, organization_id, title, summary, region, status)
       select 'bastion-' || n, $1, 'Aaa kraina ' || lpad(n::text, 2, '0'), 'bastion w opisie', 'opolskie', 'published'
         from generate_series(1, 25) n`,
      [orgId],
    );
    await collection("Dawny Bastion Rodu", { region: "opolskie" });

    const outcome = await search("bastion");

    expect(outcome).toMatchObject({ status: "ok", moreCollections: true });
    expect(titles(outcome)).toHaveLength(20);
    expect(titles(outcome)[0]).toBe("Dawny Bastion Rodu");
  });

  it("matches every word, in any order and in any field, and a region name counts as a word", async () => {
    const wawel = await collection("Wawel", { region: "malopolskie" });

    await place("Zamek Królewski na Wawelu", [wawel], "Kraków");
    await place("Zamek Królewski w Warszawie", [wawel], "Warszawa");

    expect(names(await search("krolewski wawelu"))).toEqual(["Zamek Królewski na Wawelu"]);
    expect(names(await search("wawelu krolewski zamek"))).toEqual(["Zamek Królewski na Wawelu"]);
    // A word met only by the address.
    expect(names(await search("zamek krolewski krakow"))).toEqual(["Zamek Królewski na Wawelu"]);
    // A word met only by the name of the voivodeship (W1).
    expect(titles(await search("wawel malopolskie"))).toEqual(["Wawel"]);
    expect(titles(await search("wawel pomorskie"))).toEqual([]);
  });

  // The same order for an inflected word: "baszta" finds "baszty" and "basztą" through the
  // stem, a little lower than the exact word, and the earlier in the name the better.
  it("finds the inflected forms of a word, lower than the word itself", async () => {
    const land = await collection("Aaa kraina", { summary: "Dawna baszta i okolice" });
    const named = await collection("Baszty Małopolski");

    await place("Kamienica Pod Basztą", [land]);
    await place("Parking pod basztą", [land]);
    await place("Ruiny baszty", [land]);
    await place("Baszta Rycerska", [named]);

    const outcome = await search("baszta");

    expect(titles(outcome)).toEqual(["Baszty Małopolski", "Aaa kraina"]);
    // The word itself in the name (24 at the start, 18 in the middle: "basztą" is folded to the
    // same word), then the form "baszty" through the stem (12), the earlier the better.
    expect(names(outcome)).toEqual([
      "Baszta Rycerska",
      "Parking pod basztą",
      "Kamienica Pod Basztą",
      "Ruiny baszty",
    ]);
    expect(first(outcome)).toBe("places");
    // The same through another form of the word.
    expect(names(await search("baszty"))).toContain("Ruiny baszty");
    expect(names(await search("basztą"))).toContain("Baszta Rycerska");
  });

  // "zamek" does not find "zamku" and "zamki" by the letters alone: the stem does.
  it("finds Ruiny zamku and Zamki Małopolski by zamek, the collection before the one with the word in the summary only", async () => {
    const named = await collection("Zamki Małopolski");

    await place("Ruiny zamku w Ojcowie", [named]);
    await place("Kamienica Pod Zamkiem", [named]);

    const outcome = await search("zamek");

    expect(names(outcome)).toEqual(
      expect.arrayContaining(["Ruiny zamku w Ojcowie", "Kamienica Pod Zamkiem"]),
    );
    // "Aaa kraina" has "zamek" in the summary only (the first test).
    expect(titles(outcome).indexOf("Zamki Małopolski")).toBeGreaterThanOrEqual(0);
    expect(titles(outcome).indexOf("Zamki Małopolski")).toBeLessThan(
      titles(outcome).indexOf("Aaa kraina"),
    );
  });

  // Regression "wierza": before the change the phrase was a piece of "Świerzawa", so the
  // place in that municipality was the only result; the tower did not come up at all.
  it("finds a tower typed with a spelling mistake before a place in a similar-sounding name", async () => {
    const towers = await collection("Wodociągi");

    await place("Wieża ciśnień", [towers]);
    await place("Zajazd", [towers], "gm. Świerzawa");

    expect(names(await search("wierza"))).toEqual(["Wieża ciśnień", "Zajazd"]);
    expect(names(await search("wieża"))).toEqual(["Wieża ciśnień", "Zajazd"]);
  });

  it("meets ó and u, rz and ż, ch and h in either spelling", async () => {
    const roads = await collection("Drogi");

    await place("Krzyż Papieski", [roads]);
    await place("Chrzanów Rynek", [roads]);

    for (const [phrase, expected] of [
      ["kżyż", "Krzyż Papieski"],
      ["krzyz", "Krzyż Papieski"],
      ["Chżanów", "Chrzanów Rynek"],
      ["hrzanuw", "Chrzanów Rynek"],
      ["chrzanów", "Chrzanów Rynek"],
    ] as const) {
      expect(names(await search(phrase)), phrase).toEqual([expected]);
    }
  });

  it("lets a collection win the first section when its title equals the phrase", async () => {
    const krakow = await collection("Kraków", { region: "malopolskie" });

    await place("Smok wawelski", [krakow], "Kraków");

    const outcome = await search("krakow");

    expect(titles(outcome)).toEqual(["Kraków"]);
    expect(names(outcome)).toContain("Smok wawelski");
    expect(first(outcome)).toBe("collections");
  });

  // The inflected form: "Kłodzko" is not a piece of "Ziemia Kłodzka", the stem is.
  it("finds Ziemia Kłodzka by Kłodzko and Sudety by the name of the range", async () => {
    const land = await collection("Ziemia Kłodzka", {
      summary: "Kotlina u stóp Sudetów",
      region: "dolnoslaskie",
    });

    await place("Twierdza", [land], "Kłodzko");

    const klodzko = await search("Kłodzko");
    const sudety = await search("Sudety");

    expect(titles(klodzko).indexOf("Ziemia Kłodzka")).toBeGreaterThanOrEqual(0);
    expect(titles(klodzko).indexOf("Ziemia Kłodzka")).toBeLessThan(3);
    expect(titles(sudety)).toContain("Ziemia Kłodzka");

    // The adjective in its inflected forms meets the feminine name.
    for (const typed of ["kłodzkiej", "kłodzką", "kłodzkie"]) {
      expect(titles(await search(typed)), typed).toContain("Ziemia Kłodzka");
    }
  });

  it("keeps a draft out of the results", async () => {
    const draft = await collection("Zamek Szkicowy", { status: "draft" });

    await place("Zamek tylko w szkicu", [draft]);

    expect(await search("szkicowy")).toMatchObject({ status: "ok", collections: [], places: [] });
    expect(names(await search("zamek"))).not.toContain("Zamek tylko w szkicu");
  });

  it("reads a long phrase of many words as one query", async () => {
    const outcome = await search("a b c d e f g h i j k l m n o p q r s t u v w x y z");

    expect(outcome.status).toBe("ok");
  });
});
