import { randomInt, randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import { postgresEventsRepository } from "@/features/events/infrastructure/postgres-events-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";

import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E6-1b: the routes of events of a curator through the real route modules (spec E6, 5.4, D-E6-12).
// The session, the switch and the log come from the test; the database is real and every write
// goes through `krajozbior_app`, so the policies and the triggers of E6-1a decide.
const state = vi.hoisted(() => ({
  session: null as { id: string; role: "user" | "admin" } | null,
  allow: true,
  enabled: false,
  logged: [] as unknown[],
  app: null as unknown as import("@mikro-orm/postgresql").MikroORM,
}));

vi.mock(
  "@/features/terms/infrastructure/terms-deps",
  () => import("../support/accepted-terms-deps"),
);
vi.mock("@/features/identity/infrastructure", () => ({
  getIdentityProvider: () => ({ getActor: async () => state.session }),
  getActionRateLimiter: () => ({ reserve: async () => ({ allowed: true }) }),
}));
vi.mock("@/features/events/infrastructure/events-deps", () => ({
  getEventDeps: () => ({
    withUserContext: (actor: { id: string }, work: never) =>
      runInUserContext(state.app.em, actor, work),
    withGuestContext: (work: never) => runInGuestContext(state.app.em, work),
    limiter: {
      reserve: async () =>
        state.allow ? { allowed: true } : { allowed: false, retryAfterSeconds: 7 },
    },
    repository: postgresCatalogRepository,
    random: (max: number) => randomInt(max),
    events: postgresEventsRepository,
    now: () => new Date(),
    announceEnabled: () => state.enabled,
    logAnnouncement: (entry: unknown) => state.logged.push(entry),
  }),
}));

let db: ScratchDatabase;
let app: MikroORM;
let collectionsRoute: typeof import("@/app/api/curator/collections/[collectionId]/events/route");
let eventRoute: typeof import("@/app/api/curator/collections/[collectionId]/events/[eventId]/route");
let announceRoute: typeof import("@/app/api/curator/collections/[collectionId]/events/[eventId]/announce/route");
let cancelRoute: typeof import("@/app/api/curator/collections/[collectionId]/events/[eventId]/cancel/route");
let placesRoute: typeof import("@/app/api/curator/collections/[collectionId]/events/[eventId]/places/route");

const user = (name: string) => ({ id: randomUUID(), email: `${name}@example.com` });
const curA = user("ev-cur-a");
const curB = user("ev-cur-b");
const explorer = user("ev-explorer");

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

let orgA = "";
let counter = 0;

async function seedCollection(placeCount: number, published = true) {
  counter += 1;

  const [{ id: collectionId }] = await admin$<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, region, status)
     values ($1, $2, 'Kolekcja', 'pomorskie', $3) returning id`,
    [`ev-kolekcja-${counter}`, orgA, published ? "published" : "draft"],
  );
  const placeIds = (
    await admin$<{ id: string }>(
      `insert into public.places (organization_id, name, latitude, longitude)
       select $1, 'Miejsce ' || g, 54.1, 18.7 from generate_series(1, $2::int) g returning id`,
      [orgA, placeCount],
    )
  ).map((row) => row.id);

  await admin$(
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     select $1, p, $2, o from unnest($3::uuid[]) with ordinality as t(p, o)`,
    [collectionId, orgA, placeIds],
  );

  return { collectionId, placeIds };
}

const iso = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();

const draft = (patch: Record<string, unknown> = {}) => ({
  name: "Noc Muzeów",
  description: "Muzea otwarte do późna.",
  startsAt: iso(48),
  endsAt: iso(54),
  scope: "selected_places",
  cardCategory: "culture_night",
  expectedAttendance: "up_to_100",
  ...patch,
});

type Params = { collectionId: string; eventId?: string };

const request = (method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/curator/collections/x/events", {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const ctx = ({ collectionId, eventId }: Params) => ({
  params: Promise.resolve({ collectionId, eventId: eventId ?? randomUUID() }),
});

const create = (collectionId: string, body: unknown = draft()) =>
  collectionsRoute.POST(request("POST", body), ctx({ collectionId }));
