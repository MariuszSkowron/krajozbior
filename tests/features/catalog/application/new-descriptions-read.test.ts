import { describe, expect, it, vi } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { getNewDescriptions } from "@/features/catalog/application/public-catalog";

const candidate = (id: string) => ({
  id,
  name: `Zamek ${id}`,
  description: "Opis.",
  collection: { slug: "zamki", title: "Zamki" },
  photo: { photoId: `ph-${id}`, width: 1000, height: 700, altText: `Zamek ${id}` },
  addedOn: "2026-12-28",
});

function depsWith(listNewDescriptionCandidates: () => Promise<unknown>) {
  const withGuestContext = vi.fn(async (work: (tx: unknown) => unknown) => work({}));
  const repository = { listNewDescriptionCandidates: vi.fn(listNewDescriptionCandidates) };

  return {
    deps: { withGuestContext, repository } as unknown as CatalogDeps,
    withGuestContext,
    repository,
  };
}

const NOW = new Date("2026-12-29T10:00:00Z");

describe("getNewDescriptions", () => {
  it("reads in one guest transaction of its own the last 30 days, without the given place", async () => {
    const { deps, withGuestContext, repository } = depsWith(async () => []);

    expect(await getNewDescriptions(deps, "p9", NOW)).toEqual([]);
    expect(withGuestContext).toHaveBeenCalledTimes(1);
    expect(repository.listNewDescriptionCandidates).toHaveBeenCalledWith(
      expect.anything(),
      new Date("2026-11-29T10:00:00Z"),
      "p9",
    );
  });

  it("picks the three of the day and leaves out the day of the description", async () => {
    const { deps } = depsWith(async () => ["d", "c", "b", "a"].map(candidate));
    const picked = await getNewDescriptions(deps, null, NOW);

    expect(picked).toHaveLength(3);
    expect(picked[0]).not.toHaveProperty("addedOn");
    expect(await getNewDescriptions(deps, null, new Date("2026-12-29T22:00:00Z"))).toEqual(picked);
  });

  it("lets a failed read through to the caller", async () => {
    const { deps } = depsWith(async () => {
      throw new Error("db down");
    });

    await expect(getNewDescriptions(deps, null, NOW)).rejects.toThrow("db down");
  });
});
