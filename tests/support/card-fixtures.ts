import { randomUUID } from "node:crypto";

import { inAppTransaction, type AppTransaction } from "./app-client";
import { withClient, type ScratchDatabase } from "./database-harness";

// Fixtures of the legendary-card tests (E6-3a): users, organizations, published collections with
// places at chosen coordinates, running events and visits through the real function
// `record_on_site_visit()` as `krajozbior_app`. The superuser connection only prepares rows and
// reads back; an event that is already running cannot be made through the application (the start
// is frozen and an announced event starts in the future), so it is inserted with triggers off.
export type CardUser = { id: string; email: string };

export type PlaceSpec = {
  name?: string;
  latitude?: number;
  longitude?: number;
  radius?: number;
};

export type VisitRow = {
  result: string;
  distance_m: number | null;
  cards: {
    granted: { card_id: string; event_name: string }[];
    already_held: { event_name: string }[];
  } | null;
  cards_withheld: string | null;
};

export type RunningEventOptions = {
  name?: string;
  scope?: "all_places" | "selected_places";
  /** Places of the scope "selected places". */
  scopePlaceIds?: readonly string[];
  category?: string;
  /** Postgres intervals relative to now. The window is two hours around now by default. */
  starts?: string;
  ends?: string;
  status?: "announced" | "cancelled" | "draft";
};

export const LAT = 54.0;
export const LON = 18.0;

