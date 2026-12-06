import type { EventExclusion } from "@/features/catalog/domain/place";
import type { TransactionContext } from "@/lib/db/user-context";

import type { HomeEvent, PlaceEvent, PublicEvent } from "../domain/event-notice";

// The public reading of events (E6-2). Public fields only: no organization, no version, no
// attendance, no drafts, no rows of the scope.
export type PlaceEventsView = Readonly<{
  exclusion: EventExclusion;
  events: readonly PlaceEvent[];
}>;

export interface EventsReadRepository {
  /** Announced and cancelled events of a published collection that have not ended. */
  listCollectionEvents(
    tx: TransactionContext,
    collectionId: string,
    now: Date,
    limit: number,
  ): Promise<readonly PublicEvent[]>;
  /** The mark of the place and the events of its public collections that have not ended. */
  findPlaceEvents(
    tx: TransactionContext,
    placeId: string,
    now: Date,
    limit: number,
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
