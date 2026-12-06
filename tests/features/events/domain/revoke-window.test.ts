import { describe, expect, it } from "vitest";

import { parseRevokeWindow } from "@/features/events/domain/revoke-window";

const NOW = new Date("2026-05-17T10:00:00.000Z");

describe("parseRevokeWindow", () => {
  it("builds the Date objects and the text of the audit from the same moments", () => {
    const result = parseRevokeWindow("2026-05-16T17:00:00Z", "2026-05-16T19:30:00.123Z", NOW);

    expect(result).toEqual({
      ok: true,
      window: {
        from: new Date("2026-05-16T17:00:00.000Z"),
        to: new Date("2026-05-16T19:30:00.123Z"),
        fromIso: "2026-05-16T17:00:00.000Z",
        toIso: "2026-05-16T19:30:00.123Z",
      },
    });
  });

  it("reads a zone offset, a missing seconds part and zeros after the third decimal", () => {
    const result = parseRevokeWindow(
      "2026-05-16T19:00+02:00",
      "2026-05-16T21:00:00.1230000+02:00",
      NOW,
    );

    expect(result).toMatchObject({
      ok: true,
      window: { fromIso: "2026-05-16T17:00:00.000Z", toIso: "2026-05-16T19:00:00.123Z" },
    });
  });

  it("accepts an end exactly now", () => {
    expect(
      parseRevokeWindow("2026-05-17T09:00:00Z", "2026-05-17T10:00:00.000Z", NOW),
    ).toMatchObject({ ok: true });
  });

  it.each([
    "2026-05-16",
    "2026-05-16T17:00:00",
    "16.05.2026 17:00Z",
    "2026-05-16T24:00:00Z",
    "2026-05-16T17:60:00Z",
    "2026-05-16T17:00:00.Z",
    "",
    "2026-02-30T10:00:00Z",
    "2026-13-01T10:00:00Z",
    "2026-00-10T10:00:00Z",
    "2026-05-00T10:00:00Z",
  ])("refuses the moment %j", (moment) => {
    expect(parseRevokeWindow(moment, "2026-05-16T19:00:00Z", NOW)).toEqual({
      ok: false,
      reason: "invalid_moment",
    });
    expect(parseRevokeWindow("2026-05-16T17:00:00Z", moment, NOW)).toEqual({
      ok: false,
      reason: "invalid_moment",
    });
  });

  it("refuses microseconds instead of cutting them", () => {
    expect(parseRevokeWindow("2026-05-16T17:00:00.123456Z", "2026-05-16T19:00:00Z", NOW)).toEqual({
      ok: false,
      reason: "sub_millisecond",
    });
    expect(parseRevokeWindow("2026-05-16T17:00:00Z", "2026-05-16T19:00:00.0001Z", NOW)).toEqual({
      ok: false,
      reason: "sub_millisecond",
    });
  });

  it("refuses a window that is not ordered, including an empty one", () => {
    expect(parseRevokeWindow("2026-05-16T19:00:00Z", "2026-05-16T17:00:00Z", NOW)).toEqual({
      ok: false,
      reason: "not_ordered",
    });
    expect(parseRevokeWindow("2026-05-16T17:00:00Z", "2026-05-16T17:00:00.000Z", NOW)).toEqual({
      ok: false,
      reason: "not_ordered",
    });
  });

  it("refuses an end in the future", () => {
    expect(parseRevokeWindow("2026-05-17T09:00:00Z", "2026-05-17T10:00:00.001Z", NOW)).toEqual({
      ok: false,
      reason: "future",
    });
  });
});
