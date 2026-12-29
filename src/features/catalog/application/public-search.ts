import type { Region } from "../domain/collection";
import { MAX_COLLECTIONS_PER_LIST } from "../domain/limits";
import {
  SEARCH_MAX_CONCURRENT,
  SEARCH_QUEUE_WAIT_MS,
  SEARCH_RESULT_LIMIT,
  firstSearchSection,
  parseSearchPhrase,
  parseSearchRegion,
  sortByTitle,
  type SearchSection,
} from "../domain/search";
import { splitByKind } from "../domain/split-by-kind";
import type { CatalogDeps, RecentCollection, SearchPlaceHit } from "./catalog-types";
import { createSearchGate } from "./search-gate";

// One gate per process (D-E12-10, m1 [P]): a burst of searches cannot take the connection pool.
const searchGate = createSearchGate(SEARCH_MAX_CONCURRENT, SEARCH_QUEUE_WAIT_MS);

// The public search and the list of all collections (E12-2). Always the guest
// context (D-T4): a signed-in curator gets exactly what a guest gets, so no draft,
// withdrawn collection, collection of a suspended organization or place that lies
// only in such a collection can appear.

/** "Wszystkie kolekcje": lands and theme collections apart, each alphabetical, at most MAX_COLLECTIONS_PER_LIST (D-25), optionally of one region. */
export async function listAllPublishedCollections(
  rawRegion: string | undefined,
  deps: CatalogDeps,
): Promise<
  Readonly<{
    region: Region | null;
    /** Lands, alphabetical. */
    lands: readonly RecentCollection[];
    /** Theme collections, alphabetical. */
    themes: readonly RecentCollection[];
    /** There are more than MAX_COLLECTIONS_PER_LIST; only the first ones are returned. */
    truncated: boolean;
  }>
> {
  const region = parseSearchRegion(rawRegion);
  // One more than shown: the extra row only says "there are more" (m5).
  const rows = await deps.withGuestContext((tx) =>
    deps.repository.listAllPublishedCollections(tx, region, MAX_COLLECTIONS_PER_LIST + 1),
  );
  const { lands, themes } = splitByKind(rows.slice(0, MAX_COLLECTIONS_PER_LIST));

  return {
    region,
    lands: sortByTitle(lands, (collection) => collection.title),
    themes: sortByTitle(themes, (collection) => collection.title),
    truncated: rows.length > MAX_COLLECTIONS_PER_LIST,
  };
}

export type SearchOutcome =
  | Readonly<{ status: "none"; region: Region | null }>
  // A phrase of 1 or over 80 characters never reaches the database.
  | Readonly<{ status: "invalid"; reason: "too_short" | "too_long"; region: Region | null }>
  | Readonly<{ status: "timeout" }>
  // Too many searches at once in this process (m1): the page asks to try again.
  | Readonly<{ status: "busy" }>
  | Readonly<{
      status: "ok";
      phrase: string;
      region: Region | null;
      collections: readonly RecentCollection[];
      places: readonly SearchPlaceHit[];
      /** The query found more than SEARCH_RESULT_LIMIT of this kind. */
      moreCollections: boolean;
      morePlaces: boolean;
      /** The part whose best result is the more relevant; shown first (ties: collections). */
      firstSection: SearchSection;
    }>;

/**
 * Searches collections (title, summary, region name) and places (name, address) of the
 * public catalog. `none`: no phrase, the caller shows all collections. A failure other
 * than the time limit propagates (the page shows its error screen).
 */
export async function searchPublicCatalog(
  rawPhrase: string | undefined,
  rawRegion: string | undefined,
  deps: CatalogDeps,
): Promise<SearchOutcome> {
  const region = parseSearchRegion(rawRegion);
  const phrase = parseSearchPhrase(rawPhrase);

  if (phrase.status === "none") {
    return { status: "none", region };
  }

  if (phrase.status !== "ok") {
    return { status: "invalid", reason: phrase.status, region };
  }

  try {
    const rows = await searchGate.run(() =>
      deps.withGuestContext((tx) =>
        deps.repository.searchPublicCatalog(
          tx,
          { words: phrase.words, normalized: phrase.normalized, region },
          SEARCH_RESULT_LIMIT,
        ),
      ),
    );

    if (rows === null) {
      return { status: "busy" };
    }

    const moreCollections = rows.collections.length > SEARCH_RESULT_LIMIT;
    const morePlaces = rows.places.length > SEARCH_RESULT_LIMIT;

    return {
      status: "ok",
      phrase: phrase.display,
      region,
      // The database already ordered them by relevance; the extra row is cut off.
      collections: rows.collections.slice(0, SEARCH_RESULT_LIMIT),
      places: rows.places.slice(0, SEARCH_RESULT_LIMIT),
      moreCollections,
      morePlaces,
      firstSection: firstSearchSection(rows.collectionsTopScore, rows.placesTopScore),
    };
  } catch (error) {
    if (deps.repository.isSearchTimeout(error)) {
      return { status: "timeout" };
    }

    throw error;
  }
}
