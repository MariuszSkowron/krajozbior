import { describe, expect, it, vi } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { getNewDescriptions } from "@/features/catalog/application/public-catalog";

const card = (id: string) => ({
  id,
  name: `Zamek ${id}`,
  description: "Opis.",
  collection: { slug: "zamki", title: "Zamki" },
  photo: { photoId: `ph-${id}`, width: 1000, height: 700, altText: `Zamek ${id}` },
});

function depsWith(ids: readonly string[], addedOn = "2026-12-28") {
  const withGuestContext = vi.fn(async (work: (tx: unknown) => unknown) => work({}));
  const repository = {
    listNewDescriptionCandidates: vi.fn(async () => ids.map((id) => ({ id, addedOn }))),
    // The database gives the cards in no particular order.
    findNewDescriptionCards: vi.fn(async (_tx: unknown, wanted: readonly string[]) =>
      [...wanted].sort().reverse().map(card),
    ),
  };

  return {
    deps: { withGuestContext, repository } as unknown as CatalogDeps,
    withGuestContext,
    repository,
  };
}

// 29 December 2026 is day 20 816, so the three of a pool of seven start at its second place.
const SEVEN = ["g", "f", "e", "d", "c", "b", "a"];
const NOW = new Date("2026-12-29T10:00:00Z");

const idsOf = (picked: readonly { id: string }[]) => picked.map(({ id }) => id);

describe("getNewDescriptions", () => {
  it("reads the pool and the cards of the three in one guest transaction of its own", async () => {
    const { deps, withGuestContext, repository } = depsWith(SEVEN);

    expect(await getNewDescriptions(deps, null, NOW)).toEqual(["b", "c", "d"].map(card));
    expect(withGuestContext).toHaveBeenCalledTimes(1);
    expect(repository.listNewDescriptionCandidates).toHaveBeenCalledWith(
      expect.anything(),
      "2026-11-29",
    );
    expect(repository.findNewDescriptionCards).toHaveBeenCalledWith(expect.anything(), [
      "b",
      "c",
      "d",
    ]);
  });

  it("leaves out the given place among the three, not in the pool", async () => {
    const { deps } = depsWith(SEVEN);

    expect(idsOf(await getNewDescriptions(deps, "c", NOW))).toEqual(["b", "d", "e"]);
  });

  it("reads no cards when there is nothing to show", async () => {
    const { deps, repository } = depsWith(["a"]);

    expect(await getNewDescriptions(deps, "a", NOW)).toEqual([]);
    expect(repository.findNewDescriptionCards).not.toHaveBeenCalled();
  });

  it("leaves out a place that stopped qualifying between the two reads", async () => {
    const { deps, repository } = depsWith(SEVEN);
    repository.findNewDescriptionCards.mockResolvedValue([card("d"), card("b")]);

    expect(idsOf(await getNewDescriptions(deps, null, NOW))).toEqual(["b", "d"]);
  });

  it("counts the day and the 30 days in Poland, not in UTC", async () => {
    // 23:30 UTC is already the next day in Poland in winter, 22:30 UTC in summer.
    for (const [now, since] of [
      ["2026-12-29T23:30:00Z", "2026-11-30"],
      ["2027-06-30T22:30:00Z", "2027-06-01"],
    ] as const) {
      const { deps, repository } = depsWith(SEVEN);

      await getNewDescriptions(deps, null, new Date(now));
      expect(repository.listNewDescriptionCandidates).toHaveBeenCalledWith(
        expect.anything(),
        since,
      );
    }

    const { deps } = depsWith(SEVEN);

    // 30 December starts at the fifth of the seven.
    expect(idsOf(await getNewDescriptions(deps, null, new Date("2026-12-29T23:30:00Z")))).toEqual([
      "e",
      "f",
      "g",
    ]);
  });

  it("lets a failed read through to the caller", async () => {
    const { deps, repository } = depsWith([]);
    repository.listNewDescriptionCandidates.mockRejectedValue(new Error("db down"));

    await expect(getNewDescriptions(deps, null, NOW)).rejects.toThrow("db down");
  });
});
