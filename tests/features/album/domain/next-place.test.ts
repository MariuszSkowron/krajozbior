import { describe, expect, it } from "vitest";

import {
  nextGoalFromLastVisit,
  nextGoalParts,
  nextPlaceToVisit,
  visitRecordedText,
  type NextPlaceCandidate,
} from "@/features/album/domain/next-place";

const TODAY = "2026-12-10";

const place = (
  id: string,
  position: number,
  latitude: number,
  longitude: number,
  unavailableUntil: string | null = null,
) =>
  ({
    id,
    name: `Miejsce ${id}`,
    position,
    latitude,
    longitude,
    unavailableUntil,
  }) satisfies NextPlaceCandidate;

const PLACES = [place("a", 1, 54.0, 18.0), place("b", 2, 54.5, 18.0), place("c", 3, 54.01, 18.0)];

describe("nextPlaceToVisit", () => {
  it("takes the nearest place that is not visited yet", () => {
    expect(
      nextPlaceToVisit(PLACES, new Set(["a"]), { latitude: 54.0, longitude: 18.0 }, TODAY),
    ).toEqual({
      id: "c",
      name: "Miejsce c",
      closedUntil: null,
      km: expect.closeTo(1.11, 1),
    });
  });

  it("takes the first one of the list when the location is not known", () => {
    expect(nextPlaceToVisit(PLACES, new Set(["a"]), null, TODAY)).toEqual({
      id: "b",
      name: "Miejsce b",
      closedUntil: null,
      km: null,
    });
  });

  it("breaks a tie of distance by the number in the collection", () => {
    const twins = [place("x", 2, 54, 18), place("y", 1, 54, 18)];

    expect(nextPlaceToVisit(twins, new Set(), { latitude: 54.1, longitude: 18 }, TODAY)?.id).toBe(
      "y",
    );
  });

  it("gives null when every place is visited, or the collection is empty", () => {
    expect(nextPlaceToVisit(PLACES, new Set(["a", "b", "c"]), null, TODAY)).toBeNull();
    expect(nextPlaceToVisit([], new Set(), null, TODAY)).toBeNull();
  });

  describe("a place that is closed for a while", () => {
    const FROM = { latitude: 54.0, longitude: 18.0 };

    it("skips a closed place even when it is the nearest one", () => {
      // "c" is the nearest, but closed until the day after today; "b" is open.
      const places = [
        place("a", 1, 54.0, 18.0),
        place("b", 2, 54.5, 18.0),
        place("c", 3, 54.01, 18.0, "2026-12-11"),
      ];

      expect(nextPlaceToVisit(places, new Set(["a"]), FROM, TODAY)).toMatchObject({
        id: "b",
        closedUntil: null,
      });
    });

    it("still counts a place closed until today (the last day is inclusive)", () => {
      const places = [
        place("a", 1, 54.0, 18.0),
        place("c", 2, 54.01, 18.0, TODAY),
        place("b", 3, 54.5, 18.0),
      ];

      expect(nextPlaceToVisit(places, new Set(["a"]), FROM, TODAY)).toMatchObject({ id: "b" });
    });

    it("takes the place again the day after the last day of the closure", () => {
      const places = [
        place("a", 1, 54.0, 18.0),
        place("c", 2, 54.01, 18.0, "2026-12-09"),
        place("b", 3, 54.5, 18.0),
      ];

      expect(nextPlaceToVisit(places, new Set(["a"]), FROM, TODAY)).toMatchObject({
        id: "c",
        closedUntil: null,
      });
    });

    it("gives the nearest closed place with its last day when only closed ones are left", () => {
      const places = [
        place("a", 1, 54.0, 18.0),
        place("b", 2, 54.5, 18.0, "2027-03-15"),
        place("c", 3, 54.01, 18.0, "2027-01-02"),
      ];

      expect(nextPlaceToVisit(places, new Set(["a"]), FROM, TODAY)).toMatchObject({
        id: "c",
        closedUntil: "2027-01-02",
      });
    });

    it("gives the closed place that opens first, not the nearest, when only closed ones are left", () => {
      const places = [
        place("a", 1, 54.0, 18.0),
        place("b", 2, 54.01, 18.0, "2027-03-15"),
        place("c", 3, 54.5, 18.0, "2027-01-02"),
      ];

      expect(nextPlaceToVisit(places, new Set(["a"]), FROM, TODAY)).toMatchObject({
        id: "c",
        closedUntil: "2027-01-02",
      });
      expect(nextPlaceToVisit(places, new Set(["a"]), null, TODAY)).toMatchObject({ id: "c" });
    });

    it("does not offer a closed place that was visited", () => {
      const places = [place("a", 1, 54.0, 18.0, "2027-03-15")];

      expect(nextPlaceToVisit(places, new Set(["a"]), null, TODAY)).toBeNull();
    });
  });
});

