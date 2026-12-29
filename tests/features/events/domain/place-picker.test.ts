import { describe, expect, it } from "vitest";

import {
  PICKER_FILTERS,
  PICKER_FILTER_LABELS,
  countSelected,
  isExcluded,
  normalizeSearch,
  selectAllVisible,
  skippedMessage,
  visiblePlaces,
  type PickerPlace,
} from "@/features/events/domain/place-picker";

const place = (id: string, name: string, patch: Partial<PickerPlace> = {}): PickerPlace => ({
  id,
  name,
  address: `ul. ${name} 1, Gdańsk`,
  closed: false,
  eventExclusion: "none",
  ...patch,
});

const places = [
  place("a", "Muzeum Bursztynu"),
  place("b", "Muzeum Łodzi", { closed: true }),
  place("c", "Kościół Mariacki", { eventExclusion: "worship" }),
  place("d", "Park Oliwski", { address: "al. Muzealna 2, Gdańsk" }),
];

describe("normalizeSearch", () => {
  it("drops the case, the diacritics and the extra spaces", () => {
    expect(normalizeSearch("  ŁÓDŹ   Żółć ")).toBe("lodz zolc");
  });
});

describe("visiblePlaces", () => {
  const none = new Set<string>();
  const ids = (list: readonly PickerPlace[]) => list.map((item) => item.id);

  it("shows everything for an empty search", () => {
    expect(ids(visiblePlaces(places, { query: "  ", filter: "all", selected: none }))).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  it("searches the name and the address, every word, without diacritics", () => {
    expect(ids(visiblePlaces(places, { query: "muzeum", filter: "all", selected: none }))).toEqual([
      "a",
      "b",
    ]);
    expect(
      ids(visiblePlaces(places, { query: "muzeal gdansk", filter: "all", selected: none })),
    ).toEqual(["d"]);
    expect(
      ids(visiblePlaces(places, { query: "lodzi muzeum", filter: "all", selected: none })),
    ).toEqual(["b"]);
    expect(ids(visiblePlaces(places, { query: "zamek", filter: "all", selected: none }))).toEqual(
      [],
    );
  });

  it("filters by the state", () => {
    const selected = new Set(["a", "d"]);

    expect(ids(visiblePlaces(places, { query: "", filter: "selected", selected }))).toEqual([
      "a",
      "d",
    ]);
    expect(ids(visiblePlaces(places, { query: "", filter: "unselected", selected }))).toEqual([
      "b",
      "c",
    ]);
    expect(ids(visiblePlaces(places, { query: "", filter: "closed", selected }))).toEqual(["b"]);
  });

  it("combines the search with the filter", () => {
    const selected = new Set(["a"]);

    expect(ids(visiblePlaces(places, { query: "muzeum", filter: "unselected", selected }))).toEqual(
      ["b"],
    );
  });
});

describe("selectAllVisible", () => {
  it("adds the places that may take part and counts the marked ones it skips", () => {
    const result = selectAllVisible(new Set(["d"]), places.slice(0, 3));

    expect([...result.selected].sort()).toEqual(["a", "b", "d"]);
    expect(result.skipped).toBe(1);
  });

  it("leaves the given set as it was", () => {
    const before = new Set(["d"]);

    selectAllVisible(before, places);

    expect([...before]).toEqual(["d"]);
  });
});

describe("countSelected and the marks", () => {
  it("counts only selected places that may take part", () => {
    expect(countSelected(places, new Set(["a", "c", "x"]))).toBe(1);
    expect(isExcluded(places[2])).toBe(true);
    expect(isExcluded(places[0])).toBe(false);
  });

  it("has a label for every filter", () => {
    expect(PICKER_FILTERS.map((filter) => PICKER_FILTER_LABELS[filter])).toEqual([
      "Wszystkie",
      "Zaznaczone",
      "Niezaznaczone",
      "Zamknięte czasowo",
    ]);
  });
});

describe("skippedMessage", () => {
  it.each([
    [1, "Pominięto 1 miejsce bez kart"],
    [2, "Pominięto 2 miejsca bez kart"],
    [4, "Pominięto 4 miejsca bez kart"],
    [5, "Pominięto 5 miejsc bez kart"],
    [12, "Pominięto 12 miejsc bez kart"],
    [14, "Pominięto 14 miejsc bez kart"],
    [22, "Pominięto 22 miejsca bez kart"],
    [112, "Pominięto 112 miejsc bez kart"],
  ])("says %i in the right form", (count, text) => {
    expect(skippedMessage(count)).toBe(text);
  });
});
