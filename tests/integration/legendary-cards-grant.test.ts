import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CARD_CATEGORIES } from "@/features/events/domain/card-category";
import { MAX_CARDS_PER_DAY, MAX_TRAVEL_SPEED_MPS } from "@/features/events/domain/limits";
import { cardFixtures, LON, type PlaceSpec } from "../support/card-fixtures";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E6-3a: who gets a card for a visit on site, and when (spec E6, 5.3, D-E6-6, D-E6-7, D1, D2, W2,
// W3, W8). Visits go through the real function as `krajozbior_app`; the superuser connection
// prepares rows (a running event is inserted with triggers off, tests/support/card-fixtures.ts)
// and reads back. The boundaries of the window are tested by calling `grant_event_cards()` with
// a chosen moment from the superuser connection (no role of the application may call it).
let db: ScratchDatabase;

const f = cardFixtures({ db: () => db });
const { admin$ } = f;

const curator = f.newUser("curator-grant");

// A place about 11 km north of the default one: far beyond two radii of 50 m in no time.
const LAT_APART = 54.1;

let org = "";
let counter = 0;

// A fresh explorer for every test: the limit, the travel check and the held cards are per person.
async function explorer(): Promise<{ id: string; email: string }> {
  counter += 1;

  const user = f.newUser(`explorer-grant-${counter}`);

  await f.insertUsers([user]);

  return user;
}

const FAR: PlaceSpec = { latitude: 52.0, longitude: 18.0 };

// `grant_event_cards()` as the superuser at a chosen moment (an SQL expression), in a transaction
// that is rolled back. The visit id is empty: the function does not need it for these checks.
async function grantAt(userId: string, placeId: string, at: string) {
  return withClient(db.adminUrl, async (client) => {
    await client.query("begin");
    try {
      await client.query("select set_config('app.user_id', $1, true)", [userId]);

      const { rows } = await client.query<{
        o_cards: { granted: unknown[]; already_held: unknown[] };
        o_withheld: string | null;
      }>(`select * from public.grant_event_cards($1::uuid, null, $2::uuid, ${at})`, [
        userId,
        placeId,
      ]);

      return rows[0]!;
    } finally {
      await client.query("rollback");
    }
  });
}

const startOf = (eventId: string) =>
  `(select starts_at from public.collection_events where id = '${eventId}')`;
const endOf = (eventId: string) =>
  `(select ends_at from public.collection_events where id = '${eventId}')`;

const withdraw = (collectionId: string) =>
  admin$(`update public.collections set status = 'draft' where id = $1`, [collectionId]);

describe("who gets a legendary card for a visit on site", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_legendary_grant");
    await db.migrate();
    await f.insertUsers([curator]);
    org = await f.newOrganization("Gmina Karty", [curator]);
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  describe("the card", () => {
    it("is given for a visit in the window of an announced event, with copies of the text, the category and the collection", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org, [{ name: "Muzeum Nocne" }], {
        title: "Noc w mieście",
      });
      const eventId = await f.runningEvent(collectionId, org, {
        name: "Noc Muzeów 2026",
        category: "heritage",
      });
      const visit = await f.visit(user, placeIds[0]!);

      expect(visit).toMatchObject({ result: "recorded", cards_withheld: null });
      expect(visit.cards!.granted).toHaveLength(1);
      expect(visit.cards!.granted[0]).toMatchObject({ event_name: "Noc Muzeów 2026" });
      expect(visit.cards!.already_held).toEqual([]);

      const [card] = await f.cardsOf(user.id);
      const [{ visit_id, visited_at }] = await admin$<{ visit_id: string; visited_at: Date }>(
        `select id as visit_id, visited_at from public.visits where user_id = $1`,
        [user.id],
      );
      const [event] = await admin$<{ starts_at: Date; ends_at: Date }>(
        `select starts_at, ends_at from public.collection_events where id = $1`,
        [eventId],
      );

      expect(await f.cardsOf(user.id)).toHaveLength(1);
      expect(card).toMatchObject({
        id: visit.cards!.granted[0]!.card_id,
        event_id: eventId,
        place_id: placeIds[0],
        visit_id,
        collection_id: collectionId,
        event_name: "Noc Muzeów 2026",
        collection_title: "Noc w mieście",
        place_name: "Muzeum Nocne",
        card_category: "heritage",
        opened_at: null,
      });
      expect(card!.event_starts_at).toEqual(event!.starts_at);
      expect(card!.event_ends_at).toEqual(event!.ends_at);
      // The time of the visit and of the card is one moment, read after the lock (D-E6-1).
      expect(card!.granted_at).toEqual(visited_at);
    });

    it("keeps the copies when the collection and the place are renamed afterwards", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org, [{ name: "Stara nazwa" }], {
        title: "Stary tytuł",
      });

      await f.runningEvent(collectionId, org);
      await f.visit(user, placeIds[0]!);
      await admin$(`update public.collections set title = 'Nowy tytuł' where id = $1`, [
        collectionId,
      ]);
      await admin$(`update public.places set name = 'Nowa nazwa' where id = $1`, [placeIds[0]]);

      expect((await f.cardsOf(user.id))[0]).toMatchObject({
        collection_title: "Stary tytuł",
        place_name: "Stara nazwa",
      });
    });

    it("is not given before the start, after the end, for a cancelled event or for a draft", async () => {
      const user = await explorer();
      const before = await f.seedCollection(org);
      const after = await f.seedCollection(org);
      const cancelled = await f.seedCollection(org);
      const draft = await f.seedCollection(org);

      await f.runningEvent(before.collectionId, org, { starts: "1 minute", ends: "3 hours" });
      await f.runningEvent(after.collectionId, org, { starts: "-3 hours", ends: "-1 second" });
      await f.runningEvent(cancelled.collectionId, org, { status: "cancelled" });
      await f.runningEvent(draft.collectionId, org, { status: "draft" });

      for (const { placeIds } of [before, after, cancelled, draft]) {
        const visit = await f.visit(user, placeIds[0]!);

        expect(visit).toMatchObject({ result: "recorded", cards_withheld: null });
        expect(visit.cards).toEqual({ granted: [], already_held: [] });
      }
      expect(await f.cardsOf(user.id)).toEqual([]);
      expect(await f.visitsOf(user.id)).toBe(4);
    });

    it("counts the window as [start, end): a card at the start, none at the end", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org);
      const eventId = await f.runningEvent(collectionId, org);

      expect((await grantAt(user.id, placeIds[0]!, startOf(eventId))).o_cards.granted).toHaveLength(
        1,
      );
      expect(
        (await grantAt(user.id, placeIds[0]!, `${endOf(eventId)} - interval '1 microsecond'`))
          .o_cards.granted,
      ).toHaveLength(1);
      expect(
        (await grantAt(user.id, placeIds[0]!, `${startOf(eventId)} - interval '1 microsecond'`))
          .o_cards.granted,
      ).toEqual([]);
      expect((await grantAt(user.id, placeIds[0]!, endOf(eventId))).o_cards.granted).toEqual([]);
    });

    it("is not given for a visit from the past, and a later visit in the window gives it (docs#51)", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org);

      await f.runningEvent(collectionId, org);
      await withClient(db.urls.krajozbior_app, async (client) => {
        await client.query("begin");
        await client.query("select set_config('app.user_id', $1, true)", [user.id]);
        await client.query(
          `insert into public.visits (user_id, place_id, kind, date_precision)
           values (app_current_user_id(), $1, 'past', 'unknown')`,
          [placeIds[0]],
        );
        await client.query("commit");
      });
      expect(await f.cardsOf(user.id)).toEqual([]);

      expect((await f.visit(user, placeIds[0]!)).cards!.granted).toHaveLength(1);
    });

    it("is not given again for a repeated request with the same client_visit_id, and not returned as new", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org);

      await f.runningEvent(collectionId, org);

      const clientVisitId = randomUUID();
      const first = await f.visit(user, placeIds[0]!, { clientVisitId });
      const again = await f.visit(user, placeIds[0]!, { clientVisitId });

      expect(first.cards!.granted).toHaveLength(1);
      expect(again).toMatchObject({
        result: "recorded",
        cards: { granted: [], already_held: [] },
        cards_withheld: null,
      });
      expect(await f.cardsOf(user.id)).toHaveLength(1);
      expect(await f.visitsOf(user.id)).toBe(1);
    });

    it("is given for two events at once when the place is in two collections with a running event", async () => {
      const user = await explorer();
      const first = await f.seedCollection(org, [{}], { title: "Pierwsza" });
      const second = await f.seedCollection(org, [], { title: "Druga" });

      await f.addPlaceToCollection(second.collectionId, first.placeIds[0]!, org);
      await f.runningEvent(first.collectionId, org, { name: "Wydarzenie pierwsze" });
      await f.runningEvent(second.collectionId, org, { name: "Wydarzenie drugie" });

      const visit = await f.visit(user, first.placeIds[0]!);

      expect(visit.cards!.granted.map((card) => card.event_name).sort()).toEqual([
        "Wydarzenie drugie",
        "Wydarzenie pierwsze",
      ]);

      const cards = await f.cardsOf(user.id);

      expect(cards).toHaveLength(2);
      // One visit, two cards: `visit_id` is the same on both.
      expect(new Set(cards.map((card) => card.visit_id)).size).toBe(1);
      expect(new Set(cards.map((card) => card.collection_id))).toEqual(
        new Set([first.collectionId, second.collectionId]),
      );
    });
  });

  describe("the scope of the event", () => {
    it("gives a card only for a place of the scope when the scope is 'selected places'", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org, [{}, {}]);

      await f.runningEvent(collectionId, org, {
        scope: "selected_places",
        scopePlaceIds: [placeIds[0]!],
      });

      expect((await f.visit(user, placeIds[1]!)).cards!.granted).toEqual([]);
      expect((await f.visit(user, placeIds[0]!)).cards!.granted).toHaveLength(1);
    });

    it("gives no card for a place that is not in the collection of the event (also after it left the collection)", async () => {
      const user = await explorer();
      const withEvent = await f.seedCollection(org, [{}, {}]);
      const other = await f.seedCollection(org, [{}]);
      const leaving = withEvent.placeIds[1]!;

      await f.addPlaceToCollection(other.collectionId, leaving, org, 2);
      await f.runningEvent(withEvent.collectionId, org, {
        scope: "selected_places",
        scopePlaceIds: [withEvent.placeIds[0]!, leaving],
      });
      // The place of the scope leaves the collection of the event: its row of the scope stays.
      await admin$(
        `delete from public.collection_places where collection_id = $1 and place_id = $2`,
        [withEvent.collectionId, leaving],
      );

      expect((await f.visit(user, other.placeIds[0]!)).cards!.granted).toEqual([]);
      expect((await f.visit(user, leaving)).cards!.granted).toEqual([]);
      expect((await f.visit(user, withEvent.placeIds[0]!)).cards!.granted).toHaveLength(1);
    });

    it("gives no card for a place marked as a place of worship, memory or a military area, and no reason (D-E6-11)", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org, [{}, {}]);

      await f.runningEvent(collectionId, org);
      await admin$(`update public.places set event_exclusion = 'memorial' where id = $1`, [
        placeIds[0],
      ]);

      const marked = await f.visit(user, placeIds[0]!);

      expect(marked).toMatchObject({ result: "recorded", cards_withheld: null });
      expect(marked.cards).toEqual({ granted: [], already_held: [] });
      expect(await f.cardsOf(user.id)).toEqual([]);
      // Another place of the same collection still gives the card.
      expect((await f.visit(user, placeIds[1]!)).cards!.granted).toHaveLength(1);
    });
  });

  describe("the state of the collection and of the organization (W8)", () => {
    it("gives a card only from a published collection, although the policy of the owner lets a withdrawn one of the actor's organization through", async () => {
      const user = f.newUser("curator-visitor-w8");

      await f.insertUsers([user]);
      // The visitor is a member of the organization: `collections_owner_saves_select` lets the
      // owner role read a collection that was published once and is withdrawn now.
      const own = await f.newOrganization("Gmina W8", [user]);
      const published = await f.seedCollection(own, [{}], { title: "Opublikowana" });
      const withdrawn = await f.seedCollection(own, [], { title: "Wycofana" });

      await f.addPlaceToCollection(withdrawn.collectionId, published.placeIds[0]!, own);
      await f.runningEvent(published.collectionId, own, { name: "Z opublikowanej" });
      await f.runningEvent(withdrawn.collectionId, own, { name: "Z wycofanej" });
      await withdraw(withdrawn.collectionId);

      const visit = await f.visit(user, published.placeIds[0]!);

      expect(visit.cards!.granted.map((card) => card.event_name)).toEqual(["Z opublikowanej"]);
      expect((await f.cardsOf(user.id)).map((card) => card.event_name)).toEqual([
        "Z opublikowanej",
      ]);
    });

    it("gives nothing for an organization that is not approved, even if the function is asked directly", async () => {
      const user = await explorer();
      const suspended = await f.newOrganization("Gmina wstrzymana");
      const { collectionId, placeIds } = await f.seedCollection(suspended);

      await f.runningEvent(collectionId, suspended);
      await admin$(`update public.organizations set status = 'suspended' where id = $1`, [
        suspended,
      ]);

      // The visit function itself answers `not_found` for it, so the check is repeated inside.
      expect((await f.visit(user, placeIds[0]!)).result).toBe("not_found");
      expect((await grantAt(user.id, placeIds[0]!, "now()")).o_cards.granted).toEqual([]);
    });
  });

  describe("impossible travel (D-E6-6, W2)", () => {
    // The previous visit of the person counts only if its place is visible to the owner of the
    // tables: the collection of that place was withdrawn here, so the visit is skipped.
    async function setup() {
      const user = await explorer();
      const here = await f.seedCollection(org, [{}], { title: "Tutaj" });
      const hidden = await f.seedCollection(org, [FAR], { title: "Wycofana" });
      const visible = await f.seedCollection(org, [FAR], { title: "Widoczna" });

      await f.runningEvent(here.collectionId, org);

      return { user, here, hidden, visible };
    }

    it("passes when the newest previous visit is at a hidden place and there is no visible one (a)", async () => {
      const { user, here, hidden } = await setup();

      await f.visit(user, hidden.placeIds[0]!, { lat: 52.0, lon: 18.0 });
      await withdraw(hidden.collectionId);

      const visit = await f.visit(user, here.placeIds[0]!);

      expect(visit.result).toBe("recorded");
      expect(visit.cards_withheld).toBeNull();
      expect(visit.cards!.granted).toHaveLength(1);
    });

    it("takes an older visible visit when the newest one is hidden: far away means no card (b)", async () => {
      const { user, here, hidden, visible } = await setup();

      await f.visit(user, visible.placeIds[0]!, { lat: 52.0, lon: 18.0 });
      await f.visit(user, hidden.placeIds[0]!, { lat: 52.0, lon: 18.0 });
      await withdraw(hidden.collectionId);

      const visit = await f.visit(user, here.placeIds[0]!);

      expect(visit).toMatchObject({
        result: "recorded",
        cards_withheld: "implausible_travel",
        cards: { granted: [], already_held: [] },
      });
      expect(await f.visitsOf(user.id)).toBe(3);
      expect(await f.cardsOf(user.id)).toEqual([]);
    });

    it("takes an older visible visit when the newest one is hidden: close enough means a card (c)", async () => {
      const { user, here, hidden } = await setup();
      const near = await f.seedCollection(org, [{}], { title: "Obok" });

      await f.visit(user, near.placeIds[0]!);
      await f.visit(user, hidden.placeIds[0]!, { lat: 52.0, lon: 18.0 });
      await withdraw(hidden.collectionId);

      const visit = await f.visit(user, here.placeIds[0]!);

      expect(visit.cards_withheld).toBeNull();
      expect(visit.cards!.granted).toHaveLength(1);
    });

    it("gives the card when the places overlap (distance 0 in no time) and stops it for disjoint places in the same instant", async () => {
      const user = await explorer();
      const here = await f.seedCollection(org, [{}]);
      const apart = await f.seedCollection(org, [{ latitude: LAT_APART, longitude: LON }]);
      const overlapping = await f.seedCollection(org, [{}]);

      await f.runningEvent(here.collectionId, org);
      await f.visit(user, overlapping.placeIds[0]!);

      expect((await f.visit(user, here.placeIds[0]!)).cards!.granted).toHaveLength(1);

      const second = await explorer();

      await f.visit(second, apart.placeIds[0]!, { lat: LAT_APART, lon: LON });
      expect((await f.visit(second, here.placeIds[0]!)).cards_withheld).toBe("implausible_travel");
    });

    it("has the same speed in the function as in the domain", async () => {
      const [fn] = await admin$<{ prosrc: string }>(
        `select prosrc from pg_proc where proname = 'grant_event_cards'`,
      );
      const match = /c_max_travel_speed_mps constant double precision := ([\d.]+);/.exec(
        fn!.prosrc,
      );

      expect(Number(match?.[1])).toBe(MAX_TRAVEL_SPEED_MPS);
    });
  });

  describe("the daily limit (W3)", () => {
    it("has the same limit in the function as in the domain (and the same card categories in the check)", async () => {
      const [fn] = await admin$<{ prosrc: string }>(
        `select prosrc from pg_proc where proname = 'grant_event_cards'`,
      );
      const match = /c_max_cards_per_day constant integer := (\d+);/.exec(fn!.prosrc);
      const [{ definition }] = await admin$<{ definition: string }>(
        `select pg_get_constraintdef(oid) as definition from pg_constraint
          where conrelid = 'public.legendary_cards'::regclass and contype = 'c'
            and pg_get_constraintdef(oid) like '%card_category%'`,
      );

      expect(Number(match?.[1])).toBe(MAX_CARDS_PER_DAY);
      expect([...definition.matchAll(/'([a-z_]+)'::text/g)].map((m) => m[1]!).sort()).toEqual(
        [...CARD_CATEGORIES].sort(),
      );
    });

    // Two collections give two cards for one visit.
    async function twoCardsPlace() {
      const first = await f.seedCollection(org, [{}]);
      const second = await f.seedCollection(org, []);

      await f.addPlaceToCollection(second.collectionId, first.placeIds[0]!, org);
      await f.runningEvent(first.collectionId, org, { name: "Pierwsze" });
      await f.runningEvent(second.collectionId, org, { name: "Drugie" });

      return first.placeIds[0]!;
    }

    it("gives none of the two cards when only one would fit (all or nothing), and keeps the visit", async () => {
      const user = await explorer();
      const place = await twoCardsPlace();

      await f.insertCards(user.id, MAX_CARDS_PER_DAY - 1);

      const visit = await f.visit(user, place);

      expect(visit).toMatchObject({
        result: "recorded",
        cards_withheld: "daily_limit",
        cards: { granted: [], already_held: [] },
      });
      expect(await f.cardsOf(user.id)).toHaveLength(MAX_CARDS_PER_DAY - 1);
      expect(await f.visitsOf(user.id)).toBe(1);
    });

    it("gives the card of a visit that fits exactly into the limit", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org);

      await f.runningEvent(collectionId, org);
      await f.insertCards(user.id, MAX_CARDS_PER_DAY - 1);

      const visit = await f.visit(user, placeIds[0]!);

      expect(visit.cards_withheld).toBeNull();
      expect(visit.cards!.granted).toHaveLength(1);
      expect(await f.cardsOf(user.id)).toHaveLength(MAX_CARDS_PER_DAY);
    });

    it("does not count a card of the previous Polish day, and counts one from the first moment of the day", async () => {
      const dayStart = `date_trunc('day', now() at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw'`;
      const fill = (userId: string, at: string) =>
        admin$(
          `insert into public.legendary_cards
             (user_id, event_name, collection_title, place_name, card_category, event_starts_at,
              event_ends_at, granted_at)
           select $1, 'Stare', 'Kolekcja', 'Miejsce', 'krajozbior',
                  ${at} - interval '3 hours', ${at} - interval '1 hour', ${at}
             from generate_series(1, $2::int)`,
          [userId, MAX_CARDS_PER_DAY],
        );

      const yesterday = await explorer();
      const yesterdayPlace = await f.seedCollection(org);

      await f.runningEvent(yesterdayPlace.collectionId, org);
      await fill(yesterday.id, `(${dayStart}) - interval '1 microsecond'`);
      expect((await f.visit(yesterday, yesterdayPlace.placeIds[0]!)).cards!.granted).toHaveLength(
        1,
      );

      const midnight = await explorer();
      const midnightPlace = await f.seedCollection(org);

      await f.runningEvent(midnightPlace.collectionId, org);
      await fill(midnight.id, `(${dayStart})`);
      expect(await f.visit(midnight, midnightPlace.placeIds[0]!)).toMatchObject({
        cards_withheld: "daily_limit",
        cards: { granted: [], already_held: [] },
      });
    });
  });

  describe("a place closed for the time being (D1)", () => {
    const closeUntil = (placeId: string, day: string) =>
      admin$(
        `update public.places
            set unavailable_until = ${day}, unavailable_reason = 'works',
                unavailable_message = 'Zamknięte na czas remontu.'
          where id = $1`,
        [placeId],
      );

    it("gives no card on the last day of the closure, today in Poland, and no reason", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org);

      await f.runningEvent(collectionId, org);
      await closeUntil(placeIds[0]!, "public.app_warsaw_date(now())");

      const visit = await f.visit(user, placeIds[0]!);

      expect(visit).toMatchObject({
        result: "recorded",
        cards_withheld: null,
        cards: { granted: [], already_held: [] },
      });
      expect(await f.cardsOf(user.id)).toEqual([]);
      expect(await f.visitsOf(user.id)).toBe(1);
    });

    it("gives the card again the day after the last day of the closure", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org);

      await f.runningEvent(collectionId, org);
      // The trigger refuses a last day in the past for everybody (also the administrator), so it is
      // switched off for this one update, as the tests of the closure do (`expiredClosure()`).
      await admin$(`alter table public.places disable trigger places_unavailability`);
      try {
        await closeUntil(placeIds[0]!, "public.app_warsaw_date(now()) - 1");
      } finally {
        await admin$(`alter table public.places enable trigger places_unavailability`);
      }

      const visit = await f.visit(user, placeIds[0]!);

      expect(visit.cards_withheld).toBeNull();
      expect(visit.cards!.granted).toHaveLength(1);
    });
  });

  describe("a card the person already holds (D2)", () => {
    it("gives no new card for a second visit in the scope of the same event and names the event", async () => {
      const user = await explorer();
      const { collectionId, placeIds } = await f.seedCollection(org, [{}, {}]);

      await f.runningEvent(collectionId, org, { name: "Noc Muzeów" });
      expect((await f.visit(user, placeIds[0]!)).cards!.granted).toHaveLength(1);

      const second = await f.visit(user, placeIds[1]!);

      expect(second).toMatchObject({
        result: "recorded",
        cards: { granted: [], already_held: [{ event_name: "Noc Muzeów" }] },
        cards_withheld: null,
      });
      expect(await f.cardsOf(user.id)).toHaveLength(1);
    });

    it("gives the new card and names the held one in the same answer (mixed case)", async () => {
      const user = await explorer();
      const first = await f.seedCollection(org, [{}]);
      const second = await f.seedCollection(org, []);

      await f.addPlaceToCollection(second.collectionId, first.placeIds[0]!, org);

      const eventA = await f.runningEvent(first.collectionId, org, { name: "Pierwsze" });
      await f.runningEvent(second.collectionId, org, { name: "Drugie" });
      await admin$(
        `insert into public.legendary_cards
           (user_id, event_id, collection_id, event_name, collection_title, place_name,
            card_category, event_starts_at, event_ends_at, granted_at)
         select $1, $2, $3, 'Pierwsze', 'Kolekcja', 'Miejsce', 'culture_night',
                starts_at, ends_at, now() - interval '30 minutes'
           from public.collection_events where id = $2`,
        [user.id, eventA, first.collectionId],
      );

      const visit = await f.visit(user, first.placeIds[0]!);

      expect(visit.cards_withheld).toBeNull();
      expect(visit.cards!.granted.map((card) => card.event_name)).toEqual(["Drugie"]);
      expect(visit.cards!.already_held).toEqual([{ event_name: "Pierwsze" }]);
    });

    it("counts only the new card against the limit in the mixed case (9 cards, one of them for the held event)", async () => {
      const user = await explorer();
      const first = await f.seedCollection(org, [{}]);
      const second = await f.seedCollection(org, []);

      await f.addPlaceToCollection(second.collectionId, first.placeIds[0]!, org);

      const eventA = await f.runningEvent(first.collectionId, org, { name: "Pierwsze" });
      await f.runningEvent(second.collectionId, org, { name: "Drugie" });
      await f.insertCards(user.id, MAX_CARDS_PER_DAY - 2);
      await admin$(
        `insert into public.legendary_cards
           (user_id, event_id, collection_id, event_name, collection_title, place_name,
            card_category, event_starts_at, event_ends_at, granted_at)
         select $1, $2, $3, 'Pierwsze', 'Kolekcja', 'Miejsce', 'culture_night',
                starts_at, ends_at, now() - interval '30 minutes'
           from public.collection_events where id = $2`,
        [user.id, eventA, first.collectionId],
      );

      const visit = await f.visit(user, first.placeIds[0]!);

      expect(visit.cards_withheld).toBeNull();
      expect(visit.cards!.granted.map((card) => card.event_name)).toEqual(["Drugie"]);
      expect(visit.cards!.already_held).toEqual([{ event_name: "Pierwsze" }]);
      expect(await f.cardsOf(user.id)).toHaveLength(MAX_CARDS_PER_DAY);
    });
  });
});
