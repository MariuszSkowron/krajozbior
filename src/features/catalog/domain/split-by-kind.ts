import type { CollectionKind } from "./collection";

/**
 * Splits a list of collections into lands and theme collections, keeping the order of the list
 * in each part (the list of all collections shows the two kinds apart).
 */
export function splitByKind<T extends Readonly<{ kind: CollectionKind }>>(
  collections: readonly T[],
): Readonly<{ lands: T[]; themes: T[] }> {
  return {
    lands: collections.filter((collection) => collection.kind === "land"),
    themes: collections.filter((collection) => collection.kind !== "land"),
  };
}
