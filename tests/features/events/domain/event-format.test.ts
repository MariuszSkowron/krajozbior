import { describe, expect, it } from "vitest";

import {
  formatEventDate,
  formatEventInstant,
  formatEventRange,
  inputToInstant,
  instantToInput,
} from "@/features/events/domain/event-format";

describe("instantToInput", () => {
  it("writes the Polish wall-clock reading of an instant", () => {
    expect(instantToInput(new Date("2027-05-15T17:00:00Z"))).toBe("2027-05-15T19:00");
    expect(instantToInput(new Date("2027-01-15T17:00:00Z"))).toBe("2027-01-15T18:00");
  });
});

describe("inputToInstant", () => {
  it("reads a value as Polish time, summer and winter", () => {
    expect(inputToInstant("2027-05-15T19:00")).toEqual({
      ok: true,
      instant: new Date("2027-05-15T17:00:00Z"),
      ambiguous: false,
    });
    expect(inputToInstant("2027-01-15T19:00")).toMatchObject({
      instant: new Date("2027-01-15T18:00:00Z"),
    });
  });

  it("round-trips with instantToInput", () => {
    expect(instantToInput((inputToInstant("2027-06-01T08:30") as { instant: Date }).instant)).toBe(
      "2027-06-01T08:30",
    );
  });

  it("marks the hour that happens twice in October and refuses the one skipped in March", () => {
    expect(inputToInstant("2027-10-31T02:30")).toMatchObject({ ok: true, ambiguous: true });
    expect(inputToInstant("2027-03-28T02:30")).toEqual({ ok: false, reason: "nonexistent" });
  });

  it("refuses an empty, a malformed and an impossible value", () => {
    expect(inputToInstant("")).toEqual({ ok: false, reason: "empty" });
    expect(inputToInstant("  ")).toEqual({ ok: false, reason: "empty" });
    expect(inputToInstant("15.05.2027 19:00")).toEqual({ ok: false, reason: "invalid" });
    expect(inputToInstant("2027-02-30T10:00")).toEqual({ ok: false, reason: "invalid" });
  });
});

describe("formatting", () => {
  it("shows Polish time", () => {
    const start = new Date("2027-05-15T17:00:00Z");

    expect(formatEventInstant(start)).toContain("19:00");
    expect(formatEventInstant(start)).toContain("2027");
    expect(formatEventDate(start)).toContain("maja");
    expect(formatEventDate(start)).not.toContain(":");
  });

  it("does not repeat the date when the event ends the same day", () => {
    const text = formatEventRange(
      new Date("2027-05-15T07:00:00Z"),
      new Date("2027-05-15T15:00:00Z"),
    );

    expect(text).toContain("09:00");
    expect(text).toContain("17:00");
    expect(text.match(/maja/g)).toHaveLength(1);
  });

  it("repeats the date when it ends on another day", () => {
    const text = formatEventRange(
      new Date("2027-05-15T17:00:00Z"),
      new Date("2027-05-16T00:00:00Z"),
    );

    expect(text.match(/maja/g)).toHaveLength(2);
    expect(text).toContain("02:00");
  });
});
