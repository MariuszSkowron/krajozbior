import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  getPlaceEvents,
  listCollectionEvents,
  listMyUpcomingEvents,
} from "@/features/events/application/public-events";
import type { EventsReadDeps } from "@/features/events/application/events-read-types";
import { postgresEventsReadRepository } from "@/features/events/infrastructure/postgres-events-read-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import { albumFixtures, newUser } from "../support/album-fixtures";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E6-2: the public reading of events on the real database (spec E6, E6-S5, E6-Q8 A;
// docs/data-isolation.md). The use cases run on the real repository through a pooled connection
// of `krajozbior_app` (one connection, so a leaked context would show). A guest, an unrelated
// account and a curator of another organization see only announced or cancelled events of a
// published collection of an approved organization; the home page reads only the collections the
// account saved.
let db: ScratchDatabase;
let app: MikroORM;

const curA = newUser("cur-a");
const curB = newUser("cur-b");
const explorerA = newUser("explorer-a");
const explorerB = newUser("explorer-b");
let orgA = "";
let orgB = "";

const f = albumFixtures({ db: () => db, app: () => app });
const { admin$, as } = f;

const deps = (): EventsReadDeps => ({
  withGuestContext: (work) => runInGuestContext(app.em, work),
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  repository: postgresEventsReadRepository,
});

const asActor = (user: { id: string }) => ({ id: user.id, role: "user" as const });

let counter = 0;

type Made = { collectionId: string; placeIds: string[] };

// A published collection of `org` with `count` places, made by its curator.
const collectionOf = (curator: { id: string }, org: string, count = 2): Promise<Made> =>
  f.publishedCollection(curator, org, count);

// A draft event of a published collection made by the curator; `starts` and `ends` are intervals
// from now (a draft may be given any window before it is announced).
async function newEvent(
  curator: { id: string },
  made: Made,
  org: string,
  options: {
    scope?: "all_places" | "selected_places";
    announce?: boolean;
    places?: readonly string[];
    starts?: string;
    ends?: string;
  } = {},
): Promise<string> {
  const { scope = "all_places", announce = true } = options;

  counter += 1;

  const [row] = await as(
    curator,
    `insert into public.collection_events
       (collection_id, organization_id, name, starts_at, ends_at, scope, status)
     values (?, ?, ?, now() + ?::interval, now() + ?::interval, ?, 'draft') returning id`,
    [
      made.collectionId,
      org,
      `Wydarzenie ${counter}`,
      options.starts ?? "1 day",
      options.ends ?? "26 hours",
      scope,
    ],
  );
  const id = row!.id as string;

  for (const placeId of options.places ?? []) {
    await as(
      curator,
      `insert into public.collection_event_places (event_id, place_id, organization_id)
       values (?, ?, ?)`,
      [id, placeId, org],
    );
  }

  if (announce) {
    await as(
      curator,
      `update public.collection_events
          set status = 'announced', expected_attendance = 'up_to_100', version = version + 1
        where id = ? returning id`,
      [id],
    );
  }

  return id;
}

