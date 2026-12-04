import { describe, expect, it } from "vitest";

import {
  incompleteCollections,
  remainingCollections,
  saveNudgeText,
} from "@/features/album/domain/home-return";

const TODAY = "2026-12-10";

const collection = (id: string, visited: number, total: number) => ({
  id,
  slug: `slug-${id}`,
  title: `Kolekcja ${id}`,
  progress:
    total === 0 ? ({ kind: "empty" } as const) : ({ kind: "progress", visited, total } as const),
});

describe("incompleteCollections", () => {
  it("leaves out complete and empty collections and keeps one more than three shown", () => {
    const result = incompleteCollections([
      collection("a", 3, 3),
      collection("b", 0, 0),
      collection("c", 1, 3),
      collection("d", 0, 2),
      collection("e", 1, 4),
      collection("f", 2, 4),
      collection("g", 2, 5),
    ]);

    expect(result.map(({ id }) => id)).toEqual(["c", "d", "e", "f"]);
  });
});

describe("remainingCollections", () => {
  it("counts what is left and names the first unvisited places in list order", () => {
    const rows = remainingCollections(
      [collection("a", 1, 4), collection("b", 0, 1), collection("c", 2, 2)],
      [
        { collectionId: "a", placeId: "p3", name: "Trzecie", position: 3, unavailableUntil: null },
        { collectionId: "a", placeId: "p2", name: "Drugie", position: 2, unavailableUntil: null },
        { collectionId: "a", placeId: "p4", name: "Czwarte", position: 4, unavailableUntil: null },
        { collectionId: "b", placeId: "p1", name: "Jedyne", position: 1, unavailableUntil: null },
      ],
      TODAY,
    );

    expect(rows).toEqual([
      {
        slug: "slug-a",
        title: "Kolekcja a",
        remaining: 3,
        visited: expect.any(Number),
        total: expect.any(Number),
        names: ["Drugie", "Trzecie"],
        next: { id: "p2", name: "Drugie", closedUntil: null },
      },
      {
        slug: "slug-b",
        title: "Kolekcja b",
        remaining: 1,
        visited: expect.any(Number),
        total: expect.any(Number),
        names: ["Jedyne"],
        next: { id: "p1", name: "Jedyne", closedUntil: null },
      },
    ]);
  });

  it("gives a row without names when none were read", () => {
    expect(remainingCollections([collection("a", 0, 2)], [], TODAY)).toEqual([
      {
        slug: "slug-a",
        title: "Kolekcja a",
        remaining: 2,
        visited: expect.any(Number),
        total: expect.any(Number),
        names: [],
        next: null,
      },
    ]);
  });

  it("is empty when everything is complete", () => {
    expect(remainingCollections([collection("a", 2, 2)], [], TODAY)).toEqual([]);
  });

  it("takes the first open place as the next goal and a closed one only when nothing else is read", () => {
    const place = (placeId: string, position: number, unavailableUntil: string | null) => ({
      collectionId: "a",
      placeId,
      name: placeId,
      position,
      unavailableUntil,
    });
    const next = (unvisited: ReturnType<typeof place>[]) =>
      remainingCollections([collection("a", 0, 3)], unvisited, TODAY)[0]?.next;

    // The first place is closed until the day after today, the second is open.
    expect(next([place("p1", 1, "2026-12-11"), place("p2", 2, null)])).toEqual({
      id: "p2",
      name: "p2",
      closedUntil: null,
    });
    // The closure ended yesterday: the place counts as open again.
    expect(next([place("p1", 1, "2026-12-09"), place("p2", 2, null)])).toMatchObject({ id: "p1" });
    // Only closed places are left: the one that opens first, with its last day.
    expect(next([place("p1", 1, "2027-02-01"), place("p2", 2, "2027-01-01")])).toEqual({
      id: "p2",
      name: "p2",
      closedUntil: "2027-01-01",
    });
  });
});

describe("texts", () => {
  it("writes the nudge without gender", () => {
    expect(
      saveNudgeText({ id: "x", slug: "x", title: "Mosty i zamki", visited: 1, total: 3 }),
    ).toBe("Z kolekcji „Mosty i zamki” masz już 1 z 3 miejsc. Zapisz ją i zbieraj dalej.");
  });

  it("does not promise progress for a collection visited in full", () => {
    expect(
      saveNudgeText({ id: "x", slug: "x", title: "Mosty i zamki", visited: 3, total: 3 }),
    ).toBe(
      "Masz komplet: wszystkie 3 miejsca kolekcji „Mosty i zamki”. Zapisz ją w „Moich kolekcjach”.",
    );
    expect(saveNudgeText({ id: "x", slug: "x", title: "Młyn", visited: 1, total: 1 })).toBe(
      "Masz jedyne miejsce kolekcji „Młyn”. Zapisz ją w „Moich kolekcjach”.",
    );
    expect(saveNudgeText({ id: "x", slug: "x", title: "Szlak", visited: 5, total: 5 })).toBe(
      "Masz komplet: wszystkie 5 miejsc kolekcji „Szlak”. Zapisz ją w „Moich kolekcjach”.",
    );
  });
});
