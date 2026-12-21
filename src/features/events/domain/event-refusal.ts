// What the database says "no" to, as a reason the panel can explain (spec E6, 5.4, D-E6-4,
// D-E6-5, D-E6-11, D-E6-12). The triggers of Migration20261205210000_collection_events raise
// errors with the name of a constraint; this maps each name to one reason. Pure, so every name is
// tested without a database.

export const EVENT_REFUSALS = [
  "overlapping_event",
  "event_started",
  "event_not_draft",
  "event_ended",
  "event_cancelled",
  "event_state_changed",
  "starts_in_past",
  "collection_not_published",
  "scope_empty",
  "too_many_places",
  "place_excluded",
  "place_not_in_collection",
  "forbidden",
] as const;

export type EventRefusal = (typeof EVENT_REFUSALS)[number];

const BY_CONSTRAINT: Readonly<Record<string, EventRefusal>> = {
  collection_events_overlap: "overlapping_event",
  collection_events_started: "event_started",
  collection_events_not_draft: "event_not_draft",
  collection_event_places_started: "event_started",
  collection_event_places_cancelled: "event_cancelled",
  collection_events_ended: "event_ended",
  collection_events_state: "event_cancelled",
  collection_events_starts_in_past: "starts_in_past",
  collection_events_collection_unpublished: "collection_not_published",
  collection_events_scope_unmarked: "scope_empty",
  collection_event_places_unmarked: "scope_empty",
  collection_event_places_limit: "too_many_places",
  collection_event_places_excluded: "place_excluded",
  collection_event_places_not_in_collection: "place_not_in_collection",
  collection_event_places_scope_hidden: "forbidden",
};

type DatabaseErrorLike = Readonly<{
  code?: unknown;
  constraint?: unknown;
  message?: unknown;
  cause?: unknown;
}>;

// The state guard answers with one constraint for every refused change of the state. An announced
// event taken back to a draft is not a cancelled event: it means the panel shows an old state
// (the guard says so in this sentence, Migration20261205210000_collection_events).
const BACK_TO_DRAFT = "not taken back to a draft";

/**
 * The reason behind a database error of an event, or `null` for an error that is not a refusal
 * (a real failure). The driver error may be wrapped, so the chain of causes is followed; a
 * refusal by the row policy (`42501`) means the writer may not touch the row.
 */
export function eventRefusalOf(error: unknown): EventRefusal | null {
  const { code, constraint, message, cause } = (error ?? {}) as DatabaseErrorLike;

  if (
    constraint === "collection_events_state" &&
    typeof message === "string" &&
    message.includes(BACK_TO_DRAFT)
  ) {
    return "event_state_changed";
  }

  if (typeof constraint === "string" && Object.hasOwn(BY_CONSTRAINT, constraint)) {
    return BY_CONSTRAINT[constraint];
  }

  if (code === "42501") {
    return "forbidden";
  }

  return cause === undefined ? null : eventRefusalOf(cause);
}
