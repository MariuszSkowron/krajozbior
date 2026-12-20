import { randomInt } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  countMyCards,
  listMyCards,
  listMyCardsOfCollection,
  listMySealedCards,
  openMyCard,
} from "@/features/cards/application/cards";
import type { CardsDeps } from "@/features/cards/application/cards-types";
import { postgresCardsRepository } from "@/features/cards/infrastructure/postgres-cards-repository";
import { getPublishedCollection } from "@/features/catalog/application/public-catalog";
import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import { inAppTransaction } from "../support/app-client";
import { cardFixtures } from "../support/card-fixtures";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E6-5 (spec E6, 5.4, 6; D-E6-13): reading one's own cards of a collection (class PRIV,
// docs/data-isolation.md). The real use cases and the real repository on a real database; only the
// session of the actor comes from the test. What it proves: the explorer gets his own cards of the
// collection and nobody else's, another explorer, a curator of the organization and the
// administrator get an empty list, the table gives no row without a user context, and a withdrawn
// collection still answers (the cards belong to the explorer) while the public page of it is gone.
// The refusal at the level of the table is in legendary-cards-access.test.ts.
let db: ScratchDatabase;
let app: MikroORM; // one connection: a context that leaks would be seen at once

const f = cardFixtures({ db: () => db });
const { admin$ } = f;

const explorerA = f.newUser("collection-cards-a");
const explorerA2 = f.newUser("collection-cards-a2");
const explorerB = f.newUser("collection-cards-b");
const curator = f.newUser("collection-cards-curator");
const admin = f.newUser("collection-cards-admin");
const a = { ...explorerA, role: "user" as const };
const b = { ...explorerB, role: "user" as const };
const curatorActor = { ...curator, role: "user" as const };
const adminActor = { ...admin, role: "admin" as const };

const cardsDeps = (): CardsDeps => ({
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository: postgresCardsRepository,
});

const catalogDeps = (): CatalogDeps => ({
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository: postgresCatalogRepository,
  random: (max) => randomInt(max),
});

let org = "";
let collectionOne = "";
let collectionTwo = "";
let slugOne = "";

const eventNamesOf = async (actor: typeof a | typeof adminActor | null, collectionId: string) => {
  const result = await listMyCardsOfCollection(actor, collectionId, cardsDeps());

  return result.status === "ok" ? result.value.map((card) => card.eventName) : result.status;
};

