import { describe, expect, it } from "vitest";

import {
  decideCollection,
  decideExtraRegions,
  decideKind,
  decidePlace,
  descriptionDiffers,
  diffComposition,
  referencesAfterUpdate,
  sameIds,
  type ImportKeyState,
  type StoredCollection,
  type StoredPlace,
} from "@/features/catalog/domain/import-diff";
import type { PlaceInput } from "@/features/catalog/domain/place";

const wantedPlace: PlaceInput = {
  name: "Miejsce",
  description: "Opis",
  address: "Adres",
  accessInfo: "Dostęp",
  accessRestriction: "none",
  latitude: 54.1,
  longitude: 18.2,
  visitRadiusM: 200,
};
const placeKey: ImportKeyState = { entityId: "p1", importedVersion: 2, importedPlaces: null };
const storedPlace = (over: Partial<PlaceInput> = {}, version = 2): StoredPlace => ({
  version,
  content: { ...wantedPlace, ...over },
  references: [],
});

const source = { text: "Strona gminy", url: "https://example.org/a" };
const withSources = (...references: (typeof source)[]): StoredPlace => ({
  ...storedPlace(),
  references,
});

describe("sources of the description (D-79)", () => {
  it("leaves the stored list alone when the file does not name it and the text is the same", () => {
    expect(decidePlace(placeKey, withSources(source), wantedPlace)).toBe("noop");
    expect(referencesAfterUpdate(withSources(source), wantedPlace, undefined)).toBeUndefined();
  });

  it("updates a place whose list in the file differs, compared by fields", () => {
    const reordered = { url: source.url, text: source.text };

    expect(decidePlace(placeKey, withSources(source), wantedPlace, [reordered])).toBe("noop");
    expect(decidePlace(placeKey, withSources(), wantedPlace, [source])).toBe("update");
    expect(decidePlace(placeKey, withSources(source), wantedPlace, [])).toBe("update");
    expect(referencesAfterUpdate(withSources(), wantedPlace, [source])).toEqual([source]);
  });

  it("clears the list of another description when the file has none", () => {
    const other = { ...wantedPlace, description: "Nowy opis" };

    expect(decidePlace(placeKey, withSources(source), other)).toBe("update");
    expect(referencesAfterUpdate(withSources(source), other, undefined)).toEqual([]);
  });

  it("says which places edited by hand differ in the description or the sources", () => {
    const other = { ...wantedPlace, description: "Nowy opis" };

    expect(descriptionDiffers(withSources(source), other, undefined)).toBe(true);
    expect(descriptionDiffers(withSources(), wantedPlace, [source])).toBe(true);
    expect(descriptionDiffers(withSources(source), wantedPlace, [source])).toBe(false);
    expect(descriptionDiffers(withSources(source), wantedPlace, undefined)).toBe(false);
  });
});

describe("decideExtraRegions", () => {
  it("leaves a deleted collection alone", () => {
    expect(decideExtraRegions(null, ["opolskie"])).toBe("kept_manual_delete");
    expect(decideExtraRegions(null, null)).toBe("kept_manual_delete");
  });

  it("changes nothing when the file does not name the field", () => {
    expect(decideExtraRegions(["opolskie"], null)).toBe("not_in_file");
  });

  it("compares the lists as sets", () => {
    expect(decideExtraRegions(["slaskie", "opolskie"], ["opolskie", "slaskie"])).toBe("noop");
    expect(decideExtraRegions([], [])).toBe("noop");
  });

  it("sets, adds, removes and clears", () => {
    expect(decideExtraRegions([], ["opolskie"])).toBe("set");
    expect(decideExtraRegions(["opolskie"], ["opolskie", "slaskie"])).toBe("set");
    expect(decideExtraRegions(["opolskie", "slaskie"], ["opolskie"])).toBe("set");
    expect(decideExtraRegions(["opolskie"], [])).toBe("set");
    expect(decideExtraRegions(["opolskie"], ["slaskie"])).toBe("set");
  });
});