describe("the distance of the next goal", () => {
  const FROM = { latitude: 54, longitude: 18 };
  // Same meridian: the distance is the radius times the difference of latitudes.
  const kmAway = (km: number) => place("n", 1, 54 + (km / 6371.0088) * (180 / Math.PI), 18);

  it("returns the distance from the visited place, null when it is not known", () => {
    expect(nextPlaceToVisit([kmAway(14.9)], new Set(), FROM, TODAY)?.km).toBeCloseTo(14.9, 3);
    expect(nextPlaceToVisit([kmAway(15.1)], new Set(), FROM, TODAY)?.km).toBeCloseTo(15.1, 3);
    expect(nextPlaceToVisit([kmAway(15.1)], new Set(), null, TODAY)?.km).toBeNull();
  });

  it("says „blisko” up to 15 km inclusive and gives the distance beyond", () => {
    expect(nextGoalParts(14.9)).toEqual({ lead: "Kolejny cel jest blisko:", trail: "" });
    expect(nextGoalParts(15)).toEqual({ lead: "Kolejny cel jest blisko:", trail: "" });
    // the rounded distance decides: 15.4 km is shown as 15 km, so it is still „blisko”
    expect(nextGoalParts(15.4)).toEqual({ lead: "Kolejny cel jest blisko:", trail: "" });
    expect(nextGoalParts(15.5)).toEqual({ lead: "Kolejny cel:", trail: ", 16 km" });
    expect(nextGoalParts(42.4)).toEqual({ lead: "Kolejny cel:", trail: ", 42 km" });
  });

  it("gives no distance when it is not known", () => {
    expect(nextGoalParts(null)).toEqual({ lead: "Kolejny cel:", trail: "" });
  });

  it("adds the last day of the closure after the distance", () => {
    expect(nextGoalParts(null, "2027-03-15")).toEqual({
      lead: "Kolejny cel:",
      trail: ". Zamknięte do 15 marca 2027",
    });
    // A closed place is never „blisko”: no invitation beside the note about the closure.
    expect(nextGoalParts(5, "2027-03-15")).toEqual({
      lead: "Kolejny cel:",
      trail: ". Zamknięte do 15 marca 2027",
    });
    expect(nextGoalParts(42.4, "2027-03-15").trail).toBe(", 42 km. Zamknięte do 15 marca 2027");
  });
});

describe("nextGoalFromLastVisit", () => {
  // a (54.0) i c (54.01) leżą blisko siebie, b (54.5) daleko; numery na liście: a=1, b=2, c=3.
  it("takes the nearest unvisited place counted from the place of the last visit", () => {
    // Ostatnia wizyta w "a": z listy byłoby "b", ale najbliżej "a" jest "c".
    expect(nextGoalFromLastVisit(PLACES, new Set(["a"]), "a", TODAY)).toEqual({
      id: "c",
      name: "Miejsce c",
      closedUntil: null,
    });
  });

  it("differs from the first unvisited place of the list when the last visit was elsewhere", () => {
    const far = [place("p", 1, 50.0, 18.0), place("q", 2, 54.0, 18.0), place("r", 3, 54.02, 18.0)];

    // Pierwsze z listy to "p", ale ostatnia wizyta była w "q": najbliżej jest "r".
    expect(nextGoalFromLastVisit(far, new Set(["q"]), "q", TODAY)).toEqual({
      id: "r",
      name: "Miejsce r",
      closedUntil: null,
    });
  });

  it("falls back to the first unvisited place of the list when the last visit is not in it", () => {
    expect(nextGoalFromLastVisit(PLACES, new Set(["a"]), "unknown", TODAY)).toEqual({
      id: "b",
      name: "Miejsce b",
      closedUntil: null,
    });
  });

  it("gives null when every place is visited", () => {
    expect(nextGoalFromLastVisit(PLACES, new Set(["a", "b", "c"]), "b", TODAY)).toBeNull();
  });

  it("prefers an open place and names the closed one only when nothing else is left", () => {
    const places = [
      place("a", 1, 54.0, 18.0),
      place("c", 2, 54.01, 18.0, "2027-03-15"),
      place("b", 3, 54.5, 18.0),
    ];

    expect(nextGoalFromLastVisit(places, new Set(["a"]), "a", TODAY)).toMatchObject({ id: "b" });
    expect(nextGoalFromLastVisit(places, new Set(["a", "b"]), "a", TODAY)).toEqual({
      id: "c",
      name: "Miejsce c",
      closedUntil: "2027-03-15",
    });
  });
});

describe("visitRecordedText", () => {
  it("names the place", () => {
    expect(visitRecordedText("Zamek w Malborku")).toBe("Zamek w Malborku jest w Twoim albumie.");
  });

  it("falls back to a general sentence without a name", () => {
    expect(visitRecordedText(undefined)).toBe("To miejsce jest w Twoim albumie.");
    expect(visitRecordedText("")).toBe("To miejsce jest w Twoim albumie.");
  });
});
