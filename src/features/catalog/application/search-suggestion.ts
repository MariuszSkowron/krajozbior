import { parseSearchRegion } from "../domain/search";
import {
  parseSuggestionQuery,
  prepareSuggestionList,
  suggestPhrase,
  type SuggestionList,
} from "../domain/search-suggestion";
import type { CatalogDeps } from "./catalog-types";
import { NEARBY_LIST_TTL_MS } from "./nearby-list";
import { searchGate, type SearchGate } from "./search-gate";
import { createSharedCache } from "./shared-cache";

/** The longest a page waits for the list, the queue included. The read goes on after it. */
export const SUGGESTION_WAIT_MS = 500;

/** No free place in the queue of searches: an error, so that the cache keeps nothing. */
class SearchBusyError extends Error {
  override name = "SearchBusyError";
}

export type SuggestSearchPhrase = (
  rawPhrase: string | undefined,
  rawRegion: string | undefined,
  deps: CatalogDeps,
  /** Told once about a failed read of the list, also after the page has answered. */
  reportFailure: (error: unknown) => void,
) => Promise<string | null>;

/**
 * "Może chodziło o: …" for a phrase without results. The list is public and the same for
 * everyone (always the guest context), so one read serves all requests for five minutes; it
 * takes a place in the queue of searches. Every failure means no suggestion.
 */
export function createSuggestSearchPhrase(options: {
  now: () => number;
  gate?: SearchGate;
  waitMs?: number;
}): SuggestSearchPhrase {
  const { gate = searchGate, waitMs = SUGGESTION_WAIT_MS } = options;
  const cache = createSharedCache<SuggestionList>({ ttlMs: NEARBY_LIST_TTL_MS, now: options.now });

  async function load(deps: CatalogDeps, reportFailure: (error: unknown) => void) {
    try {
      const entries = await gate.run(() =>
        deps.withGuestContext((tx) => deps.repository.listSearchSuggestionEntries(tx)),
      );

      if (entries === null) {
        throw new SearchBusyError();
      }

      return prepareSuggestionList(entries);
    } catch (error) {
      // A busy queue and the time limit are expected under load: the log feeds the error alarm.
      if (!(error instanceof SearchBusyError) && !deps.repository.isSearchTimeout(error)) {
        reportFailure(error);
      }

      throw error;
    }
  }

  return async (rawPhrase, rawRegion, deps, reportFailure) => {
    const query = parseSuggestionQuery(rawPhrase);

    if (query === null) {
      return null;
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), waitMs);
    });
    let list: SuggestionList | null;

    try {
      list = await Promise.race([cache.get(() => load(deps, reportFailure)), late]);
    } catch {
      return null; // reported by the load
    } finally {
      clearTimeout(timer);
    }

    return list === null ? null : suggestPhrase(list, query, parseSearchRegion(rawRegion));
  };
}

export const suggestSearchPhrase = createSuggestSearchPhrase({ now: () => Date.now() });