const patch = (p: Required<Params>, body: unknown) =>
  eventRoute.PATCH(request("PATCH", body), ctx(p));
const remove = (p: Required<Params>) => eventRoute.DELETE(request("DELETE"), ctx(p));
const announce = (p: Required<Params>, body: unknown) =>
  announceRoute.POST(request("POST", body), ctx(p));
const cancel = (p: Required<Params>, body: unknown) =>
  cancelRoute.POST(request("POST", body), ctx(p));
const putPlaces = (p: Required<Params>, body: unknown) =>
  placesRoute.PUT(request("PUT", body), ctx(p));

async function newDraft(collectionId: string, body: unknown = draft()) {
  const response = await create(collectionId, body);

  expect(response.status).toBe(201);

  const value = (await response.json()) as { id: string; version: number };

  return { collectionId, eventId: value.id, version: value.version };
}

async function statusOf(eventId: string) {
  return (
    await admin$<{ status: string; version: number }>(
      `select status, version from public.collection_events where id = $1`,
      [eventId],
    )
  )[0];
}

const scopeCount = async (eventId: string) =>
  Number(
    (
      await admin$<{ n: string }>(
        `select count(*) as n from public.collection_event_places where event_id = $1`,
        [eventId],
      )
    )[0]!.n,
  );

// Moves the window as the superuser with the time triggers off for this one statement (an event
// cannot get there through the application: the start is frozen).
async function moveWindow(eventId: string, starts: string, ends: string) {
  await withClient(db.adminUrl, async (client) => {
    await client.query("begin");
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events disable trigger ${trigger}`);
    }
    await client.query(
      `update public.collection_events
          set starts_at = now() + $2::interval, ends_at = now() + $3::interval where id = $1`,
      [eventId, starts, ends],
    );
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events enable trigger ${trigger}`);
    }
    await client.query("commit");
  });
}

