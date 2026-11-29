import { describe, expect, it } from "vitest";

import {
  CLEAR_STATE_BODY,
  counterAnnouncement,
  draftBody,
  initialDraft,
} from "@/app/curator/place-unavailability-draft";

const TODAY = "2026-12-10";
const NONE = { until: null, reason: null, message: null } as const;
const ACTIVE = {
  until: "2027-01-15",
  reason: "works",
  message: "Trwa remont dachu wieży.",
} as const;
const EXPIRED = { until: "2026-11-01", reason: "seasonal", message: "Zamknięte na zimę." } as const;

describe("initialDraft", () => {
  it("opens with the stored state while it lasts", () => {
    expect(initialDraft(ACTIVE, TODAY)).toEqual({
      on: true,
      until: "2027-01-15",
      reason: "works",
      message: "Trwa remont dachu wieży.",
      touched: false,
    });
    // The last day is still a closed day.
    expect(initialDraft({ ...ACTIVE, until: TODAY }, TODAY).on).toBe(true);
  });

  it("opens blank and switched off without a state or after it expired", () => {
    const blank = { on: false, until: "", reason: "", message: "", touched: false };

    expect(initialDraft(NONE, TODAY)).toEqual(blank);
    expect(initialDraft(EXPIRED, TODAY)).toEqual(blank);
  });
});

describe("draftBody", () => {
  const draft = (patch: Partial<ReturnType<typeof initialDraft>>) => ({
    ...initialDraft(ACTIVE, TODAY),
    ...patch,
  });

  it("sends no state key when nothing was changed", () => {
    expect(draftBody(initialDraft(ACTIVE, TODAY), true)).toEqual({});
    expect(draftBody(initialDraft(EXPIRED, TODAY), false)).toEqual({});
    expect(draftBody(initialDraft(NONE, TODAY), false)).toEqual({});
  });

  it("sends the three fields when a switched-on state was changed", () => {
    expect(draftBody(draft({ touched: true, message: "Remont potrwa dłużej." }), true)).toEqual({
      unavailableUntil: "2027-01-15",
      unavailableReason: "works",
      unavailableMessage: "Remont potrwa dłużej.",
    });
  });

  it("takes the state away only when it lasted at the opening and the switch was turned off", () => {
    expect(draftBody(draft({ touched: true, on: false }), true)).toEqual(CLEAR_STATE_BODY);
    // An expired or empty state stays as stored: no key at all.
    expect(draftBody({ ...initialDraft(EXPIRED, TODAY), touched: true }, false)).toEqual({});
    expect(draftBody({ ...initialDraft(NONE, TODAY), touched: true }, false)).toEqual({});
  });

  it("sends a blank field as typed, so the server names it", () => {
    expect(
      draftBody({ on: true, until: "", reason: "", message: "", touched: true }, false),
    ).toEqual({ unavailableUntil: "", unavailableReason: "", unavailableMessage: "" });
  });
});

describe("counterAnnouncement", () => {
  it("is silent below the minimum and speaks only at the minimum and at the limit", () => {
    expect(counterAnnouncement(0, 10, 280)).toBe("");
    expect(counterAnnouncement(9, 10, 280)).toBe("");
    expect(counterAnnouncement(10, 10, 280)).toBe("Komunikat ma wystarczającą długość.");
    expect(counterAnnouncement(279, 10, 280)).toBe("Komunikat ma wystarczającą długość.");
    expect(counterAnnouncement(280, 10, 280)).toBe("Osiągnięto limit 280 znaków.");
  });
});
