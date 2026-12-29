import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { listMyHeldEventIds } from "@/features/cards/application/cards";
import type { CardsDeps, CardsRepository } from "@/features/cards/application/cards-types";
import { postgresCardsRepository } from "@/features/cards/infrastructure/postgres-cards-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import { inAppTransaction } from "../support/app-client";
import { cardFixtures } from "../support/card-fixtures";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// P-2 (spec E6 poprawki, D-W11-4): "does the signed-in explorer have a card of these events?"
// (class PRIV, docs/data-isolation.md). The real use case and the real repository on a real
// database through one connection of `krajozbior_app` (a context that leaks would be seen). The
// answer is a subset of the input and says nothing about the cards of anybody else.
let db: ScratchDatabase;
let app: MikroORM;

const f = cardFixtures({ db: () => db });

const explorerA = f.newUser("held-a");
const explorerB = f.newUser("held-b");
const curator = f.newUser("held-curator");
const admin = f.newUser("held-admin");
const a = { ...explorerA, role: "user" as const };
const b = { ...explorerB, role: "user" as const };
const curatorActor = { ...curator, role: "user" as const };
const adminActor = { ...admin, role: "admin" as const };

const depsWith = (repository: CardsRepository = postgresCardsRepository): CardsDeps => ({
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository,
});

let eventOne = "";
let eventTwo = "";
let eventGone = "";
const UNKNOWN_EVENT = "99999999-9999-4999-8999-999999999999";

const held = async (actor: Parameters<typeof listMyHeldEventIds>[0], ids: string[]) => {
  const result = await listMyHeldEventIds(actor, ids, depsWith());

  return result.status === "ok" ? [...result.value].sort() : result.status;
};

// A repository that must never be reached.
const forbiddenRepository = (): CardsRepository & { calls: ReturnType<typeof vi.fn> } => {
  const calls = vi.fn();

  return {
    ...postgresCardsRepository,
    listHeldEventIds: async (...args) => {
      calls(...args);

      return postgresCardsRepository.listHeldEventIds(...args);
    },
    calls,
  };
};

describe("which events the explorer holds a card of", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_legendary_held");
    await db.migrate();
    await f.insertUsers([explorerA, explorerB, curator, admin]);

    const org = await f.newOrganization("Gmina Posiadania", [curator]);
    const one = await f.seedCollection(org, [{ name: "Muzeum Jeden" }], { title: "Kolekcja 1" });
    const two = await f.seedCollection(org, [{ name: "Muzeum Dwa" }], { title: "Kolekcja 2" });
    const gone = await f.seedCollection(org, [{ name: "Muzeum Trzy" }], { title: "Kolekcja 3" });

    eventOne = await f.runningEvent(one.collectionId, org, { name: "Noc Jeden" });
    eventTwo = await f.runningEvent(two.collectionId, org, { name: "Noc Dwa" });
    eventGone = await f.runningEvent(gone.collectionId, org, { name: "Noc Trzy" });
    // A has the card of the first and the third event, B the card of the second one.
    await f.visit(explorerA, one.placeIds[0]!);
    await f.visit(explorerA, gone.placeIds[0]!);
    await f.visit(explorerB, two.placeIds[0]!);
    // The third event is gone: the card stays, its `event_id` becomes null (`on delete set null`).
    await withClient(db.adminUrl, async (client) => {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query(`update public.legendary_cards set event_id = null where event_id = $1`, [
        eventGone,
      ]);
      await client.query("commit");
    });
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("gives the owner the events of the input whose card he has, and no other", async () => {
    expect(await held(a, [eventOne, eventTwo])).toEqual([eventOne]);
    expect(await held(b, [eventOne, eventTwo])).toEqual([eventTwo]);
  });

  it("gives explorer B an empty set for the event whose card only A has", async () => {
    expect(await held(b, [eventOne])).toEqual([]);
  });

  it("gives the curator of the organization of the event and the administrator an empty set", async () => {
    expect(await held(curatorActor, [eventOne, eventTwo])).toEqual([]);
    expect(await held(adminActor, [eventOne, eventTwo])).toEqual([]);

    // Raw SQL in the context of the curator and of B: no row of the cards of A.
    const sql = `select event_id from public.legendary_cards where event_id = $1`;

    expect(
      await inAppTransaction(db.urls.krajozbior_app, curator.id, (tx) => tx.query(sql, [eventOne])),
    ).toEqual([]);
    expect(
      await inAppTransaction(db.urls.krajozbior_app, explorerB.id, (tx) =>
        tx.query(sql, [eventOne]),
      ),
    ).toEqual([]);
    expect(
      await inAppTransaction(db.urls.krajozbior_app, null, (tx) => tx.query(sql, [eventOne])),
    ).toEqual([]);
  });

  it("answers unauthenticated to a guest and never reads", async () => {
    const repository = forbiddenRepository();

    expect(await listMyHeldEventIds(null, [eventOne], depsWith(repository))).toEqual({
      status: "unauthenticated",
    });
    expect(repository.calls).not.toHaveBeenCalled();
  });

  it("leaves out an identifier that is not a UUID, and reads nothing when none is valid", async () => {
    expect(await held(a, ["not-a-uuid", eventOne])).toEqual([eventOne]);

    const repository = forbiddenRepository();

    expect(await listMyHeldEventIds(a, ["x", "y"], depsWith(repository))).toEqual({
      status: "ok",
      value: new Set(),
    });
    expect(await listMyHeldEventIds(a, [], depsWith(repository))).toEqual({
      status: "ok",
      value: new Set(),
    });
    expect(repository.calls).not.toHaveBeenCalled();
  });

  it("refuses more events than a page shows, with a RangeError and no query", async () => {
    const repository = forbiddenRepository();
    const four = [eventOne, eventTwo, eventGone, UNKNOWN_EVENT];

    await expect(listMyHeldEventIds(a, four, depsWith(repository))).rejects.toThrow(RangeError);
    expect(repository.calls).not.toHaveBeenCalled();
    // A repeat of the same identifier is one identifier.
    expect(await held(a, [eventOne, eventOne, eventOne, eventOne])).toEqual([eventOne]);
  });

  it("does not return an event that does not exist, nor one whose card lost its event", async () => {
    expect(await held(a, [UNKNOWN_EVENT])).toEqual([]);
    // A's card of the third event has no `event_id` any more: nothing matches.
    expect(await held(a, [eventGone])).toEqual([]);
  });

  it("never returns an identifier that was not in the input", async () => {
    // Even a repository that answered with more would not widen the answer.
    const repository: CardsRepository = {
      ...postgresCardsRepository,
      listHeldEventIds: async () => [eventOne, eventTwo],
    };
    const result = await listMyHeldEventIds(a, [eventOne], depsWith(repository));

    expect(result).toEqual({ status: "ok", value: new Set([eventOne]) });
    expect(await held(a, [eventTwo])).toEqual([]);
  });
});