// Moves the window of an event around now as the superuser, with the time triggers off for this
// statement only (the application cannot put an event there: the start is frozen).
async function moveWindow(eventId: string, starts: string, ends: string): Promise<void> {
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

const cancel = (curator: { id: string }, eventId: string) =>
  as(
    curator,
    `update public.collection_events set status = 'cancelled', version = version + 1
      where id = ? returning id`,
    [eventId],
  );

const save = (actor: { id: string }, collectionId: string) =>
  as(
    actor,
    `insert into public.saved_collections (user_id, collection_id)
     values (app_current_user_id(), ?)`,
    [collectionId],
  );

const ids = (events: readonly { id: string }[]) => events.map((event) => event.id).sort();

describe("public reading of events with a special card", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_events_read");
    await db.migrate();
    await f.insertUsers([curA, curB, explorerA, explorerB]);
    orgA = await f.newOrganization("Gmina A", "gmina-a", [curA]);
    orgB = await f.newOrganization("Gmina B", "gmina-b", [curB]);
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  describe("collection page: a guest read", () => {
    it("shows an announced event with the public fields only", async () => {
      const made = await collectionOf(curA, orgA);
      const eventId = await newEvent(curA, made, orgA);
      const events = await listCollectionEvents(made.collectionId, deps());

      expect(ids(events)).toEqual([eventId]);
      // Nothing of the organization, the version or the attendance; the scope reaches the page as
      // the places that give the card (D-W11-1, D-W11-2), the description as it was written.
      expect(Object.keys(events[0]!).sort()).toEqual([
        "cardPlaceIds",
        "description",
        "endsAt",
        "id",
        "name",
        "scope",
        "startsAt",
        "status",
      ]);
      expect(events[0]!.startsAt).toBeInstanceOf(Date);
      expect(events[0]!.status).toBe("announced");
      expect(events[0]!.scope).toBe("all_places");
      expect(events[0]!.description).toBeNull();
      expect([...(events[0]!.cardPlaceIds ?? [])].sort()).toEqual([...made.placeIds].sort());
    });

    it("gives the description and the places of the scope of an announced event (selected places)", async () => {
      const made = await collectionOf(curA, orgA, 4);
      const [first, second] = made.placeIds;
      const eventId = await newEvent(curA, made, orgA, {
        scope: "selected_places",
        places: [first!, second!],
      });

      await as(
        curA,
        `update public.collection_events set description = ?, version = version + 1
          where id = ? returning id`,
        ["Spacer z latarnią\nZbiórka przy bramie", eventId],
      );

      const [event] = await listCollectionEvents(made.collectionId, deps());

      expect(event?.scope).toBe("selected_places");
      expect(event?.description).toBe("Spacer z latarnią\nZbiórka przy bramie");
      expect([...(event?.cardPlaceIds ?? [])].sort()).toEqual([first, second].sort());
    });

    it("leaves a marked place and a place that left the collection out of the places that give the card, with both scopes", async () => {
      const made = await collectionOf(curA, orgA, 4);
      const [worship, left, plain, other] = made.placeIds;
      const selected = await newEvent(curA, made, orgA, {
        scope: "selected_places",
        places: [worship!, left!, plain!],
      });
      const all = await newEvent(curA, made, orgA, {
        scope: "all_places",
        starts: "3 days",
        ends: "74 hours",
      });

      await as(curA, `update public.places set event_exclusion = 'worship' where id = ?`, [
        worship,
      ]);
      await as(
        curA,
        `delete from public.collection_places where collection_id = ? and place_id = ?`,
        [made.collectionId, left],
      );

      const events = await listCollectionEvents(made.collectionId, deps());
      const cardPlaces = (id: string) =>
        [...(events.find((event) => event.id === id)?.cardPlaceIds ?? [])].sort();

      expect(cardPlaces(selected)).toEqual([plain]);
      expect(cardPlaces(all)).toEqual([plain, other].sort());
    });

    it("gives neither a scope nor a description nor places for a cancelled event", async () => {
      const made = await collectionOf(curA, orgA, 2);
      const eventId = await newEvent(curA, made, orgA, {
        scope: "selected_places",
        places: [made.placeIds[0]!],
      });

      await as(
        curA,
        `update public.collection_events set description = 'Opis', version = version + 1
          where id = ? returning id`,
        [eventId],
      );
      await cancel(curA, eventId);

      const [event] = await listCollectionEvents(made.collectionId, deps());

      expect(event).toMatchObject({
        status: "cancelled",
        scope: null,
        description: null,
        cardPlaceIds: null,
      });
    });

    it("never reads the scope or the description of a draft, also in the context of its curator", async () => {
      const made = await collectionOf(curA, orgA, 2);

      await newEvent(curA, made, orgA, {
        announce: false,
        scope: "selected_places",
        places: [made.placeIds[0]!],
      });

      // The page reads as a guest: the draft of the own organization is not in the answer.
      expect(await listCollectionEvents(made.collectionId, deps())).toEqual([]);
      expect(
        await runInUserContext(app.em, asActor(curA), (tx) =>
          postgresEventsReadRepository.listCollectionEvents(
            tx,
            made.collectionId,
            new Date(),
            3,
            1,
          ),
        ),
      ).toEqual([]);
    });

    it("hides a draft from a guest, from the curator of another organization and from an explorer", async () => {
      const made = await collectionOf(curA, orgA);
      const draftId = await newEvent(curA, made, orgA, { announce: false });

      expect(await listCollectionEvents(made.collectionId, deps())).toEqual([]);

      // Raw statements as other accounts: the policy of the table hides the draft as well.
      for (const other of [curB, explorerA, explorerB]) {
        expect(
          await as(other, `select id from public.collection_events where id = ?`, [draftId]),
        ).toEqual([]);
      }

      // The curator of the organization still reads the own draft (policy), but the public reading
      // never returns it, even in the context of a signed-in curator.
      expect(
        await as(curA, `select id from public.collection_events where id = ?`, [draftId]),
      ).toHaveLength(1);
      expect(
        await getPlaceEvents(made.placeIds[0]!, deps()).then((view) => view?.events ?? []),
      ).toEqual([]);
    });

    it("hides the events of a collection that is withdrawn and of a suspended organization", async () => {
      const withdrawn = await collectionOf(curA, orgA);
      const withdrawnEvent = await newEvent(curA, withdrawn, orgA);

      expect(ids(await listCollectionEvents(withdrawn.collectionId, deps()))).toEqual([
        withdrawnEvent,
      ]);

      await f.setStatus(curA, withdrawn.collectionId, "draft");
      expect(await listCollectionEvents(withdrawn.collectionId, deps())).toEqual([]);
      expect(await getPlaceEvents(withdrawn.placeIds[0]!, deps())).toBeNull();

      const suspended = await collectionOf(curB, orgB);

      await newEvent(curB, suspended, orgB);
      await f.suspendOrganization(orgB);
      expect(await listCollectionEvents(suspended.collectionId, deps())).toEqual([]);
      await f.approveOrganization(orgB);
      expect(await listCollectionEvents(suspended.collectionId, deps())).toHaveLength(1);
    });

    it("shows a cancelled event that has not ended and no event that has ended", async () => {
      const made = await collectionOf(curA, orgA);
      const cancelled = await newEvent(curA, made, orgA);
      const ended = await newEvent(curA, made, orgA, { starts: "3 days", ends: "73 hours" });
      const running = await newEvent(curA, made, orgA, { starts: "5 days", ends: "121 hours" });

      await cancel(curA, cancelled);
      await moveWindow(ended, "-5 hours", "-3 hours");
      await moveWindow(running, "-1 hour", "1 hour");

      const events = await listCollectionEvents(made.collectionId, deps());

      expect(ids(events)).toEqual([cancelled, running].sort());
      expect(events.find((event) => event.id === cancelled)!.status).toBe("cancelled");
    });

    it("keeps an announced event on the list when three cancelled ones start earlier (Q5)", async () => {
      const made = await collectionOf(curA, orgA);
      const earlier: string[] = [];

      // Announced events of a collection do not overlap: one hour each, an hour apart.
      for (let index = 0; index < 3; index += 1) {
        earlier.push(
          await newEvent(curA, made, orgA, {
            starts: `${index * 2 + 1} hours`,
            ends: `${index * 2 + 2} hours`,
          }),
        );
      }

      const announced = await newEvent(curA, made, orgA, { starts: "3 days", ends: "74 hours" });

      for (const eventId of earlier) {
        await cancel(curA, eventId);
      }

      const events = await listCollectionEvents(made.collectionId, deps());

      // The announced event is first, then at most one cancelled event: the nearest.
      expect(events.map((event) => event.id)).toEqual([announced, earlier[0]]);
      expect(events.map((event) => event.status)).toEqual(["announced", "cancelled"]);
    });

    it("answers an address that is not an id with nothing and never reads", async () => {
      expect(await listCollectionEvents("not-an-id", deps())).toEqual([]);
      expect(await getPlaceEvents("not-an-id", deps())).toBeNull();
    });
  });

  describe("place page: a guest read", () => {
    it("tells which events include the place: all places, selected places, and none", async () => {
      const made = await collectionOf(curA, orgA, 3);
      const [inScope, outOfScope, third] = made.placeIds;
      const all = await newEvent(curA, made, orgA, { scope: "all_places" });
      const selected = await newEvent(curA, made, orgA, {
        scope: "selected_places",
        places: [inScope!],
        starts: "2 days",
        ends: "50 hours",
      });
      const includes = async (placeId: string) => {
        const view = await getPlaceEvents(placeId, deps());

        return Object.fromEntries(
          (view?.events ?? []).map((event) => [event.id, event.includesPlace]),
        );
      };

      expect(await includes(inScope!)).toEqual({ [all]: true, [selected]: true });
      // An unmarked place does not get an event whose scope leaves it out.
      expect(await includes(outOfScope!)).toEqual({ [all]: true });
      expect(await includes(third!)).toEqual({ [all]: true });
    });

    it("applies the limit after the scope: events of other places do not push out its own", async () => {
      const made = await collectionOf(curA, orgA, 2);
      const [first, second] = made.placeIds;
      const others: string[] = [];

      // Twelve earlier events that include only the other place, then one that includes this one.
      for (let index = 0; index < 12; index += 1) {
        others.push(
          await newEvent(curA, made, orgA, {
            scope: "selected_places",
            places: [second!],
            // Announced events of a collection do not overlap: one hour each, an hour apart.
            starts: `${index * 2 + 1} hours`,
            ends: `${index * 2 + 2} hours`,
          }),
        );
      }

      const own = await newEvent(curA, made, orgA, {
        scope: "selected_places",
        places: [first!],
        starts: "3 days",
        ends: "74 hours",
      });
      const view = await getPlaceEvents(first!, deps());

      expect(ids(view?.events ?? [])).toEqual([own]);
      expect(others).toHaveLength(12);

      // A marked place still sees them all: it only needs to know whether one of them runs.
      await as(curA, `update public.places set event_exclusion = 'worship' where id = ?`, [first]);

      const marked = await getPlaceEvents(first!, deps());

      expect(marked?.events.length).toBe(12);
    });

    it("keeps an announced event on the list when twelve cancelled ones start earlier (Q5)", async () => {
      const made = await collectionOf(curA, orgA, 2);
      const earlier: string[] = [];

      for (let index = 0; index < 12; index += 1) {
        earlier.push(
          await newEvent(curA, made, orgA, {
            starts: `${index * 2 + 1} hours`,
            ends: `${index * 2 + 2} hours`,
          }),
        );
      }

      const announced = await newEvent(curA, made, orgA, { starts: "5 days", ends: "122 hours" });

      for (const eventId of earlier) {
        await cancel(curA, eventId);
      }

      const view = await getPlaceEvents(made.placeIds[0]!, deps());

      expect(view?.events.map((event) => event.id)).toEqual([announced, earlier[0]]);
      expect(view?.events.map((event) => event.status)).toEqual(["announced", "cancelled"]);
    });

    it("returns the mark of the place and no event of a collection the place is not in", async () => {
      const made = await collectionOf(curA, orgA, 1);
      const other = await collectionOf(curA, orgA, 1);

      await newEvent(curA, other, orgA);
      await as(curA, `update public.places set event_exclusion = 'memorial' where id = ?`, [
        made.placeIds[0],
      ]);

      const view = await getPlaceEvents(made.placeIds[0]!, deps());

      expect(view).toEqual({ exclusion: "memorial", events: [], others: [] });
    });

    it("gives nothing for a place that lies in no public collection", async () => {
      const draft = await f.draftCollection(curA, orgA, 1);

      expect(await getPlaceEvents(draft.placeIds[0]!, deps())).toBeNull();
    });
  });

  // PW-1, D-K5-4: the events whose card the place does not give, with the places that do. Only
  // public data: the guest context, announced events of a published collection of an approved
  // organization, and places that are in the scope, still in the collection and not marked.
  describe("place page: the events whose card the place does not give (PW-1)", () => {
    const name = (placeId: string, text: string) =>
      as(curA, `update public.places set name = ? where id = ? returning id`, [text, placeId]);
    const othersOf = async (placeId: string) =>
      (await getPlaceEvents(placeId, deps()))?.others ?? [];

    it("lists the event for a place outside its scope, with the places that give the card", async () => {
      const made = await collectionOf(curA, orgA, 4);
      const [a, b, c, d] = made.placeIds as [string, string, string, string];

      await name(a, "Zamek");
      await name(b, "Baszta");
      await name(c, "Młyn");
      await name(d, "Stodoła");

      const eventId = await newEvent(curA, made, orgA, {
        scope: "selected_places",
        // Chosen out of the order of the collection: the answer follows the collection.
        places: [c, a],
      });
      const [other] = await othersOf(d);

      expect(other).toMatchObject({ id: eventId, status: "announced" });
      expect(other!.collectionTitle).toBe("Kolekcja");
      expect(other!.collectionSlug).toMatch(/^kolekcja-\d+$/);
      expect(other!.cardPlaces.map((place) => place.name)).toEqual(["Zamek", "Młyn"]);
      expect(Object.keys(other!).sort()).toEqual([
        "cardPlaces",
        "collectionSlug",
        "collectionTitle",
        "endsAt",
        "id",
        "name",
        "startsAt",
        "status",
      ]);

      // A place in the scope has the event among its own, and it is not an "other" one.
      expect(await othersOf(a)).toEqual([]);
      expect((await getPlaceEvents(a, deps()))?.events.map((event) => event.id)).toEqual([eventId]);
    });

    it("lists nothing for an unmarked place when the scope is all places", async () => {
      const made = await collectionOf(curA, orgA, 2);

      await newEvent(curA, made, orgA, { scope: "all_places" });

      expect(await othersOf(made.placeIds[0]!)).toEqual([]);
    });

    it("lists the event for a marked place even with all places, and leaves the marked place out", async () => {
      const made = await collectionOf(curA, orgA, 3);
      const [marked, open, other] = made.placeIds as [string, string, string];

      await name(open, "Otwarte");
      await name(other, "Inne");
      await name(marked, "Kościół");
      await admin$(`update public.places set event_exclusion = 'worship' where id = $1`, [marked]);

      const eventId = await newEvent(curA, made, orgA, { scope: "all_places" });
      const [listed] = await othersOf(marked);

      expect(listed?.id).toBe(eventId);
      expect(listed?.cardPlaces.map((place) => place.name)).toEqual(["Otwarte", "Inne"]);
    });

    it("does not list a marked place or a place taken out of the collection among those that give the card", async () => {
      const made = await collectionOf(curA, orgA, 4);
      const [first, marked, gone, outside] = made.placeIds as [string, string, string, string];

      await name(first, "Zostaje");

      const eventId = await newEvent(curA, made, orgA, {
        scope: "selected_places",
        places: [first, marked, gone],
      });

      // Marked and taken out of the collection after they were chosen: the rows of the scope stay.
      await admin$(`update public.places set event_exclusion = 'memorial' where id = $1`, [marked]);
      await admin$(`delete from public.collection_places where place_id = $1`, [gone]);

      const [listed] = await othersOf(outside);

      expect(listed?.id).toBe(eventId);
      expect(listed?.cardPlaces.map((place) => place.id)).toEqual([first]);
    });

    it("gives the last day of a closure as YYYY-MM-DD, and none for an open place", async () => {
      const made = await collectionOf(curA, orgA, 3);
      const [closed, open, outside] = made.placeIds as [string, string, string];

      await admin$(
        `update public.places
            set unavailable_until = public.app_warsaw_date(now()) + 10,
                unavailable_reason = 'works', unavailable_message = 'Trwa remont dachu wieży.'
          where id = $1`,
        [closed],
      );
      await newEvent(curA, made, orgA, { scope: "selected_places", places: [closed, open] });

      const [listed] = await othersOf(outside);
      const byId = Object.fromEntries(
        (listed?.cardPlaces ?? []).map((place) => [place.id, place.unavailableUntil]),
      );

      expect(byId[open]).toBeNull();
      expect(byId[closed]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("keeps the order of the collection and the limit of places read, open places first", async () => {
      const made = await collectionOf(curA, orgA, 2);

      // 70 more places in the collection after the first two; all are in the scope of the event.
      const extra: string[] = [];

      for (let position = 3; position <= 72; position += 1) {
        const [row] = await admin$<{ id: string }>(
          `insert into public.places (organization_id, name, latitude, longitude, visit_radius_m)
           values ($1, $2, 54.0, 18.0, 200) returning id`,
          [orgA, `Miejsce ${position}`],
        );

        await admin$(
          `insert into public.collection_places (collection_id, place_id, organization_id, position)
           values ($1, $2, $3, $4)`,
          [made.collectionId, row!.id, orgA, position],
        );
        extra.push(row!.id);
      }

      // The first place of the collection is closed; the read still names 60 places, open first.
      await admin$(
        `update public.places
            set unavailable_until = public.app_warsaw_date(now()) + 10,
                unavailable_reason = 'works', unavailable_message = 'Trwa remont dachu wieży.'
          where id = $1`,
        [made.placeIds[0]],
      );
      await newEvent(curA, made, orgA, {
        scope: "selected_places",
        places: [...made.placeIds.slice(0, 1), ...extra.slice(0, 69)],
      });

      const [listed] = await othersOf(made.placeIds[1]!);
      const positions = (listed?.cardPlaces ?? []).map((place) => place.name);

      expect(positions).toHaveLength(60);
      // Open places first: the closed place at the top of the collection fell out of the cap.
      expect(listed?.cardPlaces.some((place) => place.id === made.placeIds[0])).toBe(false);
    });

    it("does not count a closure that has ended as a closed place when the limit cuts the list", async () => {
      const made = await collectionOf(curA, orgA, 2);
      const extra: string[] = [];

      for (let position = 3; position <= 72; position += 1) {
        const [row] = await admin$<{ id: string }>(
          `insert into public.places (organization_id, name, latitude, longitude, visit_radius_m)
           values ($1, $2, 54.0, 18.0, 200) returning id`,
          [orgA, `Miejsce ${position}`],
        );

        await admin$(
          `insert into public.collection_places (collection_id, place_id, organization_id, position)
           values ($1, $2, $3, $4)`,
          [made.collectionId, row!.id, orgA, position],
        );
        extra.push(row!.id);
      }

      // The first place had a closure that ended yesterday: it is open, so its position decides.
      // The trigger refuses a last day in the past, so it is off for this one update only.
      await admin$(`alter table public.places disable trigger places_unavailability`);
      try {
        await admin$(
          `update public.places
              set unavailable_until = public.app_warsaw_date(now()) - 1,
                  unavailable_reason = 'works', unavailable_message = 'Remont się skończył.'
            where id = $1`,
          [made.placeIds[0]],
        );
      } finally {
        await admin$(`alter table public.places enable trigger places_unavailability`);
      }
      await newEvent(curA, made, orgA, {
        scope: "selected_places",
        places: [...made.placeIds.slice(0, 1), ...extra.slice(0, 69)],
      });

      const [listed] = await othersOf(made.placeIds[1]!);

      expect(listed?.cardPlaces).toHaveLength(60);
      expect(listed?.cardPlaces[0]?.id).toBe(made.placeIds[0]);
    });

    it("leaves out the events of a withdrawn collection of a place that is also in a published one", async () => {
      const first = await collectionOf(curA, orgA, 2);
      const second = await collectionOf(curA, orgA, 1);
      const [shared] = first.placeIds as [string];
      const [other] = first.placeIds.slice(1) as [string];

      // The place is also in the second collection, whose event has the scope "selected places"
      // without this place, so it would be listed as "other" if the collection were published.
      await admin$(
        `insert into public.collection_places (collection_id, place_id, organization_id, position)
         values ($1, $2, $3, 5)`,
        [second.collectionId, shared, orgA],
      );
      await newEvent(curA, second, orgA, {
        scope: "selected_places",
        places: [second.placeIds[0]!],
      });
      expect((await othersOf(shared)).map((event) => event.collectionTitle)).toHaveLength(1);

      await f.setStatus(curA, second.collectionId, "draft");

      expect(await othersOf(shared)).toEqual([]);

      // The same read in the context of the curator, whose policy also shows the events of the
      // withdrawn collection: only the condition of the query keeps it out of the public view.
      const asCurator: EventsReadDeps = {
        ...deps(),
        withGuestContext: (work) => runInUserContext(app.em, asActor(curA), work),
      };

      expect((await getPlaceEvents(shared, asCurator))?.others).toEqual([]);
      expect(await getPlaceEvents(other, deps())).not.toBeNull();
      expect(await getPlaceEvents(shared, deps())).not.toBeNull();
    });

    it("leaves out drafts, cancelled and ended events, a withdrawn collection and a suspended organization", async () => {
      const made = await collectionOf(curA, orgA, 2);
      const [inside, outside] = made.placeIds as [string, string];
      const options = { scope: "selected_places" as const, places: [inside] };
      const draft = await newEvent(curA, made, orgA, { ...options, announce: false });
      const cancelled = await newEvent(curA, made, orgA, {
        ...options,
        starts: "2 days",
        ends: "50 hours",
      });
      const ended = await newEvent(curA, made, orgA, {
        ...options,
        starts: "3 days",
        ends: "74 hours",
      });
      const live = await newEvent(curA, made, orgA, {
        ...options,
        starts: "5 days",
        ends: "122 hours",
      });

      await cancel(curA, cancelled);
      await moveWindow(ended, "-5 hours", "-3 hours");

      // The curator of the organization reads the draft (policy), the public reading never returns it.
      expect(
        await as(curA, `select id from public.collection_events where id = ?`, [draft]),
      ).toHaveLength(1);
      expect((await othersOf(outside)).map((event) => event.id)).toEqual([live]);

      await f.setStatus(curA, made.collectionId, "draft");
      expect(await getPlaceEvents(outside, deps())).toBeNull();
      await f.setStatus(curA, made.collectionId, "published");

      await f.suspendOrganization(orgA);
      expect(await getPlaceEvents(outside, deps())).toBeNull();
      await f.approveOrganization(orgA);
      expect((await othersOf(outside)).map((event) => event.id)).toEqual([live]);
    });

    it("keeps the events of another organization's collection apart", async () => {
      const mine = await collectionOf(curA, orgA, 2);
      const theirs = await collectionOf(curB, orgB, 2);

      await newEvent(curB, theirs, orgB, {
        scope: "selected_places",
        places: [theirs.placeIds[0]!],
      });

      expect(await othersOf(mine.placeIds[0]!)).toEqual([]);
      expect((await othersOf(theirs.placeIds[1]!)).map((event) => event.collectionTitle)).toEqual([
        "Kolekcja",
      ]);
    });

    it("lists at most three events, by start", async () => {
      const made = await collectionOf(curA, orgA, 2);
      const ids4: string[] = [];

      for (let index = 0; index < 4; index += 1) {
        ids4.push(
          await newEvent(curA, made, orgA, {
            scope: "selected_places",
            places: [made.placeIds[0]!],
            starts: `${index * 2 + 1} hours`,
            ends: `${index * 2 + 2} hours`,
          }),
        );
      }

      expect((await othersOf(made.placeIds[1]!)).map((event) => event.id)).toEqual(
        ids4.slice(0, 3),
      );
    });
  });

  describe("home page: the saved collections of the account", () => {
    it("is refused without a session and reads nothing", async () => {
      expect(await listMyUpcomingEvents(null, deps())).toEqual({ status: "unauthenticated" });
    });

    it("lists only the events of the collections this account saved", async () => {
      const mine = await collectionOf(curA, orgA);
      const notMine = await collectionOf(curA, orgA);
      const mineEvent = await newEvent(curA, mine, orgA, { starts: "1 day", ends: "26 hours" });

      await newEvent(curA, notMine, orgA);
      await save(explorerA, mine.collectionId);

      const result = await listMyUpcomingEvents(asActor(explorerA), deps());

      expect(result.status).toBe("ok");
      expect(result.status === "ok" ? ids(result.value) : []).toEqual([mineEvent]);
      const first = result.status === "ok" ? result.value[0]! : null;

      expect(first?.collectionTitle).toBe("Kolekcja");
      expect(first?.collectionSlug).toMatch(/^kolekcja-/);
    });

    it("does not show another account the saved collections of this one", async () => {
      const made = await collectionOf(curA, orgA);

      await newEvent(curA, made, orgA);
      await save(explorerA, made.collectionId);

      const other = await listMyUpcomingEvents(asActor(explorerB), deps());
      const curator = await listMyUpcomingEvents(asActor(curB), deps());

      expect(other.status === "ok" ? other.value : null).toEqual([]);
      expect(curator.status === "ok" ? curator.value : null).toEqual([]);
    });

    it("keeps to the horizon: running and within seven days, not later and not ended", async () => {
      const made = await collectionOf(curA, orgA);
      const running = await newEvent(curA, made, orgA, { starts: "10 days", ends: "245 hours" });
      const soon = await newEvent(curA, made, orgA, { starts: "6 days", ends: "145 hours" });
      const later = await newEvent(curA, made, orgA, { starts: "8 days", ends: "193 hours" });
      const ended = await newEvent(curA, made, orgA, { starts: "20 days", ends: "481 hours" });

      await moveWindow(running, "-1 hour", "1 hour");
      await moveWindow(ended, "-5 hours", "-3 hours");
      await save(explorerB, made.collectionId);

      const result = await listMyUpcomingEvents(asActor(explorerB), deps());
      const listed = result.status === "ok" ? ids(result.value) : [];

      expect(listed).toContain(running);
      expect(listed).toContain(soon);
      expect(listed).not.toContain(later);
      expect(listed).not.toContain(ended);
    });

    it("leaves out drafts, cancelled events and a collection that was withdrawn after the save", async () => {
      const made = await collectionOf(curA, orgA);
      const draft = await newEvent(curA, made, orgA, { announce: false });
      const cancelled = await newEvent(curA, made, orgA, { starts: "2 days", ends: "50 hours" });
      const kept = await newEvent(curA, made, orgA, { starts: "3 days", ends: "75 hours" });

      await cancel(curA, cancelled);
      await save(explorerA, made.collectionId);

      const before = await listMyUpcomingEvents(asActor(explorerA), deps());
      const listedBefore = before.status === "ok" ? ids(before.value) : [];

      expect(listedBefore).toContain(kept);
      expect(listedBefore).not.toContain(draft);
      expect(listedBefore).not.toContain(cancelled);

      await f.setStatus(curA, made.collectionId, "draft");

      const after = await listMyUpcomingEvents(asActor(explorerA), deps());

      expect(
        after.status === "ok" ? after.value.filter((event) => event.id === kept) : null,
      ).toEqual([]);
    });
  });

  it("leaves no context behind on the single connection", async () => {
    // The pool has one connection: after all the reads above a guest still has no user.
    const rows = await runInGuestContext(app.em, ({ em }) =>
      em.execute<{ id: string | null }[]>(`select app_current_user_id() as id`),
    );

    expect(rows).toEqual([{ id: null }]);
    expect(await admin$(`select 1 as one`)).toHaveLength(1);
  });
});
