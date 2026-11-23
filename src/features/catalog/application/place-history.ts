import type { Actor } from "@/features/identity/domain/actor";

import { isUuid } from "../domain/uuid";
import type { CatalogDeps, CuratorOutcome, PlaceHistoryEntry } from "./catalog-types";
import { admitCuratorRead, inCuratorContext } from "./curator-runner";

// History of changes of a place (E1-S10): the team of the organization reads it
// newest first, 50 entries a page. The data come from `app_place_history`, which
// answers `not_found` for anybody without a permission on the place; the check
// here is the first barrier, the function the second (docs/data-isolation.md).

export const PLACE_HISTORY_PAGE_SIZE = 50;

export type PlaceHistoryPage = Readonly<{
  entries: readonly PlaceHistoryEntry[];
  /** The id to pass as `cursor` for the older entries, or `null` on the last page. */
  nextCursor: string | null;
}>;

// A cursor is the id of an entry (a positive integer, at most 18 digits).
const CURSOR = /^[1-9][0-9]{0,17}$/;

export async function getPlaceHistory(
  actor: Actor | null,
  placeId: string,
  cursor: string | null,
  deps: CatalogDeps,
): Promise<CuratorOutcome<PlaceHistoryPage>> {
  const admitted = admitCuratorRead(actor);

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  if (!isUuid(placeId)) {
    return { status: "not_found" };
  }

  if (cursor !== null && !CURSOR.test(cursor)) {
    return { status: "invalid", errors: ["cursor"] };
  }

  return inCuratorContext<PlaceHistoryPage>(admitted.actor, deps, async (tx) => {
    // One more than a page tells whether an older page exists.
    const rows = await deps.repository.listPlaceHistory(
      tx,
      placeId,
      cursor,
      PLACE_HISTORY_PAGE_SIZE + 1,
    );

    if (rows === null) {
      return { status: "not_found" } as const;
    }

    const entries = rows.slice(0, PLACE_HISTORY_PAGE_SIZE);

    return {
      status: "ok",
      value: {
        entries,
        nextCursor: rows.length > PLACE_HISTORY_PAGE_SIZE ? entries.at(-1)!.id : null,
      },
    } as const;
  });
}
