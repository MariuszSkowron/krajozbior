import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MAX_CARDS_PER_DAY } from "@/features/events/domain/limits";
import {
  commitAndClose,
  openAppTransaction,
  rollbackAndClose,
  type AppTransaction,
} from "../support/app-client";
import { cardFixtures, type VisitRow } from "../support/card-fixtures";
import { createScratchDatabase, type ScratchDatabase } from "../support/database-harness";

// E6-3a: the lock per person in record_on_site_visit() (D-E6-1, spec E6 5.3): two requests of one
// person do not pass each other, so "impossible travel" and the daily limit cannot be bypassed by
// two transactions at once, and two different people do not wait for each other.
let db: ScratchDatabase;

const f = cardFixtures({ db: () => db });
const { admin$ } = f;

let org = "";
let counter = 0;

async function explorer() {
  counter += 1;

  const user = f.newUser(`explorer-concurrency-${counter}`);

  await f.insertUsers([user]);

  return user;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// True while at least one backend of the scratch database waits for a lock held by another.
async function someoneWaitsForALock(): Promise<boolean> {
  const rows = await admin$<{ n: string }>(
    `select count(*) as n from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`,
  );

  return Number(rows[0]!.n) > 0;
}

async function waitUntilBlocked(): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await someoneWaitsForALock()) {
      return;
    }
    await sleep(50);
  }

  throw new Error("the second transaction never waited for the lock");
}

describe("the lock per person around a visit", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_legendary_concurrency");
    await db.migrate();
    org = await f.newOrganization("Gmina Współbieżność");
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it("lets only one of two parallel visits of one person in distant places get a card, the other is 'implausible_travel'", async () => {
    const user = await explorer();
    const here = await f.seedCollection(org, [{}]);
    const there = await f.seedCollection(org, [{ latitude: 52.0, longitude: 18.0 }]);

    await f.runningEvent(here.collectionId, org, { name: "Tutaj" });
    await f.runningEvent(there.collectionId, org, { name: "Tam" });

    const first = await openAppTransaction(db.urls.krajozbior_app, user.id);
    const second = await openAppTransaction(db.urls.krajozbior_app, user.id);

    try {
      const firstRow = (await f.callVisit(first, here.placeIds[0]!))[0]!;
      // The second request waits for the lock of the person until the first transaction ends.
      let secondRows: VisitRow[] | undefined;
      const secondDone = f
        .callVisit(second, there.placeIds[0]!, { lat: 52.0, lon: 18.0 })
        .then((rows) => {
          secondRows = rows;
        });

      await waitUntilBlocked();
      expect(secondRows, "the second visit must wait for the first").toBeUndefined();
      await commitAndClose(first);
      await secondDone;
      await commitAndClose(second);

      expect(firstRow.cards!.granted).toHaveLength(1);
      expect(secondRows![0]).toMatchObject({
        result: "recorded",
        cards_withheld: "implausible_travel",
        cards: { granted: [], already_held: [] },
      });
    } catch (error) {
      await Promise.allSettled([rollbackAndClose(first), rollbackAndClose(second)]);
      throw error;
    }

    expect(await f.cardsOf(user.id)).toHaveLength(1);
    expect(await f.visitsOf(user.id)).toBe(2);
  });

  it(`gives at most ${MAX_CARDS_PER_DAY} cards for ${MAX_CARDS_PER_DAY + 1} parallel visits of one person`, async () => {
    const user = await explorer();
    const places: string[] = [];

    // One place per collection, each with its own running event, all at the same coordinates (no
    // travel to speak of), so only the limit stands between the visits and the cards.
    for (let i = 0; i < MAX_CARDS_PER_DAY + 1; i += 1) {
      const seeded = await f.seedCollection(org, [{}]);

      await f.runningEvent(seeded.collectionId, org, { name: `Wydarzenie ${i + 1}` });
      places.push(seeded.placeIds[0]!);
    }

    const results = await Promise.all(
      places.map(async (place) => {
        const tx = await openAppTransaction(db.urls.krajozbior_app, user.id);

        try {
          const row = (await f.callVisit(tx, place))[0]!;

          await commitAndClose(tx);

          return row;
        } catch (error) {
          await rollbackAndClose(tx);
          throw error;
        }
      }),
    );

    expect(results.every((row) => row.result === "recorded")).toBe(true);
    expect(results.filter((row) => row.cards!.granted.length === 1)).toHaveLength(
      MAX_CARDS_PER_DAY,
    );
    expect(results.filter((row) => row.cards_withheld === "daily_limit")).toHaveLength(1);
    expect(await f.cardsOf(user.id)).toHaveLength(MAX_CARDS_PER_DAY);
    expect(await f.visitsOf(user.id)).toBe(MAX_CARDS_PER_DAY + 1);
  }, 30_000);

  it("lets two different people go through at the same time: a visit of B does not wait for an open visit of A", async () => {
    const a = await explorer();
    const b = await explorer();
    const seeded = await f.seedCollection(org, [{}]);

    await f.runningEvent(seeded.collectionId, org);

    const open: AppTransaction = await openAppTransaction(db.urls.krajozbior_app, a.id);

    try {
      // A holds its lock (the visit is not committed yet).
      await f.callVisit(open, seeded.placeIds[0]!);

      const bRow = await Promise.race([
        f.visit(b, seeded.placeIds[0]!),
        sleep(5000).then(() => "waited" as const),
      ]);

      expect(bRow).not.toBe("waited");
      expect((bRow as VisitRow).cards!.granted).toHaveLength(1);
      await commitAndClose(open);
    } catch (error) {
      await rollbackAndClose(open);
      throw error;
    }

    expect(await f.cardsOf(a.id)).toHaveLength(1);
    expect(await f.cardsOf(b.id)).toHaveLength(1);
  });
});
