import { describe, expect, it } from "vitest";

import { splitPlaceCollections } from "@/app/places/[placeId]/collection-groups";

const collections = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("splitPlaceCollections", () => {
  it("puts saved collections in `yours` and the rest in `others`, none twice", () => {
    const { yours, others } = splitPlaceCollections(collections, new Set(["b"]));

    expect(yours).toEqual([{ id: "b" }]);
    expect(others).toEqual([{ id: "a" }, { id: "c" }]);
  });

  it("leaves `yours` empty when nothing is saved (an unsaved collection is not 'Twoje')", () => {
    const { yours, others } = splitPlaceCollections(collections, new Set());

    expect(yours).toEqual([]);
    expect(others).toHaveLength(3);
  });

  it("leaves `others` empty when every collection is saved", () => {
    const { yours, others } = splitPlaceCollections(collections, new Set(["a", "b", "c"]));

    expect(yours).toHaveLength(3);
    expect(others).toEqual([]);
  });
});
