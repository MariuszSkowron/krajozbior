import "server-only";

import type { EventExclusion } from "@/features/catalog/domain/place";
import { publishedCollection } from "@/features/catalog/infrastructure/public-visibility";

import type { EventsReadRepository } from "../application/events-read-types";
import type { PublicEventStatus } from "../domain/event-notice";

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
const shownEvent = `e.status in ('announced', 'cancelled') and e.ends_at > ?`;

function toEvent(row: EventRow) {
  return {
    id: row.id,
    name: row.name,
    startsAt: new Date(row.startsAt),
    endsAt: new Date(row.endsAt),
    status: row.status,
  };
}

export const postgresEventsReadRepository: EventsReadRepository = {
  async listCollectionEvents(tx, collectionId, now, limit) {
    const rows = await tx.em.execute<EventRow[]>(
      `select ${eventColumns}
         from public.collection_events e
         join public.collections c on c.id = e.collection_id
         join public.organizations o on o.id = c.organization_id
        where e.collection_id = ? and ${publishedCollection} and ${shownEvent}
        order by e.starts_at, e.id
        limit ?`,
      [collectionId, now, limit],
    );

    return rows.map(toEvent);
  },

  async findPlaceEvents(tx, placeId, now, limit) {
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
    const rows = await tx.em.execute<(EventRow & { includesPlace: boolean })[]>(
      `select ${eventColumns}, ${includesPlace} as "includesPlace"
         from public.collection_places cp
         join public.collections c on c.id = cp.collection_id
         join public.organizations o on o.id = c.organization_id
         join public.collection_events e on e.collection_id = c.id
        where cp.place_id = ? and ${publishedCollection} and ${shownEvent}
          and (not ?::boolean or ${includesPlace})
        order by e.starts_at, e.id
        limit ?`,
      [placeId, placeId, now, onlyIncluding, placeId, limit],
    );

    return {
      exclusion: place.eventExclusion,
      events: rows.map((row) => ({ ...toEvent(row), includesPlace: row.includesPlace })),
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
