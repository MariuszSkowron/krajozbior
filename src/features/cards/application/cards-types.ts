import type { PlaceCover } from "@/features/catalog/application/catalog-types";
import type { ActionRateLimiter } from "@/features/identity/domain/action-rate-limit";
import type { Actor } from "@/features/identity/domain/actor";
import type { TransactionContext } from "@/lib/db/user-context";

import type { CardCategory } from "@/features/events/domain/card-category";

// One legendary card in the stash of the signed-in explorer (spec E6, 5.2, 5.4). Only what the
// stash shows: no user id, no event id, no visit id. The texts are the copies the card keeps
// (D-E6-3), so the card is shown without the event, the collection or the place.
export type StashCard = Readonly<{
  id: string;
  eventName: string;
  collectionTitle: string;
  placeName: string;
  category: CardCategory;
  grantedAt: Date;
  /** `null`: the card is still sealed. */
  openedAt: Date | null;
  /** The place, only while it is public (a link to it must not lead to a missing page). */
  placeId: string | null;
  /** The first public photo of the place, or `null` (no photo, or the place is no longer public). */
  cover: PlaceCover | null;
}>;

/** The row of the read in the user context, before the place is looked at as a guest. */
export type StashCardRow = Readonly<{
  id: string;
  eventName: string;
  collectionTitle: string;
  placeName: string;
  category: CardCategory;
  grantedAt: Date;
  openedAt: Date | null;
  placeId: string | null;
}>;

/** A sealed card of the waiting room (Q2) before the collection is looked at as a guest. */
export type SealedCardRow = StashCardRow & Readonly<{ collectionId: string | null }>;

/**
 * A card that waits in the stash (D-W11-11, D-W11-12). `collectionSlug` is the address of the
 * collection the card came from while that collection is public; otherwise `null` (withdrawn,
 * removed, organization suspended, or the card has no collection any more).
 */
export type SealedCard = StashCard & Readonly<{ collectionSlug: string | null }>;

export type SealedStash = Readonly<{
  /** Newest first, at most MAX_CARDS_LISTED, sealed only. */
  cards: readonly SealedCard[];
  /** More sealed cards exist than are listed. */
  truncated: boolean;
}>;

/** Only numbers (E6-Q17): all the cards of the account, and those that are still sealed. */
export type CardCounts = Readonly<{ total: number; sealed: number }>;

/** What the guest context says about a place of a card: it is public, with its first photo. */
export type PublicPlaceOfCard = Readonly<{ cover: PlaceCover | null }>;

export type Stash = Readonly<{
  /** Newest first, at most MAX_CARDS_LISTED. */
  cards: readonly StashCard[];
  /** More cards exist than are listed. */
  truncated: boolean;
}>;

// All database access of the stash. Every method runs inside the context the use case opened, so
// the row policies decide what it sees or changes; no method takes a user id (the owner is
// app_current_user_id() in SQL).
export interface CardsRepository {
  /** The actor's own cards, newest first, at most `limit` rows. */
  listCards(tx: TransactionContext, limit: number): Promise<readonly StashCardRow[]>;
  /**
   * The actor's own cards that came from the given collection (D-E6-13), newest first, at most
   * `limit` rows. The collection is a copy kept on the card, so a withdrawn collection still
   * answers; a card of somebody else never does.
   */
  listCardsOfCollection(
    tx: TransactionContext,
    collectionId: string,
    limit: number,
  ): Promise<readonly StashCardRow[]>;
  /**
   * The actor's own cards that are still sealed (`opened_at is null`), newest first, at most
   * `limit` rows (D-W11-11): the filter stands in the read, so an old sealed card is never pushed
   * out by newer opened ones and no opened card leaves the database.
   */
  listSealedCards(tx: TransactionContext, limit: number): Promise<readonly SealedCardRow[]>;
  /**
   * The numbers on the profile (E6-Q17, D-W11-13): how many cards the actor owns, and how many of
   * them are still sealed.
   */
  countCards(tx: TransactionContext): Promise<CardCounts>;
  /**
   * Meant for the guest context: of the given collections, the address (`slug`) of those that are
   * public now (published, approved organization). A collection that is not in the map is not.
   */
  findPublicCollections(
    tx: TransactionContext,
    collectionIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
  /**
   * Of the given events, those the actor has a card of (D-W11-4): a subset of the input, nothing
   * about the cards of others. A card without an event (`event_id` is null) never matches.
   */
  listHeldEventIds(tx: TransactionContext, eventIds: readonly string[]): Promise<readonly string[]>;
  /**
   * Meant for the guest context: of the given places, those that are public now, with their first
   * public photo (what a guest sees; a hidden or not ready photo never shows, also not to the
   * owner of a card). A place that is not in the map is not public.
   */
  findPublicPlaces(
    tx: TransactionContext,
    placeIds: readonly string[],
  ): Promise<ReadonlyMap<string, PublicPlaceOfCard>>;
  /**
   * Marks the actor's own card as opened (the first time only; a repeat keeps the first moment).
   * `false`: no such card of the actor (a missing one and one of somebody else look the same).
   */
  markOpened(tx: TransactionContext, cardId: string): Promise<boolean>;
}

export type CardsDeps = Readonly<{
  withUserContext: <T>(
    actor: Pick<Actor, "id">,
    work: (tx: TransactionContext) => Promise<T>,
  ) => Promise<T>;
  withGuestContext: <T>(work: (tx: TransactionContext) => Promise<T>) => Promise<T>;
  limiter: ActionRateLimiter;
  repository: CardsRepository;
}>;

// The answer of every use case; a handler maps it to a status code.
export type CardsOutcome<T> =
  | Readonly<{ status: "ok"; value: T }>
  | Readonly<{ status: "unauthenticated" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "rate_limited"; retryAfterSeconds: number }>;
