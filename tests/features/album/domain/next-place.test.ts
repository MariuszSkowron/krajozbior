import { describe, expect, it } from "vitest";

import {
  collectionProgressText,
  nextGoalParts,
  nextPlaceToVisit,
  visitRecordedText,
  type NextPlaceCandidate,
} from "@/features/album/domain/next-place";

const place = (id: string, position: number, latitude: number, longitude: number) =>
  ({ id, name: `Miejsce ${id}`, position, latitude, longitude }) satisfies NextPlaceCandidate;

const PLACES = [place("a", 1, 54.0, 18.0), place("b", 2, 54.5, 18.0), place("c", 3, 54.01, 18.0)];

describe("nextPlaceToVisit", () => {
  it("takes the nearest place that is not visited yet", () => {
    expect(nextPlaceToVisit(PLACES, new Set(["a"]), { latitude: 54.0, longitude: 18.0 })).toEqual({
      id: "c",
      name: "Miejsce c",
      km: expect.closeTo(1.11, 1),
    });
  });

  it("takes the first one of the list when the location is not known", () => {
    expect(nextPlaceToVisit(PLACES, new Set(["a"]), null)).toEqual({
      id: "b",
      name: "Miejsce b",
      km: null,
    });
  });

  it("breaks a tie of distance by the number in the collection", () => {
    const twins = [place("x", 2, 54, 18), place("y", 1, 54, 18)];

    expect(nextPlaceToVisit(twins, new Set(), { latitude: 54.1, longitude: 18 })?.id).toBe("y");
  });

  it("gives null when every place is visited, or the collection is empty", () => {
    expect(nextPlaceToVisit(PLACES, new Set(["a", "b", "c"]), null)).toBeNull();
    expect(nextPlaceToVisit([], new Set(), null)).toBeNull();
  });
});

describe("collectionProgressText", () => {
  it("writes the progress in the album format, with the title first", () => {
    expect(collectionProgressText({ visited: 3, total: 14 }, "Ziemia Kłodzka")).toBe(
      "Ziemia Kłodzka · 3 z 14 odkrytych.",
    );
    expect(collectionProgressText({ visited: 1, total: 2 }, "Mosty")).toBe(
      "Mosty · 1 z 2 odkrytych.",
    );
  });

  it("says the collection is complete, without hype and without gender", () => {
    expect(collectionProgressText({ visited: 3, total: 3 }, "Mosty")).toBe(
      "Mosty · 3 z 3 odkrytych. Komplet: cała kolekcja jest w Twoim albumie.",
    );
  });
});

describe("the distance of the next goal", () => {
  const FROM = { latitude: 54, longitude: 18 };
  // Same meridian: the distance is the radius times the difference of latitudes.
  const kmAway = (km: number) => place("n", 1, 54 + (km / 6371.0088) * (180 / Math.PI), 18);

  it("returns the distance from the visited place, null when it is not known", () => {
    expect(nextPlaceToVisit([kmAway(14.9)], new Set(), FROM)?.km).toBeCloseTo(14.9, 3);
    expect(nextPlaceToVisit([kmAway(15.1)], new Set(), FROM)?.km).toBeCloseTo(15.1, 3);
    expect(nextPlaceToVisit([kmAway(15.1)], new Set(), null)?.km).toBeNull();
  });

  it("says „blisko” up to 15 km inclusive and gives the distance beyond", () => {
    expect(nextGoalParts(14.9)).toEqual({ lead: "Kolejny cel jest blisko:", trail: "" });
    expect(nextGoalParts(15)).toEqual({ lead: "Kolejny cel jest blisko:", trail: "" });
    // the rounded distance decides: 15.4 km is shown as 15 km, so it is still „blisko”
    expect(nextGoalParts(15.4)).toEqual({ lead: "Kolejny cel jest blisko:", trail: "" });
    expect(nextGoalParts(15.5)).toEqual({ lead: "Kolejny cel:", trail: ", 16 km stąd" });
    expect(nextGoalParts(42.4)).toEqual({ lead: "Kolejny cel:", trail: ", 42 km stąd" });
  });

  it("gives no distance when it is not known", () => {
    expect(nextGoalParts(null)).toEqual({ lead: "Kolejny cel:", trail: "" });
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
