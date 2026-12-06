import { describe, expect, it } from "vitest";

import { describeEventFailure } from "@/app/curator/events-failure";

describe("describeEventFailure", () => {
  it("says a started draft can only be deleted, not that the event is running (M4)", () => {
    const failure = describeEventFailure(409, { error: "conflict", reason: "draft_started" });

    expect(failure.message).toBe("Początek szkicu już minął. Szkic możesz tylko usunąć.");
    expect(failure.stale).toBe(false);
  });

  it("asks to refresh the page when the state of the event changed, and marks the view stale", () => {
    const failure = describeEventFailure(409, { error: "conflict", reason: "event_state_changed" });

    expect(failure.message).toBe("Stan wydarzenia się zmienił. Odśwież stronę.");
    expect(failure.stale).toBe(true);
  });

  it("keeps the text of a running event for an announced one", () => {
    expect(describeEventFailure(409, { reason: "event_started" }).message).toContain("trwa");
  });
});
