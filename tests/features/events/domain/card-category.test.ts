import { describe, expect, it } from "vitest";

import { legendaryCategories } from "@/design-system/components/legendary-card";
import {
  CARD_CATEGORIES,
  DEFAULT_CARD_CATEGORY,
  isCardCategory,
} from "@/features/events/domain/card-category";
import { MAX_EVENT_PLACES } from "@/features/events/domain/limits";
import { MAX_PLACES_PER_COLLECTION } from "@/features/catalog/domain/limits";

describe("card categories of an event", () => {
  it("is the list of the `LegendaryCard` component, in the same order (D-52)", () => {
    expect([...CARD_CATEGORIES]).toEqual([...legendaryCategories]);
  });

  it("has six values and the neutral one as the default", () => {
    expect(CARD_CATEGORIES).toHaveLength(6);
    expect(CARD_CATEGORIES).toContain(DEFAULT_CARD_CATEGORY);
    expect(DEFAULT_CARD_CATEGORY).toBe("krajozbior");
  });

  it("tells a category from any other value", () => {
    expect(isCardCategory("heritage")).toBe(true);
    expect(isCardCategory("museum")).toBe(false);
    expect(isCardCategory(undefined)).toBe(false);
  });
});

describe("scope of an event", () => {
  it("has at most as many places as a collection (D-E6-12)", () => {
    expect(MAX_EVENT_PLACES).toBe(MAX_PLACES_PER_COLLECTION);
    expect(MAX_EVENT_PLACES).toBe(500);
  });
});
