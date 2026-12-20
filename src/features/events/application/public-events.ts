import { isUuid } from "@/features/catalog/domain/uuid";
import {
  AuthenticationRequiredError,
  requireActor,
  type Actor,
} from "@/features/identity/domain/actor";

import {
  EVENT_ANNOUNCE_HORIZON_MS,
  EVENT_BARS_LIMIT,
  HOME_EVENTS_LIMIT,
  type CollectionEvent,
  type HomeEvent,
} from "../domain/event-notice";
import { CANCELLED_BARS_LIMIT } from "../domain/limits";
import type { EventsReadDeps, PlaceEventsView } from "./events-read-types";

// The reading of events for the pages (E6-2). Collection and place: always the guest context
// (D-T4), so a signed-in curator sees exactly what a guest sees (no draft, no event of a draft
// collection). The home page: the context of the account, and only the collections that account
// saved (the policy of `saved_collections` is the second barrier). The clock is a parameter.

/**
 * Announced events of a published collection that have not ended, then the nearest cancelled one;
 * no draft. At most `EVENT_BARS_LIMIT` bars: a cancelled event only takes a bar that is left, so
 * no number of cancelled events hides an announced one (Q5, D-W11-10).
 */
export async function listCollectionEvents(
  collectionId: string,
  deps: EventsReadDeps,
  now: Date = new Date(),
): Promise<readonly CollectionEvent[]> {
  if (!isUuid(collectionId)) {
    return [];
  }

  const events = await deps.withGuestContext((tx) =>
    deps.repository.listCollectionEvents(
      tx,
      collectionId,
      now,
      EVENT_BARS_LIMIT,
      CANCELLED_BARS_LIMIT,
    ),
  );

  return events.slice(0, EVENT_BARS_LIMIT);
}

/** The mark and the events of the place; `null` when the place is not public. */
export async function getPlaceEvents(
  placeId: string,
  deps: EventsReadDeps,
  now: Date = new Date(),
): Promise<PlaceEventsView | null> {
  if (!isUuid(placeId)) {
    return null;
  }

  return deps.withGuestContext((tx) =>
    deps.repository.findPlaceEvents(tx, placeId, now, EVENT_BARS_LIMIT * 4, CANCELLED_BARS_LIMIT),
  );
}

export type HomeEventsResult =
  Readonly<{ status: "ok"; value: readonly HomeEvent[] }> | Readonly<{ status: "unauthenticated" }>;

/** Announced events in the saved collections of the account that run or start within seven days. */
export async function listMyUpcomingEvents(
  actor: Actor | null,
  deps: EventsReadDeps,
  now: Date = new Date(),
): Promise<HomeEventsResult> {
  let signedIn: Actor;

  try {
    signedIn = requireActor(actor);
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return { status: "unauthenticated" };
    }
    throw error;
  }

  const horizonEnd = new Date(now.getTime() + EVENT_ANNOUNCE_HORIZON_MS);
  const events = await deps.withUserContext(signedIn, (tx) =>
    deps.repository.listSavedCollectionsEvents(tx, now, horizonEnd, HOME_EVENTS_LIMIT),
  );

  return { status: "ok", value: events };
}
