import { describe, expect, it } from "vitest";

import {
  newDescriptionsSince,
  pickNewDescriptions,
} from "@/features/catalog/domain/new-descriptions";

const at = (addedOn: string, ...ids: string[]) => ids.map((id) => ({ id, addedOn }));
const idsOf = (picked: readonly { id: string }[]) => picked.map(({ id }) => id);

describe("newDescriptionsSince", () => {
  it("goes 30 calendar days back, also across a change of the clocks", () => {
    expect(newDescriptionsSince("2026-12-29")).toBe("2026-11-29");
    expect(newDescriptionsSince("2027-04-10")).toBe("2027-03-11");
    expect(newDescriptionsSince("2026-11-10")).toBe("2026-10-11");
  });
});

describe("pickNewDescriptions", () => {
  it("gives nothing without candidates", () => {
    expect(pickNewDescriptions([], "2026-12-29", null)).toEqual([]);
  });

  it("does not move the three of the next day when the left out place is in the pool", () => {
    const places = at("2026-12-28", "a", "b", "c", "d", "e", "f", "g");

    // 6 January starts at "e" and leaves out "g"; 7 January starts at "a", with the whole pool.
    expect(idsOf(pickNewDescriptions(places, "2027-01-06", "g"))).toEqual(["e", "f", "a"]);
    expect(idsOf(pickNewDescriptions(places, "2027-01-07", null))).toEqual(["a", "b", "c"]);
  });

  it("keeps the start of the day whichever place is left out, without repeating any", () => {
    const places = at("2026-12-28", "a", "b", "c", "d", "e", "f", "g");

    expect(idsOf(pickNewDescriptions(places, "2026-12-29", "a"))).toEqual(["b", "c", "d"]);
    expect(idsOf(pickNewDescriptions(places, "2026-12-29", "c"))).toEqual(["b", "d", "e"]);
  });

  it("handles small pools with the left out place", () => {
    const one = at("2026-12-28", "a");
    const three = at("2026-12-28", "c", "b", "a");
    const four = at("2026-12-28", "a", "b", "c", "d");

    expect(pickNewDescriptions(one, "2026-12-29", "a")).toEqual([]);
    expect(idsOf(pickNewDescriptions(three, "2026-12-29", "b"))).toEqual(["a", "c"]);

    for (const day of ["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"]) {
      expect(idsOf(pickNewDescriptions(four, day, "b")).sort()).toEqual(["a", "c", "d"]);
    }
  });

  it("takes an older day when the newest one has only five places", () => {
    const places = [...at("2026-12-28", "a", "b", "c", "d", "e"), ...at("2026-12-27", "x")];
    const shown = [
      ...idsOf(pickNewDescriptions(places, "2026-12-29", null)),
      ...idsOf(pickNewDescriptions(places, "2026-12-30", null)),
    ];

    expect(shown.sort()).toEqual(["a", "b", "c", "d", "e", "x"]);
  });

  it("shows all of three places or fewer, by id, whatever the day", () => {
    const places = [...at("2026-12-20", "c"), ...at("2026-12-28", "a", "b")];

    for (const day of ["2026-12-29", "2026-12-30", "2026-12-31"]) {
      expect(idsOf(pickNewDescriptions(places, day, null))).toEqual(["a", "b", "c"]);
    }
  });

  it("takes whole days, the newest first, until there are six places", () => {
    // 2 + 2 places are not six yet, so the whole third day joins: the pool has a..i.
    const places = [
      ...at("2026-12-10", "x", "y"),
      ...at("2026-12-20", "e", "f", "g", "h", "i"),
      ...at("2026-12-28", "a", "b"),
      ...at("2026-12-25", "c", "d"),
    ];
    const shown = new Set<string>();

    for (let day = 1; day <= 9; day += 1) {
      for (const id of idsOf(pickNewDescriptions(places, `2026-12-0${day}`, null))) {
        shown.add(id);
      }
    }

    expect([...shown].sort()).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
  });

  it("stops at the day that brings the pool to six", () => {
    const places = [...at("2026-12-28", "a", "b", "c", "d", "e", "f"), ...at("2026-12-27", "x")];

    for (let day = 1; day <= 6; day += 1) {
      expect(idsOf(pickNewDescriptions(places, `2026-12-0${day}`, null))).not.toContain("x");
    }
  });

  it("moves three places further every day and starts over after the last one", () => {
    const places = at("2026-12-28", "g", "f", "e", "d", "c", "b", "a");

    // Day number 20 816 (2026-12-29) times 3 is 62 448, which leaves 1 when divided by 7.
    expect(idsOf(pickNewDescriptions(places, "2026-12-29", null))).toEqual(["b", "c", "d"]);
    expect(idsOf(pickNewDescriptions(places, "2026-12-30", null))).toEqual(["e", "f", "g"]);
    expect(idsOf(pickNewDescriptions(places, "2026-12-31", null))).toEqual(["a", "b", "c"]);
  });

  it("changes the set on the next day also with four places", () => {
    const places = at("2026-12-28", "a", "b", "c", "d");

    expect(idsOf(pickNewDescriptions(places, "2026-12-29", null))).not.toEqual(
      idsOf(pickNewDescriptions(places, "2026-12-30", null)),
    );
  });
});
