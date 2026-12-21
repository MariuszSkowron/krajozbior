import type { EventExclusion } from "@/features/catalog/domain/place";
import type { TransactionContext } from "@/lib/db/user-context";

import type { CollectionEvent, HomeEvent, PlaceEvent, PublicEvent } from "../domain/event-notice";

// The public reading of events (E6-2). Public fields only: no organization, no version, no
// attendance, no drafts. The scope reaches a page only as `cardPlaceIds` of an announced event.
export type PlaceEventsView = Readonly<{
  exclusion: EventExclusion;
  events: readonly PlaceEvent[];
  /**
   * Announced events of the public collections of the place that have not ended and whose card
   * the place does not give: it is outside their scope, or it is marked (PW-1, D-K5-4). At most
   * `EVENT_BARS_LIMIT`, by start.
   */
  others: readonly PlaceOtherEventView[];
}>;

/** An announced event whose card the place does not give, with the places of its collection that do. */
export type PlaceOtherEventView = PublicEvent &
  Readonly<{
    collectionSlug: string;
    collectionTitle: string;
    /**
     * The places of the collection that give the card, in the order of the collection. The read is
     * capped (see `CARD_PLACES_READ_LIMIT`), and open places come first when it is.
     */
    cardPlaces: readonly {
      id: string;
      name: string;
      /** The last day of a closure ("YYYY-MM-DD"), or `null`; the page turns it into `closedUntil`. */
      unavailableUntil: string | null;
    }[];
  }>;

export interface EventsReadRepository {
  /**
   * Announced events of a published collection that have not ended (at most `limit`), then
   * cancelled ones (at most `cancelledLimit`), each part by start (D-W11-10). One transaction
   * reads the events and the places that give their card (D-W11-2).
   */
  listCollectionEvents(
    tx: TransactionContext,
    collectionId: string,
    now: Date,
    limit: number,
    cancelledLimit: number,
  ): Promise<readonly CollectionEvent[]>;
  /**
   * The mark of the place and the events of its public collections that have not ended: announced
   * ones first (at most `limit`), then cancelled ones (at most `cancelledLimit`).
   */
  findPlaceEvents(
    tx: TransactionContext,
    placeId: string,
    now: Date,
    limit: number,
    cancelledLimit: number,
  ): Promise<PlaceEventsView | null>;
  /** Events of the collections the signed-in account saved (the account is the context). */
  listSavedCollectionsEvents(
    tx: TransactionContext,
    now: Date,
    horizonEnd: Date,
    limit: number,
  ): Promise<readonly HomeEvent[]>;
}

export type EventsReadDeps = Readonly<{
  withGuestContext: <T>(work: (tx: TransactionContext) => Promise<T>) => Promise<T>;
  withUserContext: <T>(
    actor: { id: string },
    work: (tx: TransactionContext) => Promise<T>,
  ) => Promise<T>;
  repository: EventsReadRepository;
}>;
