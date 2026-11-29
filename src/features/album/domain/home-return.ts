// „Powody do powrotu” na Starcie odkrywcy: co zostało w zapisanych kolekcjach i której zaczętej
// kolekcji jeszcze nie zapisał. Czyste funkcje; o tym, co jest publiczne, rozstrzyga SQL
// repozytorium (kolekcja opublikowana, organizacja zatwierdzona), nie ten moduł.

import { formatPlaceCount } from "@/features/catalog/domain/place-count";

import type { Progress } from "./progress";

/** Najwyżej tyle kolekcji w sekcji „Do odkrycia w Twoich kolekcjach”. */
export const HOME_REMAINING_COLLECTIONS = 3;
/**
 * Tyle kolekcji się czyta: o jedną więcej, bo kolekcja z banera Startu jest pomijana na liście,
 * a mimo to ma zostać do `HOME_REMAINING_COLLECTIONS` innych.
 */
export const HOME_REMAINING_READ = HOME_REMAINING_COLLECTIONS + 1;
/** Najwyżej tyle nazw miejsc w jednym wierszu. */
export const HOME_REMAINING_NAMES = 2;

export type RemainingCollectionInput = Readonly<{
  id: string;
  slug: string;
  title: string;
  progress: Progress;
}>;

type OpenCollection = Omit<RemainingCollectionInput, "progress"> &
  Readonly<{ progress: Extract<Progress, { kind: "progress" }> }>;

/** Nieodwiedzone miejsce zapisanej kolekcji (nazwa publiczna), w kolejności listy kolekcji. */
export type UnvisitedPlace = Readonly<{
  collectionId: string;
  placeId: string;
  name: string;
  position: number;
}>;

export type RemainingCollection = Readonly<{
  slug: string;
  title: string;
  remaining: number;
  visited: number;
  total: number;
  /** Pierwsze nieodwiedzone miejsca w kolejności listy kolekcji. */
  names: readonly string[];
  /** Pierwsze nieodwiedzone miejsce (kolejny cel na Starcie); `null`, gdy nie odczytano żadnego. */
  next: Readonly<{ id: string; name: string }> | null;
}>;

/** Kolekcje, w których coś zostało (postęp niepełny), najwyżej `HOME_REMAINING_READ`. */
export function incompleteCollections(
  collections: readonly RemainingCollectionInput[],
): readonly OpenCollection[] {
  return collections
    .flatMap((collection) =>
      collection.progress.kind === "progress" &&
      collection.progress.visited < collection.progress.total
        ? [{ ...collection, progress: collection.progress }]
        : [],
    )
    .slice(0, HOME_REMAINING_READ);
}

/** Wiersze sekcji z liczbą pozostałych miejsc i nazwami pierwszych z nich. */
export function remainingCollections(
  collections: readonly RemainingCollectionInput[],
  unvisited: readonly UnvisitedPlace[],
): readonly RemainingCollection[] {
  return incompleteCollections(collections).map(({ id, slug, title, progress }) => {
    const places = unvisited
      .filter((place) => place.collectionId === id)
      .sort((a, b) => a.position - b.position);
    const [next] = places;

    return {
      slug,
      title,
      remaining: progress.total - progress.visited,
      visited: progress.visited,
      total: progress.total,
      names: places.slice(0, HOME_REMAINING_NAMES).map(({ name }) => name),
      next: next === undefined ? null : { id: next.placeId, name: next.name },
    };
  });
}

/**
 * „5/7 · do odkrycia: Zamek A, Zamek B”: postęp w formacie albumu, potem nazwy; bez czasownika,
 * żeby liczba nazw nie zmieniała formy. Bez nazw samo „5/7”.
 */
export function remainingRowText(
  row: Pick<RemainingCollection, "visited" | "total" | "names">,
): string {
  return [
    `${row.visited}/${row.total}`,
    ...(row.names.length > 0 ? [`do odkrycia: ${row.names.join(", ")}`] : []),
  ].join(" · ");
}

/** Kolekcja z wizytą odkrywcy, której nie zapisał. */
export type StartedUnsavedCollection = Readonly<{
  id: string;
  slug: string;
  title: string;
  visited: number;
  total: number;
}>;

/**
 * „Z kolekcji „X” masz już 1 z 3 miejsc. Zapisz ją i zbieraj dalej.” (po „z” zawsze „miejsc”).
 * Przy kolekcji odwiedzonej w całości: „Masz wszystkie 3 miejsca kolekcji „X”. Zapisz ją w „Moich
 * kolekcjach”.”
 */
export function saveNudgeText(collection: StartedUnsavedCollection): string {
  const title = `„${collection.title}”`;

  if (collection.total > 0 && collection.visited >= collection.total) {
    const places =
      collection.total === 1
        ? "jedyne miejsce"
        : `komplet: wszystkie ${formatPlaceCount(collection.total)}`;

    return `Masz ${places} kolekcji ${title}. Zapisz ją w „Moich kolekcjach”.`;
  }

  return `Z kolekcji ${title} masz już ${collection.visited} z ${collection.total} miejsc. Zapisz ją i zbieraj dalej.`;
}
