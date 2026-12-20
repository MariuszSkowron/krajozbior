import "server-only";

import type { PlaceCover } from "@/features/catalog/application/catalog-types";
import { publishedCollection } from "@/features/catalog/infrastructure/public-visibility";

import type { CardsRepository, PublicPlaceOfCard, StashCardRow } from "../application/cards-types";
import type { CardCategory } from "@/features/events/domain/card-category";

// Raw SQL on the transaction of the use case. No statement takes a user id: the owner of a card
// is app_current_user_id(), and the row policies of `legendary_cards` (owner only; the owner may
// change nothing but `opened_at`) decide what is read or changed. The filter on `user_id` is
// spelled out too, so a policy that was widened by mistake would not widen the stash.

type CardRow = {
  id: string;
  eventName: string;
  collectionTitle: string;
  placeName: string;
  category: CardCategory;
  grantedAt: Date | string;
  openedAt: Date | string | null;
  placeId: string | null;
};

type PlaceRow = { placeId: string } & {
  [K in keyof PlaceCover]: PlaceCover[K] | null;
};

const toStashCardRow = (row: CardRow): StashCardRow => ({
  ...row,
  grantedAt: new Date(row.grantedAt),
  openedAt: row.openedAt === null ? null : new Date(row.openedAt),
});

export const postgresCardsRepository: CardsRepository = {
  async listCards(tx, limit) {
    const rows = await tx.em.execute<CardRow[]>(
      `select id, event_name as "eventName", collection_title as "collectionTitle",
              place_name as "placeName", card_category as category,
              granted_at as "grantedAt", opened_at as "openedAt", place_id as "placeId"
         from public.legendary_cards
        where user_id = app_current_user_id()
        order by granted_at desc, id
        limit ?`,
      [limit],
    );

    return rows.map(toStashCardRow);
  },

  async listCardsOfCollection(tx, collectionId, limit) {
    const rows = await tx.em.execute<CardRow[]>(
      `select id, event_name as "eventName", collection_title as "collectionTitle",
              place_name as "placeName", card_category as category,
              granted_at as "grantedAt", opened_at as "openedAt", place_id as "placeId"
         from public.legendary_cards
        where user_id = app_current_user_id() and collection_id = ?::uuid
        order by granted_at desc, id
        limit ?`,
      [collectionId, limit],
    );

    return rows.map(toStashCardRow);
  },

  async listSealedCards(tx, limit) {
    const rows = await tx.em.execute<(CardRow & { collectionId: string | null })[]>(
      `select id, event_name as "eventName", collection_title as "collectionTitle",
              place_name as "placeName", card_category as category,
              granted_at as "grantedAt", opened_at as "openedAt", place_id as "placeId",
              collection_id as "collectionId"
         from public.legendary_cards
        where user_id = app_current_user_id() and opened_at is null
        order by granted_at desc, id
        limit ?`,
      [limit],
    );

    return rows.map((row) => ({ ...toStashCardRow(row), collectionId: row.collectionId }));
  },

  async countCards(tx) {
    // Only numbers leave the database: no date, no place, no event (E6-Q17).
    const rows = await tx.em.execute<{ total: string; sealed: string }[]>(
      `select count(*)::text as total, (count(*) filter (where opened_at is null))::text as sealed
         from public.legendary_cards
        where user_id = app_current_user_id()`,
    );

    return { total: Number(rows[0]?.total ?? 0), sealed: Number(rows[0]?.sealed ?? 0) };
  },

  async findPublicCollections(tx, collectionIds) {
    // Guest context: the address of a collection that a guest can open (published collection of
    // an approved organization). The slug of a public collection is public.
    const rows = await tx.em.execute<{ id: string; slug: string }[]>(
      `select c.id, c.slug
         from public.collections c
         join public.organizations o on o.id = c.organization_id
        where c.id = any(array[?]::uuid[]) and ${publishedCollection}`,
      [collectionIds],
    );

    return new Map(rows.map((row) => [row.id, row.slug]));
  },

  async listHeldEventIds(tx, eventIds) {
    // Only identifiers of the input come back, and only for the own cards: `= any(...)` leaves out
    // a card whose event is gone (`event_id` is null).
    const rows = await tx.em.execute<{ eventId: string }[]>(
      `select distinct event_id as "eventId"
         from public.legendary_cards
        where user_id = app_current_user_id() and event_id = any(array[?]::uuid[])`,
      [eventIds],
    );

    return rows.map((row) => row.eventId);
  },

  async findPublicPlaces(tx, placeIds) {
    // Guest context: the place is what a guest sees (a published collection of an approved
    // organization), and the photo is the first ready one by position. The row policy of
    // `place_photos` leaves out a photo hidden by moderation; the application role has no grant
    // on the `hidden_*` columns, so the query cannot name them.
    const rows = await tx.em.execute<PlaceRow[]>(
      `select p.id as "placeId", ph.id as "photoId", ph.width, ph.height,
              ph.alt_text as "altText", ph.title, ph.author_text as "authorText",
              ph.author_url as "authorUrl", ph.source_url as "sourceUrl",
              ph.source_kind as "sourceKind", ph.license_code as "licenseCode",
              ph.license_url as "licenseUrl", ph.license_label as "licenseLabel"
         from unnest(array[?]::uuid[]) as ids(id)
         join public.places p on p.id = ids.id
         left join lateral (
           select x.id, x.width, x.height, x.alt_text, x.title, x.author_text, x.author_url,
                  x.source_url, x.source_kind, x.license_code, x.license_url, x.license_label
             from public.place_photos x
            where x.place_id = p.id and x.file_state = 'ready' and x.storage_key is not null
            order by x.position
            limit 1
         ) ph on true
        where exists (
            select
              from public.collection_places cp
              join public.collections c on c.id = cp.collection_id
              join public.organizations o on o.id = c.organization_id
             where cp.place_id = p.id
               and c.status = 'published'
               and o.status = 'approved'
          )`,
      [placeIds],
    );

    return new Map<string, PublicPlaceOfCard>(
      rows.map(({ placeId, ...cover }) => [
        placeId,
        { cover: cover.photoId === null ? null : (cover as PlaceCover) },
      ]),
    );
  },

  async markOpened(tx, cardId) {
    // `coalesce` keeps the first moment, so a repeat changes nothing and `opened_at` never goes
    // back (the policy demands it is not null, the table demands it is not before `granted_at`).
    const rows = await tx.em.execute<{ id: string }[]>(
      `update public.legendary_cards
          set opened_at = coalesce(opened_at, clock_timestamp())
        where id = ?::uuid and user_id = app_current_user_id()
        returning id`,
      [cardId],
    );

    return rows.length > 0;
  },
};
