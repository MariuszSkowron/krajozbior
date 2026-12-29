import type { EventExclusion } from "@/features/catalog/domain/place";

// The choice of places of an event in the panel (spec E6, 5.4, D-E6-12): search, a filter of the
// state, "select all visible", "clear all". The filter lives only in the browser: it never
// changes the stored set. Pure functions, so the rules are tested without a screen.

export type PickerPlace = Readonly<{
  id: string;
  name: string;
  address: string;
  /** A place closed for a while (the closure of the place, E1-S12). */
  closed: boolean;
  /** A place of worship, memory or a military area never takes part in an event (D-39). */
  eventExclusion: EventExclusion;
}>;

export const PICKER_FILTERS = ["all", "selected", "unselected", "closed"] as const;
export type PickerFilter = (typeof PICKER_FILTERS)[number];

export const PICKER_FILTER_LABELS: Readonly<Record<PickerFilter, string>> = {
  all: "Wszystkie",
  selected: "Zaznaczone",
  unselected: "Niezaznaczone",
  closed: "Zamknięte czasowo",
};

export const isExcluded = (place: PickerPlace): boolean => place.eventExclusion !== "none";

/** Lower case without Polish diacritics, so "lodz" finds "Łódź". */
export function normalizeSearch(text: string): string {
  return text
    .toLocaleLowerCase("pl")
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The places the search and the filter show, in the order of the collection. */
export function visiblePlaces(
  places: readonly PickerPlace[],
  options: Readonly<{ query: string; filter: PickerFilter; selected: ReadonlySet<string> }>,
): readonly PickerPlace[] {
  const words = normalizeSearch(options.query)
    .split(" ")
    .filter((word) => word !== "");

  return places.filter((place) => {
    const text = normalizeSearch(`${place.name} ${place.address}`);

    if (!words.every((word) => text.includes(word))) {
      return false;
    }

    switch (options.filter) {
      case "selected":
        return options.selected.has(place.id);
      case "unselected":
        return !options.selected.has(place.id);
      case "closed":
        return place.closed;
      default:
        return true;
    }
  });
}

/** Adds every visible place that may take part; the marked ones are skipped and counted. */
export function selectAllVisible(
  selected: ReadonlySet<string>,
  visible: readonly PickerPlace[],
): Readonly<{ selected: ReadonlySet<string>; skipped: number }> {
  const next = new Set(selected);
  let skipped = 0;

  for (const place of visible) {
    if (isExcluded(place)) {
      skipped += 1;
    } else {
      next.add(place.id);
    }
  }

  return { selected: next, skipped };
}

/** How many of the selected places exist among the places of the collection and may take part. */
export function countSelected(
  places: readonly PickerPlace[],
  selected: ReadonlySet<string>,
): number {
  return places.filter((place) => selected.has(place.id) && !isExcluded(place)).length;
}

/** "Pominięto 3 miejsca bez kart": the number with the right form of the noun. */
export function skippedMessage(skipped: number): string {
  const mod10 = skipped % 10;
  const mod100 = skipped % 100;
  const noun =
    skipped === 1
      ? "miejsce"
      : mod10 >= 2 && mod10 <= 4 && !(mod100 >= 12 && mod100 <= 14)
        ? "miejsca"
        : "miejsc";

  return `Pominięto ${skipped} ${noun} bez kart`;
}
