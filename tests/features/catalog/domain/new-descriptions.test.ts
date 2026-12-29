import { describe, expect, it } from "vitest";

import {
  newDescriptionsSince,
  pickNewDescriptions,
} from "@/features/catalog/domain/new-descriptions";

const at = (addedOn: string, ...ids: string[]) => ids.map((id) => ({ id, addedOn }));
const idsOf = (picked: readonly { id: string }[]) => picked.map(({ id }) => id);

describe("newDescriptionsSince", () => {
  it("goes 30 days back", () => {
    expect(newDescriptionsSince(new Date("2026-12-29T10:00:00Z"))).toEqual(
      new Date("2026-11-29T10:00:00Z"),
    );
  });
});

describe("pickNewDescriptions", () => {
  it("gives nothing without candidates", () => {
    expect(pickNewDescriptions([], "2026-12-29")).toEqual([]);
  });

  it("shows all of three places or fewer, by id, whatever the day", () => {
    const places = [...at("2026-12-20", "c"), ...at("2026-12-28", "a", "b")];

    for (const day of ["2026-12-29", "2026-12-30", "2026-12-31"]) {
      expect(idsOf(pickNewDescriptions(places, day))).toEqual(["a", "b", "c"]);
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
      for (const id of idsOf(pickNewDescriptions(places, `2026-12-0${day}`))) {
        shown.add(id);
      }
    }

    expect([...shown].sort()).toEqual(["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
  });

  it("stops at the day that brings the pool to six", () => {
    const places = [...at("2026-12-28", "a", "b", "c", "d", "e", "f"), ...at("2026-12-27", "x")];

    for (let day = 1; day <= 6; day += 1) {
      expect(idsOf(pickNewDescriptions(places, `2026-12-0${day}`))).not.toContain("x");
    }
  });

  it("moves three places further every day and starts over after the last one", () => {
    const places = at("2026-12-28", "g", "f", "e", "d", "c", "b", "a");

    // Day number 20 816 (2026-12-29) times 3 is 62 448, which leaves 1 when divided by 7.
    expect(idsOf(pickNewDescriptions(places, "2026-12-29"))).toEqual(["b", "c", "d"]);
    expect(idsOf(pickNewDescriptions(places, "2026-12-30"))).toEqual(["e", "f", "g"]);
    expect(idsOf(pickNewDescriptions(places, "2026-12-31"))).toEqual(["a", "b", "c"]);
  });

  it("changes the set on the next day also with four places", () => {
    const places = at("2026-12-28", "a", "b", "c", "d");

    expect(idsOf(pickNewDescriptions(places, "2026-12-29"))).not.toEqual(
      idsOf(pickNewDescriptions(places, "2026-12-30")),
    );
  });
});
