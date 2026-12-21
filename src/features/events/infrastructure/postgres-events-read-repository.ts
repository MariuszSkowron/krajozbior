import "server-only";

import { MAX_PLACES_PER_COLLECTION } from "@/features/catalog/domain/limits";
import type { EventExclusion } from "@/features/catalog/domain/place";
import { publishedCollection } from "@/features/catalog/infrastructure/public-visibility";

import type { TransactionContext } from "@/lib/db/user-context";

import type { EventsReadRepository } from "../application/events-read-types";
import { EVENT_BARS_LIMIT, type PublicEventStatus } from "../domain/event-notice";

// Raw SQL on the transaction of the use case. The policies of `collection_events` already limit a
// guest to announced or cancelled events of a published collection of an approved organization;
// the same conditions are spelled out here, so a change of a policy cannot open a draft by
// accident and the curator's own drafts never reach a page (a curator's policy shows more).
// Instants are read as `Date | string` and turned into a `Date`.
type EventRow = {
  id: string;
  name: string;
  startsAt: Date | string;
  endsAt: Date | string;
  status: PublicEventStatus;
};

const eventColumns = `e.id, e.name, e.starts_at as "startsAt", e.ends_at as "endsAt", e.status`;
// Announced events come before cancelled ones, each part ordered by its start (D-W11-10).
const announcedFirst = `order by (shown.status = 'cancelled'), shown."startsAt", shown.id`;

function toEvent(row: EventRow) {
  return {
    id: row.id,
    name: row.name,
    startsAt: new Date(row.startsAt),
    endsAt: new Date(row.endsAt),
    status: row.status,
  };
}

// "The place gives the card of the event" (D-W11-2, R4): not marked, and in the scope (every place
// of the collection for "all places"). One fragment for the collection page and the place page, so
// the two count the same places (D-K5-4). The event is `e`, the row of the collection's place `cp`,
// the place `p`; the collection and the event are checked by the caller.
const placeGivesCard = `p.event_exclusion = 'none'
                and (e.scope = 'all_places' or exists (
                  select
                    from public.collection_event_places ep
                   where ep.event_id = e.id and ep.place_id = cp.place_id
                ))`;

// How many places that give the card the place page reads for one event: it names at most five and
// says "more than five", so a few dozen are plenty; open places come first when there are more.
const CARD_PLACES_READ_LIMIT = 60;

type CollectionEventRow = EventRow & {
  scope: "all_places" | "selected_places" | null;
  description: string | null;
};

// The announced events of the public collections of the place whose card the place does not give
// (PW-1, D-K5-4): an unmarked place outside their scope, and every event for a marked one. The same
// transaction as the events of the place. Then, for them, the places of the collection that do
// give the card (the same fragment as the collection page).
async function findOtherEvents(
  tx: TransactionContext,
  placeId: string,
  now: Date,
  unmarked: boolean,
  includesPlace: string,
) {
  const rows = await tx.em.execute<
    (EventRow & { collectionSlug: string; collectionTitle: string })[]
  >(
    `select ${eventColumns}, c.slug as "collectionSlug", c.title as "collectionTitle"
       from public.collection_places cp
       join public.collections c on c.id = cp.collection_id
       join public.organizations o on o.id = c.organization_id
       join public.collection_events e on e.collection_id = c.id
      where cp.place_id = ? and ${publishedCollection}
        and e.status = 'announced' and e.ends_at > ?
        and not (?::boolean and ${includesPlace})
      order by e.starts_at, e.id
      limit ?`,
    [placeId, now, unmarked, placeId, EVENT_BARS_LIMIT],
  );

  if (rows.length === 0) {
    return [];
  }

  // Open places first, so the cap never hides the ones that surely give the card; the order of the
  // collection is restored below.
  const placeRows = await tx.em.execute<
    { eventId: string; placeId: string; name: string; unavailableUntil: string | null }[]
  >(
    `select ranked."eventId", ranked."placeId", ranked.name, ranked."unavailableUntil"
       from (
         select e.id as "eventId", p.id as "placeId", p.name,
                to_char(p.unavailable_until, 'YYYY-MM-DD') as "unavailableUntil",
                cp.position,
                row_number() over (
                  partition by e.id
                  order by coalesce(p.unavailable_until >= public.app_warsaw_date(now()), false),
                           cp.position, cp.place_id
                ) as pos
           from public.collection_events e
           join public.collections c on c.id = e.collection_id
           join public.organizations o on o.id = c.organization_id
           join public.collection_places cp on cp.collection_id = e.collection_id
           join public.places p on p.id = cp.place_id
          where e.id in (${rows.map(() => "?").join(", ")}) and e.status = 'announced'
            and ${publishedCollection}
            and ${placeGivesCard}
       ) ranked
      where ranked.pos <= ?
      order by ranked."eventId", ranked.position, ranked."placeId"`,
    [...rows.map((row) => row.id), CARD_PLACES_READ_LIMIT],
  );

  return rows.map((row) => ({
    ...toEvent(row),
    collectionSlug: row.collectionSlug,
    collectionTitle: row.collectionTitle,
    cardPlaces: placeRows
      .filter((placeRow) => placeRow.eventId === row.id)
      .map(({ placeId: id, name, unavailableUntil }) => ({ id, name, unavailableUntil })),
  }));
}