describe("legendary cards of a collection: reading", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_legendary_collection");
    await db.migrate();
    await f.insertUsers([explorerA, explorerA2, explorerB, curator, admin]);
    org = await f.newOrganization("Gmina Kolekcji", [curator]);

    const one = await f.seedCollection(org, [{ name: "Muzeum Jeden" }], {
      title: "Kolekcja jeden",
    });
    const two = await f.seedCollection(org, [{ name: "Muzeum Dwa" }], { title: "Kolekcja dwa" });

    collectionOne = one.collectionId;
    collectionTwo = two.collectionId;
    slugOne = (
      await admin$<{ slug: string }>(`select slug from public.collections where id = $1`, [
        collectionOne,
      ])
    )[0]!.slug;
    await f.runningEvent(collectionOne, org, { name: "Noc Jeden" });
    await f.runningEvent(collectionTwo, org, { name: "Noc Dwa" });
    // A has a card of each collection, A2 has a card of the first one; B and the rest have none.
    await f.visit(explorerA, one.placeIds[0]!);
    await f.visit(explorerA, two.placeIds[0]!);
    await f.visit(explorerA2, one.placeIds[0]!);
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("gives explorer A only the cards of A that came from the collection asked for", async () => {
    expect(await eventNamesOf(a, collectionOne)).toEqual(["Noc Jeden"]);
    expect(await eventNamesOf(a, collectionTwo)).toEqual(["Noc Dwa"]);

    const result = await listMyCardsOfCollection(a, collectionOne, cardsDeps());

    expect(result).toMatchObject({
      status: "ok",
      value: [
        {
          eventName: "Noc Jeden",
          collectionTitle: "Kolekcja jeden",
          placeName: "Muzeum Jeden",
          category: "culture_night",
          openedAt: null,
        },
      ],
    });
    // Only what the page shows: no user id, no event id, no visit id.
    expect(Object.keys(result.status === "ok" ? result.value[0]! : {}).sort()).toEqual(
      [
        "category",
        "collectionTitle",
        "cover",
        "eventName",
        "grantedAt",
        "id",
        "openedAt",
        "placeId",
        "placeName",
      ].sort(),
    );
  });

  it("gives an empty list to an explorer without cards, also for a collection that has cards of others", async () => {
    expect(await eventNamesOf(b, collectionOne)).toEqual([]);
    expect(await eventNamesOf(b, collectionTwo)).toEqual([]);
  });

  it("does not mix the cards of two explorers in the same collection", async () => {
    const a2 = { ...explorerA2, role: "user" as const };

    expect(await eventNamesOf(a2, collectionOne)).toEqual(["Noc Jeden"]);
    expect(await eventNamesOf(a2, collectionTwo)).toEqual([]);

    const ids = async (actor: typeof a) => {
      const result = await listMyCardsOfCollection(actor, collectionOne, cardsDeps());

      return result.status === "ok" ? result.value.map((card) => card.id) : [];
    };

    const idsOfA = await ids(a);
    const idsOfA2 = await ids(a2);

    expect(idsOfA).toHaveLength(1);
    expect(idsOfA2).toHaveLength(1);
    expect(idsOfA[0]).not.toBe(idsOfA2[0]);
  });

  it("gives an empty list to a curator of the organization and to the administrator", async () => {
    expect(await eventNamesOf(curatorActor, collectionOne)).toEqual([]);
    expect(await eventNamesOf(adminActor, collectionOne)).toEqual([]);
  });

  it("answers unauthenticated to a guest, and not_found to a malformed id, without a read", async () => {
    expect(await eventNamesOf(null, collectionOne)).toBe("unauthenticated");
    expect(await listMyCardsOfCollection(a, "not-a-uuid", cardsDeps())).toEqual({
      status: "not_found",
    });
  });

  it("returns nothing for a collection that does not exist", async () => {
    expect(await eventNamesOf(a, "99999999-9999-4999-8999-999999999999")).toEqual([]);
  });

  it("gives no row to krajozbior_app without a user context, and none of A to B, for raw SQL too", async () => {
    const sql = `select id from public.legendary_cards where collection_id = $1`;

    expect(
      await inAppTransaction(db.urls.krajozbior_app, null, (tx) => tx.query(sql, [collectionOne])),
    ).toEqual([]);
    expect(
      await inAppTransaction(db.urls.krajozbior_app, explorerB.id, (tx) =>
        tx.query(sql, [collectionOne]),
      ),
    ).toEqual([]);
    expect(
      await inAppTransaction(db.urls.krajozbior_app, curator.id, (tx) =>
        tx.query(sql, [collectionOne]),
      ),
    ).toEqual([]);
    // The owner sees only her own row of the first collection (A2 has one there too).
    expect(
      await inAppTransaction(db.urls.krajozbior_app, explorerA.id, (tx) =>
        tx.query(sql, [collectionOne]),
      ),
    ).toHaveLength(1);
  });

  it("counts only the cards of the actor, and gives zero to an explorer without cards", async () => {
    // Both numbers: all the cards and the sealed ones (D-W11-13); nothing of the cards of others.
    expect(await countMyCards(a, cardsDeps())).toEqual({
      status: "ok",
      value: { total: 2, sealed: 2 },
    });
    expect(await countMyCards({ ...explorerA2, role: "user" as const }, cardsDeps())).toEqual({
      status: "ok",
      value: { total: 1, sealed: 1 },
    });
    expect(await countMyCards(b, cardsDeps())).toEqual({
      status: "ok",
      value: { total: 0, sealed: 0 },
    });
    expect(await countMyCards(curatorActor, cardsDeps())).toEqual({
      status: "ok",
      value: { total: 0, sealed: 0 },
    });
    expect(await countMyCards(adminActor, cardsDeps())).toEqual({
      status: "ok",
      value: { total: 0, sealed: 0 },
    });
    expect(await countMyCards(null, cardsDeps())).toEqual({ status: "unauthenticated" });

    const all = await listMyCards(a, cardsDeps());

    expect(all.status === "ok" && all.value.cards).toHaveLength(2);
  });

  describe("the waiting room: only sealed cards (Q2)", () => {
    const sealedNames = async (actor: typeof a | typeof adminActor | null) => {
      const result = await listMySealedCards(actor, cardsDeps());

      return result.status === "ok"
        ? result.value.cards.map((card) => card.eventName)
        : result.status;
    };

    it("gives each explorer only the sealed cards of his own, and nothing to others", async () => {
      expect(await sealedNames(a)).toEqual(expect.arrayContaining(["Noc Jeden", "Noc Dwa"]));
      expect(await sealedNames(a)).toHaveLength(2);
      expect(await sealedNames({ ...explorerA2, role: "user" as const })).toEqual(["Noc Jeden"]);
      expect(await sealedNames(b)).toEqual([]);
      expect(await sealedNames(curatorActor)).toEqual([]);
      expect(await sealedNames(adminActor)).toEqual([]);
      expect(await sealedNames(null)).toBe("unauthenticated");
    });

    it("gives the address of the public collection the card came from, and no id of it", async () => {
      const result = await listMySealedCards(a, cardsDeps());
      const cards = result.status === "ok" ? result.value.cards : [];
      const one = cards.find((card) => card.eventName === "Noc Jeden");

      expect(one?.collectionSlug).toBe(slugOne);
      expect(cards.every((card) => !("collectionId" in card))).toBe(true);
    });

    it("gives no address for a withdrawn collection and for a card without a collection", async () => {
      await admin$(`update public.collections set status = 'draft' where id = $1`, [collectionTwo]);

      try {
        const result = await listMySealedCards(a, cardsDeps());
        const two =
          result.status === "ok"
            ? result.value.cards.find((c) => c.eventName === "Noc Dwa")
            : undefined;

        expect(two?.collectionSlug).toBeNull();
      } finally {
        await admin$(`update public.collections set status = 'published' where id = $1`, [
          collectionTwo,
        ]);
      }

      // The card keeps its copy of the title when the collection is gone (`collection_id` null).
      await withClient(db.adminUrl, async (client) => {
        await client.query("begin");
        await client.query("set local session_replication_role = replica");
        await client.query(
          `update public.legendary_cards set collection_id = null
            where user_id = $1 and event_name = 'Noc Dwa'`,
          [explorerA.id],
        );
        await client.query("commit");
      });

      const result = await listMySealedCards(a, cardsDeps());
      const two =
        result.status === "ok"
          ? result.value.cards.find((c) => c.eventName === "Noc Dwa")
          : undefined;

      expect(two).toMatchObject({ collectionSlug: null, collectionTitle: expect.any(String) });
    });

    it("drops a card from the list once it is opened, and counts it as opened", async () => {
      const before = await listMySealedCards(a, cardsDeps());
      const first = before.status === "ok" ? before.value.cards[0]! : null;

      expect(first).not.toBeNull();
      expect(await openMyCard(a, first!.id, cardsDeps())).toEqual({
        status: "ok",
        value: { opened: true },
      });

      const after = await listMySealedCards(a, cardsDeps());

      expect(after.status === "ok" && after.value.cards.map((card) => card.id)).not.toContain(
        first!.id,
      );
      expect(after.status === "ok" && after.value.cards).toHaveLength(1);
      expect(await countMyCards(a, cardsDeps())).toEqual({
        status: "ok",
        value: { total: 2, sealed: 1 },
      });
      // The list of all cards still has both (the contract of `GET /api/me/cards`).
      const all = await listMyCards(a, cardsDeps());

      expect(all.status === "ok" && all.value.cards).toHaveLength(2);
    });

    it("gives no row to krajozbior_app without a context, and none of A to B or the curator, for raw SQL too", async () => {
      const sql = `select id from public.legendary_cards where opened_at is null`;

      expect(await inAppTransaction(db.urls.krajozbior_app, null, (tx) => tx.query(sql))).toEqual(
        [],
      );
      expect(
        await inAppTransaction(db.urls.krajozbior_app, explorerB.id, (tx) => tx.query(sql)),
      ).toEqual([]);
      expect(
        await inAppTransaction(db.urls.krajozbior_app, curator.id, (tx) => tx.query(sql)),
      ).toEqual([]);
    });
  });

  it("still answers after the collection is withdrawn, while the public page of it is gone", async () => {
    // Before: the public read finds the collection.
    expect(await getPublishedCollection(slugOne, catalogDeps())).toMatchObject({ status: "ok" });

    await admin$(`update public.collections set status = 'draft' where id = $1`, [collectionOne]);

    try {
      // The cards belong to the explorer, so the read still gives them...
      expect(await eventNamesOf(a, collectionOne)).toEqual(["Noc Jeden"]);
      // ...but the page of the collection is a 404 (a guest read finds nothing), so nothing shows.
      expect(await getPublishedCollection(slugOne, catalogDeps())).toEqual({ status: "not_found" });
    } finally {
      await admin$(`update public.collections set status = 'published' where id = $1`, [
        collectionOne,
      ]);
    }
  });
});