export function cardFixtures(source: { db: () => ScratchDatabase }) {
  let counter = 0;

  const admin$ = <T>(sql: string, params: unknown[] = []) =>
    withClient(
      source.db().adminUrl,
      async (client) => (await client.query(sql, params)).rows as T[],
    );

  const newUser = (name: string): CardUser => ({ id: randomUUID(), email: `${name}@example.com` });

  const insertUsers = async (users: readonly CardUser[]) => {
    for (const { id, email } of users) {
      await admin$(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
        id,
        email.split("@")[0],
        email,
      ]);
    }
  };

  const newOrganization = async (name: string, members: readonly CardUser[] = []) => {
    counter += 1;

    const [{ id }] = await admin$<{ id: string }>(
      `insert into public.organizations (name, slug, kind) values ($1, $2, 'municipality') returning id`,
      [name, `org-${counter}-${randomUUID().slice(0, 8)}`],
    );

    for (const member of members) {
      await admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [id, member.id],
      );
    }

    return id;
  };

  // A collection of `org` with the given places, in the order given (superuser, no policy).
  const seedCollection = async (
    org: string,
    places: readonly PlaceSpec[] = [{}],
    options: { published?: boolean; title?: string } = {},
  ): Promise<{ collectionId: string; placeIds: string[] }> => {
    counter += 1;

    const [{ id: collectionId }] = await admin$<{ id: string }>(
      `insert into public.collections (slug, organization_id, title, region, status)
       values ($1, $2, $3, 'pomorskie', $4) returning id`,
      [
        `kolekcja-${counter}-${randomUUID().slice(0, 8)}`,
        org,
        options.title ?? "Kolekcja nocna",
        options.published === false ? "draft" : "published",
      ],
    );
    const placeIds: string[] = [];

    for (const [index, place] of places.entries()) {
      const [{ id }] = await admin$<{ id: string }>(
        `insert into public.places (organization_id, name, latitude, longitude, visit_radius_m)
         values ($1, $2, $3, $4, $5) returning id`,
        [
          org,
          place.name ?? `Miejsce ${counter}-${index + 1}`,
          place.latitude ?? LAT,
          place.longitude ?? LON,
          place.radius ?? 50,
        ],
      );

      placeIds.push(id);
      await admin$(
        `insert into public.collection_places (collection_id, place_id, organization_id, position)
         values ($1, $2, $3, $4)`,
        [collectionId, id, org, index + 1],
      );
    }

    return { collectionId, placeIds };
  };

  // Puts an existing place into another collection (the place stays in the first one).
  const addPlaceToCollection = (collectionId: string, placeId: string, org: string, position = 1) =>
    admin$(
      `insert into public.collection_places (collection_id, place_id, organization_id, position)
       values ($1, $2, $3, $4)`,
      [collectionId, placeId, org, position],
    );

  // An event that is announced (or cancelled) and covers `now` (by default from an hour ago to an
  // hour ahead). Inserted by the superuser with `session_replication_role = replica`, so the
  // triggers that freeze the window and forbid a start in the past do not stand in the way.
  const runningEvent = async (
    collectionId: string,
    org: string,
    options: RunningEventOptions = {},
  ): Promise<string> => {
    const eventId = randomUUID();

    await withClient(source.db().adminUrl, async (client) => {
      await client.query("begin");
      await client.query("set local session_replication_role = replica");
      await client.query(
        `insert into public.collection_events
           (id, collection_id, organization_id, name, starts_at, ends_at, scope, status,
            card_category, expected_attendance)
         values ($1, $2, $3, $4, now() + $5::interval, now() + $6::interval, $7, $8, $9, 'up_to_100')`,
        [
          eventId,
          collectionId,
          org,
          options.name ?? "Noc Muzeów",
          options.starts ?? "-1 hour",
          options.ends ?? "1 hour",
          options.scope ?? "all_places",
          options.status ?? "announced",
          options.category ?? "culture_night",
        ],
      );
      for (const placeId of options.scopePlaceIds ?? []) {
        await client.query(
          `insert into public.collection_event_places (event_id, place_id, organization_id)
           values ($1, $2, $3)`,
          [eventId, placeId, org],
        );
      }
      await client.query("commit");
    });

    return eventId;
  };

  const callVisit = (
    tx: AppTransaction,
    placeId: string,
    options: { lat?: number; lon?: number; accuracy?: number; clientVisitId?: string } = {},
  ) =>
    tx.query<VisitRow>(
      `select * from public.record_on_site_visit($1::uuid, $2::float8, $3::float8, $4::float8, $5::uuid)`,
      [
        placeId,
        options.lat ?? LAT,
        options.lon ?? LON,
        options.accuracy ?? 10,
        options.clientVisitId ?? randomUUID(),
      ],
    );

  // One visit on site as `actor`, in its own transaction. Returns the only row of the result.
  const visit = async (
    actor: { id: string },
    placeId: string,
    options: { lat?: number; lon?: number; accuracy?: number; clientVisitId?: string } = {},
  ): Promise<VisitRow> =>
    (
      await inAppTransaction(source.db().urls.krajozbior_app, actor.id, (tx) =>
        callVisit(tx, placeId, options),
      )
    )[0]!;

  const cardsOf = (userId: string) =>
    admin$<{
      id: string;
      event_id: string | null;
      place_id: string | null;
      visit_id: string | null;
      collection_id: string | null;
      event_name: string;
      collection_title: string;
      place_name: string;
      card_category: string;
      event_starts_at: Date;
      event_ends_at: Date;
      granted_at: Date;
      opened_at: Date | null;
    }>(`select * from public.legendary_cards where user_id = $1 order by granted_at, id`, [userId]);

  // `count` cards of the person without any event, granted `hoursAgo` hours ago (a few seconds
  // apart): the way a test fills the daily limit.
  const insertCards = async (userId: string, count: number, hoursAgo = 0) => {
    for (let i = 0; i < count; i += 1) {
      await admin$(
        `insert into public.legendary_cards
           (user_id, event_name, collection_title, place_name, card_category, event_starts_at,
            event_ends_at, granted_at)
         values ($1, 'Stare wydarzenie', 'Kolekcja', 'Miejsce', 'krajozbior',
                 now() - ($2::int * interval '1 hour') - interval '3 hours',
                 now() - ($2::int * interval '1 hour') - interval '1 hour',
                 now() - ($2::int * interval '1 hour') - ($3::int * interval '1 second'))`,
        [userId, hoursAgo, i],
      );
    }
  };

  const visitsOf = async (userId: string) =>
    Number(
      (
        await admin$<{ n: string }>(`select count(*) as n from public.visits where user_id = $1`, [
          userId,
        ])
      )[0]!.n,
    );

  return {
    admin$,
    newUser,
    insertUsers,
    newOrganization,
    seedCollection,
    addPlaceToCollection,
    runningEvent,
    callVisit,
    visit,
    cardsOf,
    insertCards,
    visitsOf,
  };
}
