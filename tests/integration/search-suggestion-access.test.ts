import { randomInt, randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { searchPublicCatalog } from "@/features/catalog/application/public-search";
import { createSuggestSearchPhrase } from "@/features/catalog/application/search-suggestion";
import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// The suggestion for a typo reads a list of public names in the guest context (RLS on, one
// connection as krajozbior_app). A word of a draft, of a withdrawn collection, of a collection
// of a suspended organization or of a place that lies only in such a collection is never
// suggested, also right after a curator who sees that data used the same connection.
let db: ScratchDatabase;
let app: MikroORM;

const curator = { id: randomUUID(), email: "cur-suggestion@example.com" };
let orgId = "";
let suspendedOrgId = "";
let draftId = "";
let withdrawnId = "";

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

const deps: CatalogDeps = {
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository: postgresCatalogRepository,
  random: (max) => randomInt(max),
};

let counter = 0;

async function collection(
  title: string,
  options: {
    organization?: string;
    status?: "draft" | "published";
    region?: string;
    extraRegion?: string;
  } = {},
) {
  counter += 1;

  return (
    await admin$<{ id: string }>(
      `insert into public.collections (slug, organization_id, title, summary, region, status, extra_regions)
       values ($1, $2, $3, '', $4, $5, $6::text[]) returning id`,
      [
        `podpowiedz-${counter}`,
        options.organization ?? orgId,
        title,
        options.region ?? "pomorskie",
        options.status ?? "published",
        options.extraRegion === undefined ? [] : [options.extraRegion],
      ],
    )
  )[0]!.id;
}

const putInCollection = (placeId: string, collectionId: string, organization = orgId) =>
  admin$(
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     values ($1, $2, $3, (select count(*) + 1 from public.collection_places where collection_id = $1))`,
    [collectionId, placeId, organization],
  );

async function place(name: string, address: string, collectionId: string, organization = orgId) {
  const id = (
    await admin$<{ id: string }>(
      `insert into public.places (organization_id, name, address, latitude, longitude)
       values ($1, $2, $3, 54.09, 18.79) returning id`,
      [organization, name, address],
    )
  )[0]!.id;

  await putInCollection(id, collectionId, organization);

  return id;
}

const report = vi.fn();

/** A suggester with an empty cache, so that each call reads the database as it is now. */
const suggest = (phrase: string, region?: string) =>
  createSuggestSearchPhrase({ now: () => Date.now(), waitMs: 5000 })(phrase, region, deps, report);

const found = async (phrase: string, region?: string) => {
  const outcome = await searchPublicCatalog(phrase, region, deps);

  return outcome.status === "ok" ? outcome.collections.length + outcome.places.length : -1;
};

// Each hidden case has its own word in the title or name, and places a second one in the address.
const HIDDEN = [
  ["a draft", "Gorzleanka", "Gorzelanka"],
  ["a withdrawn collection", "Mokradilsko", "Mokradlisko"],
  ["a collection of a suspended organization", "Piaskwonia", "Piaskownia"],
  ["the name of a place only in a draft", "Tarnniowo", "Tarninowo"],
  ["the address of a place only in a draft", "Wierzibca", "Wierzbica"],
  ["the name of a place only in a withdrawn collection", "Kalniowiec", "Kalinowiec"],
  ["the address of a place only in a withdrawn collection", "Rokintica", "Rokitnica"],
  ["the name of a place only in a suspended organization", "Jaworzyka", "Jaworzynka"],
  ["the address of a place only in a suspended organization", "Olsaznka", "Olszanka"],
] as const;

describe("the suggestion for a typo never tells what is not public", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_search_suggestion");
    await db.migrate();

    await admin$(`insert into auth.users (id, name, email) values ($1, 'cur', $2)`, [
      curator.id,
      curator.email,
    ]);

    const org = async (name: string, slug: string) => {
      const [{ id }] = await admin$<{ id: string }>(
        `insert into public.organizations (name, slug, kind) values ($1, $2, 'municipality') returning id`,
        [name, slug],
      );

      await admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [id, curator.id],
      );

      return id;
    };

    orgId = await org("Gmina Podpowiadająca", "gmina-podpowiadajaca");
    suspendedOrgId = await org("Gmina Wstrzymana", "gmina-wstrzymana");

    draftId = await collection("Gorzelanka", { status: "draft" });
    withdrawnId = await collection("Mokradlisko");
    const suspended = await collection("Piaskownia", { organization: suspendedOrgId });

    await place("Tarninowo", "Wierzbica", draftId);
    await place("Kalinowiec", "Rokitnica", withdrawnId);
    await place("Jaworzynka", "Olszanka", suspended, suspendedOrgId);

    await admin$(`update public.collections set status = 'draft' where id = $1`, [withdrawnId]);
    await admin$(`update public.organizations set status = 'suspended' where id = $1`, [
      suspendedOrgId,
    ]);

    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it.each(HIDDEN)("suggests nothing from %s", async (_what, typo) => {
    // The curator owns the drafts and reads them on the same connection just before.
    const seen = await runInUserContext(app.em, curator, ({ em }) =>
      em.execute<{ title: string }[]>(`select title from public.collections order by title`),
    );

    expect(seen.map(({ title }) => title)).toEqual(
      expect.arrayContaining(["Gorzelanka", "Mokradlisko"]),
    );
    expect(await suggest(typo)).toBeNull();
    expect(await suggest(typo, "pomorskie")).toBeNull();
    expect(report).not.toHaveBeenCalled();
  });

  it("suggests the same words once they are public, and each of them finds something", async () => {
    await admin$(`update public.collections set status = 'published' where id in ($1, $2)`, [
      draftId,
      withdrawnId,
    ]);
    await admin$(`update public.organizations set status = 'approved' where id = $1`, [
      suspendedOrgId,
    ]);

    for (const [what, typo, word] of HIDDEN) {
      for (const region of [undefined, "pomorskie"]) {
        expect(await suggest(typo, region), what).toBe(word);
        expect(await found(word, region), what).toBeGreaterThan(0);
      }
    }
  });

  it("keeps to the voivodeship, also an extra one of the collection", async () => {
    const border = await collection("Pogranicze", { extraRegion: "opolskie" });

    await place("Czartoryja", "Lubsza", border);

    expect(await suggest("Czartroyja", "opolskie")).toBe("Czartoryja");
    expect(await found("Czartoryja", "opolskie")).toBeGreaterThan(0);
    expect(await suggest("Czartroyja", "slaskie")).toBeNull();
    // The phrase as typed lies elsewhere: the page offers the whole country instead.
    await collection("Czartroyja");
    expect(await suggest("Czartroyja", "opolskie")).toBeNull();
  });

  it("does not tell that a public place also lies in a draft of another voivodeship", async () => {
    const shown = await collection("Wybrzeże");
    const hidden = await collection("Zapowiedź", { status: "draft", region: "opolskie" });

    await putInCollection(await place("Brzezniak", "Rowy", shown), hidden);

    expect(await suggest("Brzeznaik", "pomorskie")).toBe("Brzezniak");
    expect(await suggest("Brzeznaik", "opolskie")).toBeNull();

    // The other voivodeship counts once the draft is public.
    await admin$(`update public.collections set status = 'published' where id = $1`, [hidden]);
    expect(await suggest("Brzeznaik", "opolskie")).toBe("Brzezniak");
  });

  it("forgets a withdrawn word after five minutes", async () => {
    let now = 0;
    const cached = createSuggestSearchPhrase({ now: () => now, waitMs: 5000 });
    const id = await collection("Fiolkownik");

    expect(await cached("Fioklownik", undefined, deps, report)).toBe("Fiolkownik");

    await admin$(`update public.collections set status = 'draft' where id = $1`, [id]);
    now = 5 * 60 * 1000 - 1;
    expect(await cached("Fioklownik", undefined, deps, report)).toBe("Fiolkownik");

    now += 1;
    expect(await cached("Fioklownik", undefined, deps, report)).toBeNull();
    expect(report).not.toHaveBeenCalled();
  });
});
