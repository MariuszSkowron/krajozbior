import { randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  addToWantToSee,
  isWantedPlace,
  listWantToSee,
  removeFromWantToSee,
} from "@/features/want-to-see/application/want-to-see";
import type { WantToSeeDeps } from "@/features/want-to-see/application/want-to-see-types";
import { postgresWantToSeeRepository } from "@/features/want-to-see/infrastructure/postgres-want-to-see-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import { albumFixtures, newUser } from "../support/album-fixtures";
import { createScratchDatabase, type ScratchDatabase } from "../support/database-harness";

// E2-S5, PR8: the use cases of the "Chcę zobaczyć" list on the real database,
// as krajozbior_app (max 1 connection, so a leaked context would show). The
// table, its policies and the raw-SQL refusals are covered by album-access;
// here the use cases prove the same promises: explorer B neither sees nor
// changes the list of A, a guest is refused, a draft place is unavailable.
let db: ScratchDatabase;
let app: MikroORM;

const explorerA = { ...newUser("want-explorer-a"), role: "user" as const };
const explorerB = { ...newUser("want-explorer-b"), role: "user" as const };
const curA = newUser("want-cur-a");

let orgA = "";

const f = albumFixtures({ db: () => db, app: () => app });

const deps = (allowed = true): WantToSeeDeps => ({
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: {
    reserve: async () => (allowed ? { allowed: true } : { allowed: false, retryAfterSeconds: 30 }),
  },
  repository: postgresWantToSeeRepository,
});