export const postgresEventsReadRepository: EventsReadRepository = {
  async listCollectionEvents(tx, collectionId, now, limit, cancelledLimit) {
    // Two parts with their own limits (D-W11-10). Only an announced event gives its scope and its
    // description (R3, R15): a cancelled one gives no card and shows no description.
    const part = (status: "announced" | "cancelled") => `(
        select ${eventColumns}, ${
          status === "announced" ? "e.scope, e.description" : "null as scope, null as description"
        }
          from public.collection_events e
          join public.collections c on c.id = e.collection_id
          join public.organizations o on o.id = c.organization_id
         where e.collection_id = ? and ${publishedCollection}
           and e.status = '${status}' and e.ends_at > ?
         order by e.starts_at, e.id
         limit ?
      )`;
    const rows = await tx.em.execute<CollectionEventRow[]>(
      `select * from (${part("announced")} union all ${part("cancelled")}) shown ${announcedFirst}`,
      [collectionId, now, limit, collectionId, now, cancelledLimit],
    );
    const announcedIds = rows.filter((row) => row.status === "announced").map((row) => row.id);
    // The places that give the card of each announced event: in the scope (every place of the
    // collection for "all places"), still in the collection, not marked (R4). The same transaction
    // as the events, so the two are consistent (D-W11-2). At most three events of 500 places.
    const cardRows =
      announcedIds.length === 0
        ? []
        : await tx.em.execute<{ eventId: string; placeId: string }[]>(
            `select e.id as "eventId", cp.place_id as "placeId"
               from public.collection_events e
               join public.collections c on c.id = e.collection_id
               join public.organizations o on o.id = c.organization_id
               join public.collection_places cp on cp.collection_id = e.collection_id
               join public.places p on p.id = cp.place_id
              where e.id in (${announcedIds.map(() => "?").join(", ")}) and e.status = 'announced'
                and ${publishedCollection}
                and ${placeGivesCard}
              order by e.id, cp.place_id
              limit ?`,
            [...announcedIds, MAX_PLACES_PER_COLLECTION * EVENT_BARS_LIMIT],
          );
    const cardPlaces = new Map<string, string[]>();

    for (const row of cardRows) {
      cardPlaces.set(row.eventId, [...(cardPlaces.get(row.eventId) ?? []), row.placeId]);
    }

    return rows.map((row) => ({
      ...toEvent(row),
      scope: row.scope,
      description: row.description,
      cardPlaceIds: row.status === "announced" ? (cardPlaces.get(row.id) ?? []) : null,
    }));
  },

  async findPlaceEvents(tx, placeId, now, limit, cancelledLimit) {
    const places = await tx.em.execute<{ eventExclusion: EventExclusion }[]>(
      `select p.event_exclusion as "eventExclusion"
         from public.places p
        where p.id = ?
          and exists (
            select
              from public.collection_places pcp
              join public.collections c on c.id = pcp.collection_id
              join public.organizations o on o.id = c.organization_id
             where pcp.place_id = p.id and ${publishedCollection}
          )`,
      [placeId],
    );
    const place = places[0];

    if (place === undefined) {
      return null;
    }

    // An unmarked place shows only the events whose scope includes it, so the limit is applied
    // after that condition (events of other places must not push them out). A marked place needs
    // every announced event of its collections: it only says whether one of them runs.
    const includesPlace = `(e.scope = 'all_places' or exists (
                select
                  from public.collection_event_places ep
                 where ep.event_id = e.id and ep.place_id = ?
              ))`;
    const onlyIncluding = place.eventExclusion === "none";
    // Announced events first, cancelled ones after them with their own limit (D-W11-10).
    const part = (status: "announced" | "cancelled") => `(
        select ${eventColumns}, ${includesPlace} as "includesPlace"
          from public.collection_places cp
          join public.collections c on c.id = cp.collection_id
          join public.organizations o on o.id = c.organization_id
          join public.collection_events e on e.collection_id = c.id
         where cp.place_id = ? and ${publishedCollection}
           and e.status = '${status}' and e.ends_at > ?
           and (not ?::boolean or ${includesPlace})
         order by e.starts_at, e.id
         limit ?
      )`;
    const rows = await tx.em.execute<(EventRow & { includesPlace: boolean })[]>(
      `select * from (${part("announced")} union all ${part("cancelled")}) shown ${announcedFirst}`,
      [
        placeId,
        placeId,
        now,
        onlyIncluding,
        placeId,
        limit,
        placeId,
        placeId,
        now,
        onlyIncluding,
        placeId,
        cancelledLimit,
      ],
    );

    return {
      exclusion: place.eventExclusion,
      events: rows.map((row) => ({ ...toEvent(row), includesPlace: row.includesPlace })),
      others: await findOtherEvents(tx, placeId, now, onlyIncluding, includesPlace),
    };
  },

  async listSavedCollectionsEvents(tx, now, horizonEnd, limit) {
    // The owner of a saved row is app_current_user_id(): no statement takes a user id.
    const rows = await tx.em.execute<
      (EventRow & { collectionSlug: string; collectionTitle: string })[]
    >(
      `select ${eventColumns}, c.slug as "collectionSlug", c.title as "collectionTitle"
         from public.saved_collections sc
         join public.collections c on c.id = sc.collection_id
         join public.organizations o on o.id = c.organization_id
         join public.collection_events e on e.collection_id = c.id
        where sc.user_id = app_current_user_id() and ${publishedCollection}
          and e.status = 'announced' and e.ends_at > ? and e.starts_at <= ?
        order by e.starts_at, e.id
        limit ?`,
      [now, horizonEnd, limit],
    );

    return rows.map((row) => ({
      ...toEvent(row),
      collectionSlug: row.collectionSlug,
      collectionTitle: row.collectionTitle,
    }));
  },
};
