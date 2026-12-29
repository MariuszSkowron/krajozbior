// The category of the legendary card of an event (spec E6, D-52): six values, one per look of
// the card. The same list stands in the `check` of `collection_events.card_category`
// (Migration20261205210000_collection_events) and in the type of the `LegendaryCard` component
// (src/design-system/components/legendary-card.tsx); a test compares all three.
export const CARD_CATEGORIES = [
  "culture_night",
  "heritage",
  "national_holiday",
  "nature_sky",
  "trail_community",
  "krajozbior",
] as const;

export type CardCategory = (typeof CARD_CATEGORIES)[number];

/** An event without a chosen category gets the neutral one (the default of the column). */
export const DEFAULT_CARD_CATEGORY: CardCategory = "krajozbior";

export function isCardCategory(value: unknown): value is CardCategory {
  return CARD_CATEGORIES.some((item) => item === value);
}
