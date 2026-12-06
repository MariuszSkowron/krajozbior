import { describe, expect, it } from "vitest";

import { EVENT_REFUSALS, eventRefusalOf } from "@/features/events/domain/event-refusal";

describe("eventRefusalOf", () => {
  it.each([
    ["collection_events_overlap", "overlapping_event"],
    ["collection_events_started", "event_started"],
    ["collection_event_places_started", "event_started"],
    ["collection_event_places_cancelled", "event_cancelled"],
    ["collection_events_ended", "event_ended"],
    ["collection_events_state", "event_cancelled"],
    ["collection_events_starts_in_past", "starts_in_past"],
    ["collection_events_collection_unpublished", "collection_not_published"],
    ["collection_events_scope_unmarked", "scope_empty"],
    ["collection_event_places_unmarked", "scope_empty"],
    ["collection_event_places_limit", "too_many_places"],
    ["collection_event_places_excluded", "place_excluded"],
    ["collection_event_places_not_in_collection", "place_not_in_collection"],
    ["collection_event_places_scope_hidden", "forbidden"],
  ])("maps the constraint %s to %s", (constraint, reason) => {
    expect(eventRefusalOf({ code: "23514", constraint })).toBe(reason);
    expect(EVENT_REFUSALS).toContain(reason);
  });

  it("follows the chain of causes", () => {
    expect(eventRefusalOf({ cause: { cause: { constraint: "collection_events_overlap" } } })).toBe(
      "overlapping_event",
    );
  });

  it("reads a refusal of the row policy as forbidden", () => {
    expect(eventRefusalOf({ code: "42501" })).toBe("forbidden");
  });

  it("does not take a foreign constraint or a plain error for a refusal", () => {
    expect(eventRefusalOf({ code: "23505", constraint: "collections_slug_key" })).toBeNull();
    expect(eventRefusalOf({ constraint: "constructor" })).toBeNull();
    expect(eventRefusalOf(new Error("boom"))).toBeNull();
    expect(eventRefusalOf(null)).toBeNull();
    expect(eventRefusalOf(undefined)).toBeNull();
  });
});