describe("decideKind", () => {
  it("leaves a deleted collection alone", () => {
    expect(decideKind(null, "land")).toBe("kept_manual_delete");
    expect(decideKind(null, null)).toBe("kept_manual_delete");
  });

  it("changes nothing when the file does not name the field", () => {
    expect(decideKind("theme", null)).toBe("not_in_file");
  });

  it("is a no-op for the same kind and sets a different one", () => {
    expect(decideKind("land", "land")).toBe("noop");
    expect(decideKind("theme", "theme")).toBe("noop");
    expect(decideKind("theme", "land")).toBe("set");
    expect(decideKind("land", "theme")).toBe("set");
  });
});

describe("decidePlace", () => {
  it("creates a place that was never loaded", () => {
    expect(decidePlace(undefined, null, wantedPlace)).toBe("create");
  });

  it("keeps a place the owner deleted", () => {
    expect(decidePlace(placeKey, null, wantedPlace)).toBe("kept_manual_delete");
  });

  it("does not take a temporary closure of the stored place into the comparison", () => {
    // The closure is day-to-day handling, not content of the file: loading the file again
    // neither overwrites nor clears it, and a place that differs only by it stays unchanged.
    const closed = {
      version: 2,
      content: {
        ...wantedPlace,
        unavailableUntil: "2027-01-15",
        unavailableReason: "works",
        unavailableMessage: "Trwa remont dachu wieży.",
      },
    } as unknown as StoredPlace;

    expect(decidePlace(placeKey, closed, wantedPlace)).toBe("noop");
  });

  it("keeps a place whose version moved", () => {
    expect(decidePlace(placeKey, storedPlace({}, 3), wantedPlace)).toBe("kept_manual_edit");
  });

  it("does nothing when the content is the same", () => {
    expect(decidePlace(placeKey, storedPlace(), wantedPlace)).toBe("noop");
  });

  it.each([
    { name: "Inne" },
    { description: "Inny" },
    { address: "Inny" },
    { accessInfo: "Inny" },
    { accessRestriction: "ruin" as const },
    { latitude: 54.2 },
    { longitude: 18.3 },
    { visitRadiusM: 300 },
  ])("updates when a field differs (%o)", (over) => {
    expect(decidePlace(placeKey, storedPlace(over), wantedPlace)).toBe("update");
  });

  // D-E6-11 pkt 6: a file without the mark never changes it; an explicit value does.
  describe("the mark of a place for events", () => {
    it("leaves a marked place alone when the file does not name the mark", () => {
      expect(decidePlace(placeKey, storedPlace({ eventExclusion: "memorial" }), wantedPlace)).toBe(
        "noop",
      );
    });

    it("sees no change when the named mark is the stored one", () => {
      expect(
        decidePlace(placeKey, storedPlace({ eventExclusion: "memorial" }), {
          ...wantedPlace,
          eventExclusion: "memorial",
        }),
      ).toBe("noop");
    });

    it("updates when the file names another mark, `none` included", () => {
      expect(
        decidePlace(placeKey, storedPlace({ eventExclusion: "memorial" }), {
          ...wantedPlace,
          eventExclusion: "none",
        }),
      ).toBe("update");
      expect(
        decidePlace(placeKey, storedPlace({ eventExclusion: "none" }), {
          ...wantedPlace,
          eventExclusion: "military",
        }),
      ).toBe("update");
    });
  });
});

const wantedCollection = { title: "T", summary: "S", region: "pomorskie" } as const;
const colKey: ImportKeyState = { entityId: "c1", importedVersion: 1, importedPlaces: ["a", "b"] };
const storedCollection = (over: Partial<StoredCollection> = {}): StoredCollection => ({
  version: 1,
  status: "draft",
  firstPublishedAt: null,
  content: wantedCollection,
  placeIds: ["a", "b"],
  ...over,
});