describe("routes of events of a curator", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_curator_events");
    await db.migrate();

    for (const { id, email } of [curA, curB, explorer]) {
      await admin$(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
        id,
        email.split("@")[0],
        email,
      ]);
    }

    const org = async (slug: string, member: { id: string }) => {
      const [{ id }] = await admin$<{ id: string }>(
        `insert into public.organizations (name, slug, kind) values ($1, $1, 'municipality') returning id`,
        [slug],
      );

      await admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [id, member.id],
      );

      return id;
    };

    orgA = await org("ev-gmina-a", curA);
    await org("ev-gmina-b", curB);

    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
    state.app = app;
    collectionsRoute = await import("@/app/api/curator/collections/[collectionId]/events/route");
    eventRoute =
      await import("@/app/api/curator/collections/[collectionId]/events/[eventId]/route");
    announceRoute =
      await import("@/app/api/curator/collections/[collectionId]/events/[eventId]/announce/route");
    cancelRoute =
      await import("@/app/api/curator/collections/[collectionId]/events/[eventId]/cancel/route");
    placesRoute =
      await import("@/app/api/curator/collections/[collectionId]/events/[eventId]/places/route");
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  beforeEach(() => {
    state.session = { id: curA.id, role: "user" };
    state.allow = true;
    state.enabled = false;
    state.logged = [];
  });

  describe("refusals of access (every route)", () => {
    let target: Required<Params> & { version: number };

    beforeAll(async () => {
      const { collectionId } = await seedCollection(3);

      state.session = { id: curA.id, role: "user" };
      target = await newDraft(collectionId);
    });

    const calls: ReadonlyArray<readonly [string, (p: Required<Params>) => Promise<Response>]> = [
      ["PATCH", (p) => patch(p, { version: 1, name: "Nowa nazwa" })],
      ["DELETE", (p) => remove(p)],
      ["announce", (p) => announce(p, { version: 1 })],
      ["cancel", (p) => cancel(p, { version: 1 })],
      ["PUT places", (p) => putPlaces(p, { version: 1, placeIds: [] })],
    ];

    it.each(calls)("%s: a guest gets 401", async (_name, call) => {
      state.session = null;

      expect((await call(target)).status).toBe(401);
    });

    it.each(calls)("%s: an explorer without a membership gets 403", async (_name, call) => {
      state.session = { id: explorer.id, role: "user" };

      expect((await call(target)).status).toBe(403);
    });

    it.each(calls)("%s: a curator of another organization gets 404", async (_name, call) => {
      state.session = { id: curB.id, role: "user" };

      expect((await call(target)).status).toBe(404);
    });

    it("POST: a guest 401, an explorer 403, another organization 404, nothing created", async () => {
      state.session = null;
      expect((await create(target.collectionId)).status).toBe(401);

      state.session = { id: explorer.id, role: "user" };
      expect((await create(target.collectionId)).status).toBe(403);

      state.session = { id: curB.id, role: "user" };
      expect((await create(target.collectionId)).status).toBe(404);

      expect(
        await admin$(`select 1 from public.collection_events where collection_id = $1`, [
          target.collectionId,
        ]),
      ).toHaveLength(1);
    });

    it("refuses a foreign origin and a write over the limit", async () => {
      const foreign = await collectionsRoute.POST(
        request("POST", draft(), { origin: "https://evil.example" }),
        ctx({ collectionId: target.collectionId }),
      );

      expect(foreign.status).toBe(403);

      state.allow = false;

      const limited = await create(target.collectionId);

      expect(limited.status).toBe(429);
      expect(limited.headers.get("Retry-After")).toBe("7");
    });

    it("keeps the event of the other organization untouched", async () => {
      expect(await statusOf(target.eventId)).toEqual({ status: "draft", version: 1 });
    });
  });

  describe("draft, change, delete", () => {
    it("creates a draft, answers with Cache-Control private, and edits it before the start", async () => {
      const { collectionId } = await seedCollection(2);
      const response = await create(collectionId);

      expect(response.status).toBe(201);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");

      const created = (await response.json()) as { id: string; status: string; version: number };

      expect(created.status).toBe("draft");

      const changed = await patch(
        { collectionId, eventId: created.id },
        { version: created.version, name: "Noc Muzeów 2027", cardCategory: "heritage" },
      );

      expect(changed.status).toBe(200);
      expect(await changed.json()).toMatchObject({
        name: "Noc Muzeów 2027",
        cardCategory: "heritage",
        version: created.version + 1,
      });

      // A stale version.
      const stale = await patch(
        { collectionId, eventId: created.id },
        { version: created.version, name: "Jeszcze inna" },
      );

      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({ reason: "version_conflict" });
    });

    it("refuses an invalid event with the names of the fields", async () => {
      const { collectionId } = await seedCollection(1);
      const response = await create(collectionId, draft({ name: "ab", endsAt: iso(48.5) }));

      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: "invalid", fields: ["name", "endsAt"] });
    });

    it("refuses an event of a missing or malformed collection and malformed ids", async () => {
      expect((await create(randomUUID())).status).toBe(404);

      const bad = await collectionsRoute.POST(request("POST", draft()), {
        params: Promise.resolve({ collectionId: "nie-uuid" }),
      });

      expect(bad.status).toBe(404);
    });

    it("deletes a draft and nothing else is left", async () => {
      const { collectionId } = await seedCollection(1);
      const made = await newDraft(collectionId);

      expect((await remove(made)).status).toBe(204);
      expect(await statusOf(made.eventId)).toBeUndefined();
      expect((await remove(made)).status).toBe(404);
    });
  });

  describe("the switch and the announcement", () => {
    it("answers events_disabled while the switch is off and keeps the draft", async () => {
      const { collectionId, placeIds } = await seedCollection(2);
      const made = await newDraft(collectionId);

      await putPlaces(made, { version: made.version, placeIds: placeIds.slice(0, 1) });

      const response = await announce(made, { version: made.version + 1 });

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ reason: "events_disabled" });
      expect((await statusOf(made.eventId))?.status).toBe("draft");
    });

    it("announces with the switch on, logs a large event for the operator, and cancels it for good", async () => {
      state.enabled = true;

      const { collectionId, placeIds } = await seedCollection(2);
      const made = await newDraft(collectionId, draft({ expectedAttendance: "over_500" }));
      const placed = await putPlaces(made, { version: made.version, placeIds: [placeIds[0]] });
      const { version } = (await placed.json()) as { version: number };

      const announced = await announce(made, { version });

      expect(announced.status).toBe(200);
      expect(await announced.json()).toMatchObject({
        status: "announced",
        placeIds: [placeIds[0]],
      });
      expect(state.logged).toEqual([
        {
          eventId: made.eventId,
          expectedAttendance: "over_500",
          startsAt: expect.any(String),
        },
      ]);
      // The log has no person.
      expect(JSON.stringify(state.logged)).not.toContain(curA.id);

      // An announced event is not announced again, and it never goes back to a draft.
      const again = await announce(made, { version: version + 1 });

      expect(await again.json()).toMatchObject({ reason: "already_announced" });

      const cancelled = await cancel(made, { version: version + 1 });

      expect(cancelled.status).toBe(200);
      expect(await cancelled.json()).toMatchObject({ status: "cancelled" });

      const afterwards = await cancel(made, { version: version + 2 });

      expect(await afterwards.json()).toMatchObject({ reason: "event_cancelled" });
      expect((await patch(made, { version: version + 2, name: "Zmiana odwołanego" })).status).toBe(
        409,
      );

      // The scope of a cancelled event is frozen too: nothing is written (E6-1b, M2).
      const rescoped = await putPlaces(made, {
        version: version + 2,
        placeIds: [placeIds[0], placeIds[1]],
      });

      expect(rescoped.status).toBe(409);
      expect(await rescoped.json()).toMatchObject({ reason: "event_cancelled" });
      expect(await scopeCount(made.eventId)).toBe(1);
    });

    it("does not log a small event", async () => {
      state.enabled = true;

      const { collectionId, placeIds } = await seedCollection(1);
      const made = await newDraft(collectionId);
      const placed = await putPlaces(made, { version: made.version, placeIds });
      const { version } = (await placed.json()) as { version: number };

      expect((await announce(made, { version })).status).toBe(200);
      expect(state.logged).toEqual([]);
    });

    it("refuses to announce an event with no places, no range, or in an unpublished collection", async () => {
      state.enabled = true;

      const empty = await seedCollection(1);
      const noPlaces = await newDraft(empty.collectionId);

      expect(await (await announce(noPlaces, { version: noPlaces.version })).json()).toMatchObject({
        reason: "scope_empty",
      });

      const noRange = await newDraft(empty.collectionId, draft({ expectedAttendance: undefined }));

      expect(await (await announce(noRange, { version: noRange.version })).json()).toEqual({
        error: "invalid",
        fields: ["expectedAttendance"],
      });

      const unpublished = await seedCollection(1, false);
      const inDraft = await newDraft(unpublished.collectionId, draft({ scope: "all_places" }));

      expect(await (await announce(inDraft, { version: inDraft.version })).json()).toMatchObject({
        reason: "collection_not_published",
      });
    });

    it("refuses two overlapping announced events of one collection", async () => {
      state.enabled = true;

      const { collectionId } = await seedCollection(1);
      const first = await newDraft(collectionId, draft({ scope: "all_places" }));
      const second = await newDraft(collectionId, draft({ scope: "all_places" }));

      expect((await announce(first, { version: first.version })).status).toBe(200);

      const response = await announce(second, { version: second.version });

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ reason: "overlapping_event" });
      expect((await statusOf(second.eventId))?.status).toBe("draft");
    });
  });

  describe("time", () => {
    async function announcedAllPlaces() {
      state.enabled = true;

      const { collectionId } = await seedCollection(1);
      const made = await newDraft(collectionId, draft({ scope: "all_places" }));

      expect((await announce(made, { version: made.version })).status).toBe(200);

      return { ...made, version: made.version + 1 };
    }

    it("lets a running event be extended and nothing else, and refuses to delete it", async () => {
      const made = await announcedAllPlaces();

      await moveWindow(made.eventId, "-1 hour", "1 hour");

      const renamed = await patch(made, { version: made.version, name: "Inna nazwa" });

      expect(renamed.status).toBe(409);
      expect(await renamed.json()).toMatchObject({ reason: "event_started" });

      const shorter = await patch(made, {
        version: made.version,
        endsAt: new Date(Date.now() + 1800_000).toISOString(),
      });

      expect(shorter.status).toBe(400);

      const extended = await patch(made, {
        version: made.version,
        endsAt: new Date(Date.now() + 5 * 3600_000).toISOString(),
      });

      expect(extended.status).toBe(200);

      const removed = await remove(made);

      expect(removed.status).toBe(409);
      expect(await removed.json()).toMatchObject({ reason: "event_not_draft" });
      expect((await statusOf(made.eventId))?.status).toBe("announced");
    });

    it("refuses to delete an announced event before its start and a cancelled one (only a draft is deleted)", async () => {
      const announced = await announcedAllPlaces();
      const removedAnnounced = await remove(announced);

      expect(removedAnnounced.status).toBe(409);
      expect(await removedAnnounced.json()).toMatchObject({ reason: "event_not_draft" });
      expect((await statusOf(announced.eventId))?.status).toBe("announced");

      expect((await cancel(announced, { version: announced.version })).status).toBe(200);

      const removedCancelled = await remove(announced);

      expect(removedCancelled.status).toBe(409);
      expect(await removedCancelled.json()).toMatchObject({ reason: "event_not_draft" });
      expect((await statusOf(announced.eventId))?.status).toBe("cancelled");
    });

    it("refuses to change or cancel an ended event", async () => {
      const made = await announcedAllPlaces();

      await moveWindow(made.eventId, "-5 hours", "-3 hours");

      expect(
        await (await patch(made, { version: made.version, name: "Spóźniona" })).json(),
      ).toMatchObject({
        reason: "event_ended",
      });
      expect(await (await cancel(made, { version: made.version })).json()).toMatchObject({
        reason: "event_ended",
      });
    });
  });

  describe("places of an event (D-E6-12)", () => {
    it("saves 500 places in one write and refuses 501", async () => {
      const { collectionId, placeIds } = await seedCollection(500);
      const made = await newDraft(collectionId);
      const started = performance.now();
      const saved = await putPlaces(made, { version: made.version, placeIds });

      expect(saved.status).toBe(200);
      expect(performance.now() - started).toBeLessThan(5000);
      expect(await scopeCount(made.eventId)).toBe(500);

      const tooMany = await putPlaces(made, {
        version: made.version + 1,
        placeIds: [...placeIds, randomUUID()],
      });

      expect(tooMany.status).toBe(400);
      expect(await tooMany.json()).toEqual({ error: "too_many_places" });
      expect(await scopeCount(made.eventId)).toBe(500);
    });

    it("takes a body of 20 KB and refuses one over 32 KiB with 413", async () => {
      const { collectionId, placeIds } = await seedCollection(5);
      const made = await newDraft(collectionId);
      const big = await placesRoute.PUT(
        request("PUT", { version: made.version, placeIds, junk: "x".repeat(40_000) }),
        ctx(made),
      );

      expect(big.status).toBe(413);

      // 500 identifiers are about 20 KB: above the 16 KiB of the other routes.
      const wide = { version: made.version, placeIds, padding: "y".repeat(18_000) };
      const accepted = await placesRoute.PUT(request("PUT", wide), ctx(made));

      expect(accepted.status).toBe(200);
    });

    it("swaps 450 places for 450 others on an announced event in one write", async () => {
      state.enabled = true;

      const { collectionId, placeIds } = await seedCollection(500);
      const made = await newDraft(collectionId);
      const first = await putPlaces(made, {
        version: made.version,
        placeIds: placeIds.slice(0, 450),
      });
      const { version } = (await first.json()) as { version: number };

      expect((await announce(made, { version })).status).toBe(200);

      const swapped = await putPlaces(made, {
        version: version + 1,
        placeIds: placeIds.slice(50),
      });

      expect(swapped.status).toBe(200);
      expect(await scopeCount(made.eventId)).toBe(450);

      const [{ n }] = await admin$<{ n: string }>(
        `select count(*) as n from public.collection_event_places
          where event_id = $1 and place_id = any($2::uuid[])`,
        [made.eventId, placeIds.slice(50)],
      );

      expect(Number(n)).toBe(450);
    });

    it("refuses a marked place with its name and changes nothing", async () => {
      const { collectionId, placeIds } = await seedCollection(3);
      const made = await newDraft(collectionId);

      await admin$(`update public.places set event_exclusion = 'memorial' where id = $1`, [
        placeIds[2],
      ]);

      const response = await putPlaces(made, { version: made.version, placeIds });

      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({
        error: "conflict",
        reason: "place_excluded",
        places: ["Miejsce 3"],
      });
      expect(await scopeCount(made.eventId)).toBe(0);
      expect((await statusOf(made.eventId))?.version).toBe(made.version);
    });

    it("refuses a place outside the collection, an unknown place and a repeated one", async () => {
      const { collectionId, placeIds } = await seedCollection(2);
      const other = await seedCollection(1);
      const made = await newDraft(collectionId);

      for (const ids of [[other.placeIds[0]], [randomUUID()]]) {
        const response = await putPlaces(made, { version: made.version, placeIds: ids });

        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({ reason: "place_not_in_collection" });
      }

      const repeated = await putPlaces(made, {
        version: made.version,
        placeIds: [placeIds[0], placeIds[0]],
      });

      expect(repeated.status).toBe(400);
      expect(await scopeCount(made.eventId)).toBe(0);
    });

    it("takes identifiers written in capitals as the same places and refuses the same one in two spellings", async () => {
      const { collectionId, placeIds } = await seedCollection(2);
      const made = await newDraft(collectionId);

      const mixed = await putPlaces(made, {
        version: made.version,
        placeIds: placeIds.map((id) => id.toUpperCase()),
      });

      expect(mixed.status).toBe(200);
      expect(await scopeCount(made.eventId)).toBe(2);

      const { version } = (await mixed.json()) as { version: number };
      const twice = await putPlaces(made, {
        version,
        placeIds: [placeIds[0], placeIds[0].toUpperCase()],
      });

      expect(twice.status).toBe(400);
    });

    it("refuses a stale version, the scope all places, and an empty list for an announced event", async () => {
      state.enabled = true;

      const { collectionId, placeIds } = await seedCollection(2);
      const made = await newDraft(collectionId);
      const stale = await putPlaces(made, { version: made.version + 3, placeIds: [placeIds[0]] });

      expect(await stale.json()).toMatchObject({ reason: "version_conflict" });

      const all = await newDraft(collectionId, draft({ scope: "all_places" }));
      const refused = await putPlaces(all, { version: all.version, placeIds: [placeIds[0]] });

      expect(await refused.json()).toMatchObject({ reason: "scope_not_selected" });

      const saved = await putPlaces(made, { version: made.version, placeIds: [placeIds[0]] });
      const { version } = (await saved.json()) as { version: number };

      await announce(made, { version });

      const empty = await putPlaces(made, { version: version + 1, placeIds: [] });

      expect(empty.status).toBe(409);
      expect(await empty.json()).toMatchObject({ reason: "scope_empty" });
      expect(await scopeCount(made.eventId)).toBe(1);
    });

    it("refuses a change of the places of a started event", async () => {
      const { collectionId, placeIds } = await seedCollection(2);
      const made = await newDraft(collectionId);

      await moveWindow(made.eventId, "-1 hour", "1 hour");

      const response = await putPlaces(made, { version: made.version, placeIds: [placeIds[0]] });

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ reason: "draft_started" });

      // The same draft cannot be changed or announced either, and the reason is its own (M4).
      const renamed = await patch(made, { version: made.version, name: "Inna nazwa" });

      expect(renamed.status).toBe(409);
      expect(await renamed.json()).toMatchObject({ reason: "draft_started" });
    });

    it("lets a draft have an empty set of places", async () => {
      const { collectionId, placeIds } = await seedCollection(2);
      const made = await newDraft(collectionId);
      const saved = await putPlaces(made, { version: made.version, placeIds });
      const { version } = (await saved.json()) as { version: number };
      const cleared = await putPlaces(made, { version, placeIds: [] });

      expect(cleared.status).toBe(200);
      expect(await scopeCount(made.eventId)).toBe(0);
    });
  });
});
