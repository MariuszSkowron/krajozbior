import type { EventExclusion } from "@/features/catalog/domain/place";
import type { TransactionContext } from "@/lib/db/user-context";

import type { CollectionEvent, HomeEvent, PlaceEvent } from "../domain/event-notice";

// The public reading of events (E6-2). Public fields only: no organization, no version, no
// attendance, no drafts. The scope reaches a page only as `cardPlaceIds` of an announced event.
export type PlaceEventsView = Readonly<{
  exclusion: EventExclusion;
  events: readonly PlaceEvent[];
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