describe("decideCollection", () => {
  it("creates a collection that was never loaded", () => {
    expect(decideCollection(undefined, null, wantedCollection)).toEqual({
      content: "create",
      composition: "sync",
    });
  });

  it("keeps a collection the owner deleted", () => {
    expect(decideCollection(colKey, null, wantedCollection)).toEqual({
      content: "kept_manual_delete",
      composition: "kept_manual_delete",
    });
  });

  it("leaves a published collection alone", () => {
    expect(
      decideCollection(
        colKey,
        storedCollection({ status: "published", firstPublishedAt: new Date() }),
        wantedCollection,
      ),
    ).toEqual({
      content: "skipped_already_published",
      composition: "skipped_already_published",
    });
  });

  it("leaves a withdrawn draft that was published once alone, like a published one", () => {
    expect(
      decideCollection(colKey, storedCollection({ firstPublishedAt: new Date("2026-01-01") }), {
        ...wantedCollection,
        title: "Nowy tytuł",
      }),
    ).toEqual({
      content: "skipped_already_published",
      composition: "skipped_already_published",
    });
  });

  it("reports an edit made in the panel after publication, published or withdrawn", () => {
    for (const over of [
      { status: "published" as const, version: 5, firstPublishedAt: new Date() },
      { version: 5, firstPublishedAt: new Date() },
    ]) {
      expect(decideCollection(colKey, storedCollection(over), wantedCollection)).toEqual({
        content: "kept_manual_edit",
        composition: "kept_manual_edit",
      });
    }
  });

  it("does nothing for an untouched collection equal to the file", () => {
    expect(decideCollection(colKey, storedCollection(), wantedCollection)).toEqual({
      content: "noop",
      composition: "sync",
    });
  });

  it("updates the text of an untouched draft", () => {
    for (const content of [
      { ...wantedCollection, title: "X" },
      { ...wantedCollection, summary: "X" },
      { ...wantedCollection, region: "slaskie" as const },
    ]) {
      expect(
        decideCollection(colKey, storedCollection({ content }), wantedCollection).content,
      ).toBe("update");
    }
  });

  it("keeps a draft whose version moved, composition by the stored places", () => {
    expect(decideCollection(colKey, storedCollection({ version: 2 }), wantedCollection)).toEqual({
      content: "kept_manual_edit",
      composition: "kept_manual_edit",
    });
  });

  it("keeps the composition when the places changed without a new version", () => {
    for (const placeIds of [["b", "a"], ["a"], ["a", "b", "c"]]) {
      expect(decideCollection(colKey, storedCollection({ placeIds }), wantedCollection)).toEqual({
        content: "noop",
        composition: "kept_manual_edit",
      });
    }
  });

  it("treats a missing stored list as empty", () => {
    const key = { ...colKey, importedPlaces: null };

    expect(
      decideCollection(key, storedCollection({ placeIds: [] }), wantedCollection).composition,
    ).toBe("sync");
  });
});

describe("sameIds and diffComposition", () => {
  it("compares lists in order", () => {
    expect(sameIds(["a", "b"], ["a", "b"])).toBe(true);
    expect(sameIds(["a", "b"], ["b", "a"])).toBe(false);
    expect(sameIds(["a"], ["a", "b"])).toBe(false);
  });

  it("finds nothing to do for equal lists", () => {
    expect(diffComposition(["a", "b"], ["a", "b"])).toEqual({
      remove: [],
      add: [],
      reorder: false,
    });
  });

  it("removes, appends and reorders", () => {
    expect(diffComposition(["a", "x", "c"], ["c", "a", "b"])).toEqual({
      remove: ["x"],
      add: ["b"],
      reorder: true,
    });
  });

  it("needs no reorder when the appended places already close the list", () => {
    expect(diffComposition(["a"], ["a", "b", "c"])).toEqual({
      remove: [],
      add: ["b", "c"],
      reorder: false,
    });
  });
});