describe("the want-to-see use cases", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_want_to_see");
    await db.migrate();
    await f.insertUsers([explorerA, explorerB, curA]);
    orgA = await f.newOrganization("Gmina A", "gmina-a", [curA]);
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("adds, lists with the date and removes, idempotently", async () => {
    const { placeIds } = await f.publishedCollection(curA, orgA);
    const placeId = placeIds[0]!;

    expect(await addToWantToSee(explorerA, placeId, deps())).toEqual({
      status: "ok",
      value: { wanted: true },
    });
    expect(await addToWantToSee(explorerA, placeId, deps())).toEqual({
      status: "ok",
      value: { wanted: true },
    });
    expect(await isWantedPlace(explorerA, placeId, deps())).toEqual({
      status: "ok",
      value: { wanted: true },
    });

    const listed = await listWantToSee(explorerA, deps());

    expect(listed.status).toBe("ok");

    if (listed.status === "ok") {
      const mine = listed.value.filter((place) => place.id === placeId);

      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ name: "Miejsce" });
      expect(mine[0]!.savedAt).toBeInstanceOf(Date);
      expect(Math.abs(mine[0]!.savedAt.getTime() - Date.now())).toBeLessThan(60_000);
      expect(Object.keys(mine[0]!).sort()).toEqual([
        "address",
        "id",
        "name",
        "savedAt",
        "thumb",
        "unavailableUntil",
        "visited",
      ]);
      expect(mine[0]!.thumb).toBeNull();
      expect(mine[0]!.visited).toBe(false);
    }

    // After a visit the entry stays (it can be removed) and the list marks it;
    // another explorer's visit of the same place does not mark it for A.
    await f.as(
      explorerA,
      `insert into public.visits (user_id, place_id, kind, date_precision)
       values (app_current_user_id(), ?, 'past', 'unknown')`,
      [placeId],
    );

    const afterVisit = await listWantToSee(explorerA, deps());

    expect(
      afterVisit.status === "ok" && afterVisit.value.find((place) => place.id === placeId)?.visited,
    ).toBe(true);

    await addToWantToSee(explorerB, placeId, deps());

    const asB = await listWantToSee(explorerB, deps());

    expect(asB.status === "ok" && asB.value.find((place) => place.id === placeId)?.visited).toBe(
      false,
    );

    // Taking the only visit back returns the place to the plans (docs#131), and a visit of B
    // does not move it out of the plans of A.
    await f.as(explorerA, `delete from public.visits where place_id = ?`, [placeId]);
    await f.as(
      explorerB,
      `insert into public.visits (user_id, place_id, kind, date_precision)
       values (app_current_user_id(), ?, 'past', 'unknown')`,
      [placeId],
    );

    const afterUndo = await listWantToSee(explorerA, deps());

    expect(
      afterUndo.status === "ok" && afterUndo.value.find((place) => place.id === placeId)?.visited,
    ).toBe(false);
    await removeFromWantToSee(explorerB, placeId, deps());

    for (let i = 0; i < 2; i += 1) {
      expect(await removeFromWantToSee(explorerA, placeId, deps())).toEqual({
        status: "ok",
        value: { wanted: false },
      });
    }
    expect(await isWantedPlace(explorerA, placeId, deps())).toEqual({
      status: "ok",
      value: { wanted: false },
    });
  });

  it("keeps the list of A from explorer B: not listed, not removable, not wanted", async () => {
    const { placeIds } = await f.publishedCollection(curA, orgA);
    const placeId = placeIds[0]!;

    await addToWantToSee(explorerA, placeId, deps());

    const asB = await listWantToSee(explorerB, deps());

    expect(asB).toEqual({ status: "ok", value: [] });
    expect(await isWantedPlace(explorerB, placeId, deps())).toEqual({
      status: "ok",
      value: { wanted: false },
    });
    // B "removes" it: the same answer as for any place, and nothing changes for A.
    expect(await removeFromWantToSee(explorerB, placeId, deps())).toEqual({
      status: "ok",
      value: { wanted: false },
    });
    expect(await isWantedPlace(explorerA, placeId, deps())).toEqual({
      status: "ok",
      value: { wanted: true },
    });
    // B adding the same place gets an entry of their own, not the one of A.
    await addToWantToSee(explorerB, placeId, deps());
    await removeFromWantToSee(explorerA, placeId, deps());
    expect(await isWantedPlace(explorerB, placeId, deps())).toEqual({
      status: "ok",
      value: { wanted: true },
    });
    await removeFromWantToSee(explorerB, placeId, deps());
  });

  it("refuses a guest on every use case, before the database", async () => {
    const { placeIds } = await f.publishedCollection(curA, orgA);
    const refused = { status: "unauthenticated" };

    expect(await addToWantToSee(null, placeIds[0]!, deps())).toEqual(refused);
    expect(await removeFromWantToSee(null, placeIds[0]!, deps())).toEqual(refused);
    expect(await listWantToSee(null, deps())).toEqual(refused);
    expect(await isWantedPlace(null, placeIds[0]!, deps())).toEqual(refused);
    expect(
      await f.admin$(`select 1 from public.want_to_see_places where place_id = $1`, [placeIds[0]]),
    ).toEqual([]);
  });

  it("gives not_found for a place of a draft, a missing place and a malformed id, also to a curator of the draft", async () => {
    const { placeIds } = await f.draftCollection(curA, orgA);
    const notFound = { status: "not_found" };

    expect(await addToWantToSee(explorerA, placeIds[0]!, deps())).toEqual(notFound);
    expect(await addToWantToSee({ ...curA, role: "user" }, placeIds[0]!, deps())).toEqual(notFound);
    expect(await addToWantToSee(explorerA, "00000000-0000-4000-8000-000000000000", deps())).toEqual(
      notFound,
    );
    expect(await addToWantToSee(explorerA, "not-a-uuid", deps())).toEqual(notFound);
    expect(
      await f.admin$(`select 1 from public.want_to_see_places where place_id = $1`, [placeIds[0]]),
    ).toEqual([]);
  });

  it("hides a place from the list while its collection is withdrawn, and shows it again after publishing", async () => {
    const { collectionId, placeIds } = await f.publishedCollection(curA, orgA);
    const placeId = placeIds[0]!;

    await addToWantToSee(explorerA, placeId, deps());
    await f.setStatus(curA, collectionId, "draft");

    const hidden = await listWantToSee(explorerA, deps());

    expect(hidden.status === "ok" && hidden.value.some((p) => p.id === placeId)).toBe(false);
    // The entry itself survives (D-15 spirit: the withdrawal does not erase what explorers saved).
    expect(
      await f.admin$(`select 1 from public.want_to_see_places where place_id = $1`, [placeId]),
    ).toHaveLength(1);

    await f.setStatus(curA, collectionId, "published");

    const back = await listWantToSee(explorerA, deps());

    expect(back.status === "ok" && back.value.some((p) => p.id === placeId)).toBe(true);
    await removeFromWantToSee(explorerA, placeId, deps());
  });

  it("shows the public thumbnail only: a hidden or not ready photo never appears, also for a curator of the organization", async () => {
    const { placeIds } = await f.publishedCollection(curA, orgA);
    const placeId = placeIds[0]!;
    const photo = (state: "ready" | "pending_fetch", position: number) =>
      f
        .admin$<{ id: string }>(
          `insert into public.place_photos
             (organization_id, place_id, position, file_state, storage_key, width, height, alt_text,
              source_kind, title, author_text, source_url, license_code, license_url, license_label,
              rights_statement, commons_file)
           values ($1, $2, $3, $4, $5, $6, $7, 'Opis zdjęcia', 'commons_import', 'Tytuł', 'Autor',
                   'https://commons.wikimedia.org/wiki/File:X.jpg', 'cc-by-sa-4.0',
                   'https://creativecommons.org/licenses/by-sa/4.0/', 'CC BY-SA 4.0',
                   'commons-import/1', $8)
           returning id`,
          [
            orgA,
            placeId,
            position,
            state,
            state === "ready" ? randomUUID() : null,
            state === "ready" ? 800 : null,
            state === "ready" ? 600 : null,
            `Plik ${position}.jpg`,
          ],
        )
        .then((rows) => rows[0]!.id);
    const thumbOf = async (user: typeof explorerA | typeof curA, id = placeId) => {
      const listed = await listWantToSee({ ...user, role: "user" as const }, deps());

      return listed.status === "ok" ? listed.value.find((p) => p.id === id)?.thumb : undefined;
    };

    // The curator of the organization is also an explorer with the place on the list.
    await addToWantToSee(explorerA, placeId, deps());
    await addToWantToSee({ ...curA, role: "user" as const }, placeId, deps());

    const pending = await photo("pending_fetch", 1);
    const hidden = await photo("ready", 2);
    const shown = await photo("ready", 3);

    await f.admin$(`update public.place_photos set hidden_at = now() where id = $1`, [hidden]);

    for (const user of [explorerA, curA]) {
      expect(await thumbOf(user)).toEqual({ photoId: shown, width: 800, height: 600 });
    }

    await f.admin$(`update public.place_photos set hidden_at = now() where id = $1`, [shown]);

    for (const user of [explorerA, curA]) {
      expect(await thumbOf(user)).toBeNull();
    }
    // Once the hidden photo is shown again it is the first ready one by position; the photo
    // that is still being fetched (position 1) never counts.
    await f.admin$(`update public.place_photos set hidden_at = null where id = $1`, [hidden]);

    for (const user of [explorerA, curA]) {
      expect(await thumbOf(user)).toEqual({ photoId: hidden, width: 800, height: 600 });
    }
    expect(pending).not.toBe(hidden);
    await removeFromWantToSee(explorerA, placeId, deps());
    await removeFromWantToSee({ ...curA, role: "user" as const }, placeId, deps());
  });

  it("answers rate_limited without writing", async () => {
    const { placeIds } = await f.publishedCollection(curA, orgA);

    expect(await addToWantToSee(explorerA, placeIds[0]!, deps(false))).toEqual({
      status: "rate_limited",
      retryAfterSeconds: 30,
    });
    expect(
      await f.admin$(`select 1 from public.want_to_see_places where place_id = $1`, [placeIds[0]]),
    ).toEqual([]);
  });
});
