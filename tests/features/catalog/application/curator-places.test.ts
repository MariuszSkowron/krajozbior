import { describe, expect, it, vi } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import {
  addPlace,
  removePlaceFromCollection,
  updatePlace,
} from "@/features/catalog/application/curator-places";

// The rule "a published collection keeps at least one place" without a database.
const actor = { id: "11111111-1111-4111-8111-111111111111", role: "user" as const };
const collectionId = "22222222-2222-4222-8222-222222222222";
const placeA = "33333333-3333-4333-8333-333333333333";
const placeB = "44444444-4444-4444-8444-444444444444";

function setup(status: "draft" | "published", placeIds: string[]) {
  const unlinkPlace = vi.fn(async () => true);
  const deps = {
    withUserContext: (_who: unknown, work: (tx: unknown) => Promise<unknown>) => work({}),
    limiter: { reserve: async () => ({ allowed: true }) },
    repository: {
      permittedOrganizationIds: async () => ["org"],
      findEditableCollection: async () => ({ id: collectionId, status }),
      listCollectionPlaceIds: async () => placeIds,
      unlinkPlace,
    },
  } as unknown as CatalogDeps;

  return { deps, unlinkPlace };
}

describe("addPlace and the limit of places in one collection", () => {
  function setupAdd(placeCount: number) {
    const insertPlace = vi.fn(async () => ({ id: placeA }));
    const linkPlace = vi.fn(async () => true);
    const deps = {
      withUserContext: (_who: unknown, work: (tx: unknown) => Promise<unknown>) => work({}),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository: {
        permittedOrganizationIds: async () => ["org"],
        findEditableCollection: async () => ({ id: collectionId, organizationId: "org" }),
        listCollectionPositions: async () => Array.from({ length: placeCount }, (_, i) => i + 1),
        placeInOrganization: async () => true,
        insertPlace,
        linkPlace,
      },
    } as unknown as CatalogDeps;

    return { deps, insertPlace, linkPlace };
  }

  const newPlaceInput = { name: "Nowe miejsce", latitude: 54.1, longitude: 18.7 };

  it("refuses the 501st place without creating or linking anything", async () => {
    const { deps, insertPlace, linkPlace } = setupAdd(500);

    expect(await addPlace(actor, collectionId, newPlaceInput, deps)).toEqual({
      status: "conflict",
      reason: "too_many_places",
    });
    expect(await addPlace(actor, collectionId, { placeId: placeB }, deps)).toEqual({
      status: "conflict",
      reason: "too_many_places",
    });
    expect(insertPlace).not.toHaveBeenCalled();
    expect(linkPlace).not.toHaveBeenCalled();
  });

  it("stores no sources that the body of a request names", async () => {
    const { deps, insertPlace } = setupAdd(0);
    const sent = [{ text: "Strona gminy", url: "https://example.org/a" }];

    await addPlace(
      actor,
      collectionId,
      { ...newPlaceInput, description: "Opis.", references: sent, descriptionReferences: sent },
      deps,
    );

    expect(insertPlace).toHaveBeenCalledWith(expect.anything(), "org", expect.anything(), []);
  });

  it("accepts the 500th place", async () => {
    const { deps, linkPlace } = setupAdd(499);

    expect(await addPlace(actor, collectionId, newPlaceInput, deps)).toEqual({
      status: "ok",
      value: { placeId: placeA, position: 500 },
    });
    expect(linkPlace).toHaveBeenCalledTimes(1);
  });
});

describe("updatePlace and the way the description was written", () => {
  const stored = {
    id: placeA,
    organizationId: "org",
    name: "Zamek",
    description: "Opis z pliku.",
    address: "",
    accessInfo: "",
    latitude: 54.1,
    longitude: 18.7,
    visitRadiusM: 200,
    version: 3,
    unavailableUntil: null,
    unavailableReason: null,
    unavailableMessage: null,
    unavailableSetOn: null,
  };

  function setupUpdate(updated: typeof stored | null) {
    const markDescriptionCurated = vi.fn(async () => undefined);
    const deps = {
      withUserContext: (_who: unknown, work: (tx: unknown) => Promise<unknown>) => work({}),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository: {
        permittedOrganizationIds: async () => ["org"],
        findEditablePlace: async () => stored,
        updatePlace: async () => updated,
        markDescriptionCurated,
      },
    } as unknown as CatalogDeps;

    return { deps, markDescriptionCurated };
  }

  it("marks the description as written by a curator when the description changed", async () => {
    const { deps, markDescriptionCurated } = setupUpdate({ ...stored, version: 4 });

    const result = await updatePlace(
      actor,
      placeA,
      { description: "Poprawiony opis.", version: 3 },
      deps,
    );

    expect(result.status).toBe("ok");
    expect(markDescriptionCurated).toHaveBeenCalledWith({}, placeA);
  });

  it("leaves the mark alone when only another field changed", async () => {
    const { deps, markDescriptionCurated } = setupUpdate({ ...stored, version: 4 });

    const result = await updatePlace(
      actor,
      placeA,
      { name: "Zamek w Krasiczynie", version: 3 },
      deps,
    );

    expect(result.status).toBe("ok");
    expect(markDescriptionCurated).not.toHaveBeenCalled();
  });

  it("does not mark anything when the save lost the race for the version", async () => {
    const { deps, markDescriptionCurated } = setupUpdate(null);

    expect(
      await updatePlace(actor, placeA, { description: "Inny opis.", version: 3 }, deps),
    ).toEqual({
      status: "conflict",
      reason: "stale_version",
    });
    expect(markDescriptionCurated).not.toHaveBeenCalled();
  });
});

describe("updatePlace and the temporary closure of the place", () => {
  // Fixed clock: today in Poland is 2026-12-10.
  const NOW = new Date("2026-12-10T09:00:00Z");
  const closed = {
    id: placeA,
    organizationId: "org",
    name: "Zamek",
    description: "Opis.",
    address: "",
    accessInfo: "",
    accessRestriction: "none" as const,
    latitude: 54.1,
    longitude: 18.7,
    visitRadiusM: 200,
    version: 3,
    unavailableUntil: "2027-01-15",
    unavailableReason: "works" as const,
    unavailableMessage: "Trwa remont dachu wieży.",
    unavailableSetOn: "2026-12-01",
  };
  const open = {
    ...closed,
    unavailableUntil: null,
    unavailableReason: null,
    unavailableMessage: null,
    unavailableSetOn: null,
  };

  function setupClosure(current: typeof closed | typeof open) {
    const updatePlaceRow = vi.fn(async () => ({ ...current, version: 4 }));
    const deps = {
      withUserContext: (_who: unknown, work: (tx: unknown) => Promise<unknown>) => work({}),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository: {
        permittedOrganizationIds: async () => ["org"],
        findEditablePlace: async () => current,
        updatePlace: updatePlaceRow,
        markDescriptionCurated: async () => undefined,
      },
    } as unknown as CatalogDeps;
    const save = (input: Record<string, unknown>) =>
      updatePlace(actor, placeA, { version: 3, ...input }, deps, NOW);

    return { save, updatePlaceRow };
  }

  const lastAvailability = (mock: ReturnType<typeof setupClosure>["updatePlaceRow"]) =>
    (mock.mock.calls.at(-1) as unknown as unknown[])[4];

  it("leaves a stored closure alone when the request has no closure keys", async () => {
    const { save, updatePlaceRow } = setupClosure(closed);

    expect((await save({ description: "Nowy opis." })).status).toBe("ok");
    expect(lastAvailability(updatePlaceRow)).toEqual({ kind: "unchanged" });
  });

  it("takes the closure away when the keys are sent as null", async () => {
    const { save, updatePlaceRow } = setupClosure(closed);

    expect(
      (
        await save({
          unavailableUntil: null,
          unavailableReason: null,
          unavailableMessage: null,
        })
      ).status,
    ).toBe("ok");
    expect(lastAvailability(updatePlaceRow)).toEqual({ kind: "clear" });
  });

  it("answers with the field when the database refuses the closure", async () => {
    const { save, updatePlaceRow } = setupClosure(open);

    updatePlaceRow.mockResolvedValueOnce({ rejected: "unavailableUntil" } as never);

    expect(
      await save({
        unavailableUntil: "2027-02-01",
        unavailableReason: "seasonal",
        unavailableMessage: "Zamek zamknięty na zimę.",
      }),
    ).toEqual({ status: "invalid", errors: ["unavailableUntil"] });
  });

  it("writes a new closure with the text normalized", async () => {
    const { save, updatePlaceRow } = setupClosure(open);

    await save({
      unavailableUntil: "2027-02-01",
      unavailableReason: "seasonal",
      unavailableMessage: "  Zamek zamknięty\r\nna zimę.  ",
    });

    expect(lastAvailability(updatePlaceRow)).toEqual({
      kind: "set",
      value: { until: "2027-02-01", reason: "seasonal", message: "Zamek zamknięty na zimę." },
    });
  });

  it("refuses a day in the past, naming the field, and writes nothing", async () => {
    const { save, updatePlaceRow } = setupClosure(open);

    expect(
      await save({
        unavailableUntil: "2026-12-09",
        unavailableReason: "works",
        unavailableMessage: "Trwa remont dachu wieży.",
      }),
    ).toEqual({ status: "invalid", errors: ["unavailableUntil"] });
    expect(updatePlaceRow).not.toHaveBeenCalled();
  });

  it("refuses a closure with a missing part, naming the field", async () => {
    const { save } = setupClosure(open);

    expect(await save({ unavailableUntil: "2027-01-01" })).toEqual({
      status: "invalid",
      errors: ["unavailableReason", "unavailableMessage"],
    });
  });
});

describe("sources of the description in updatePlace (D-79)", () => {
  const first = { text: "Strona gminy", url: "https://example.org/a" };
  const second = { text: "Kronika, s. 4" };
  const stored = {
    id: placeA,
    organizationId: "org",
    name: "Zamek",
    description: "Opis.",
    address: "",
    accessInfo: "",
    latitude: 54.1,
    longitude: 18.7,
    visitRadiusM: 200,
    version: 3,
    unavailableUntil: null,
    unavailableReason: null,
    unavailableMessage: null,
    unavailableSetOn: null,
    descriptionReferences: [first, second],
  };

  function setupReferences() {
    const updatePlaceRow = vi.fn(async () => ({ ...stored, version: 4 }));
    const deps = {
      withUserContext: (_who: unknown, work: (tx: unknown) => Promise<unknown>) => work({}),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository: {
        permittedOrganizationIds: async () => ["org"],
        findEditablePlace: async () => stored,
        updatePlace: updatePlaceRow,
        markDescriptionCurated: async () => undefined,
      },
    } as unknown as CatalogDeps;
    const save = (input: Record<string, unknown>, references?: readonly unknown[]) =>
      updatePlace(
        actor,
        placeA,
        { version: 3, ...input },
        deps,
        undefined,
        references === undefined ? {} : { references: references as never },
      );
    const written = () => (updatePlaceRow.mock.calls.at(-1) as unknown as unknown[])[5];

    return { save, updatePlaceRow, written };
  }

  it("keeps the list when nothing names it, also after a change of the description", async () => {
    const { save, written } = setupReferences();

    await save({ description: "Inny opis." });
    expect(written()).toBeUndefined();
  });

  it("removes the positions the panel names", async () => {
    const { save, written } = setupReferences();

    await save({ removedDescriptionReferences: [0] });
    expect(written()).toEqual([second]);
  });

  it("ignores a whole list sent in the body of a request", async () => {
    const { save, written } = setupReferences();

    await save({ descriptionReferences: [], references: [] });
    expect(written()).toBeUndefined();
  });

  it("refuses a position outside the list and writes nothing", async () => {
    const { save, updatePlaceRow } = setupReferences();

    expect(await save({ removedDescriptionReferences: [2] })).toEqual({
      status: "invalid",
      errors: ["removedDescriptionReferences"],
    });
    expect(updatePlaceRow).not.toHaveBeenCalled();
  });

  it("clears the list with the description", async () => {
    const { save, written } = setupReferences();

    await save({ description: "" });
    expect(written()).toEqual([]);
  });

  it("takes the whole list from the loader and checks it", async () => {
    const { save, written, updatePlaceRow } = setupReferences();

    await save({}, [second]);
    expect(written()).toEqual([second]);

    updatePlaceRow.mockClear();
    expect(await save({}, [{ text: "x", url: "http://example.org" }])).toEqual({
      status: "invalid",
      errors: ["descriptionReferences"],
    });
    expect(updatePlaceRow).not.toHaveBeenCalled();
  });
});

describe("removePlaceFromCollection and published collections", () => {
  it("refuses to remove the last place of a published collection", async () => {
    const { deps, unlinkPlace } = setup("published", [placeA]);

    expect(await removePlaceFromCollection(actor, collectionId, placeA, deps)).toEqual({
      status: "conflict",
      reason: "last_place_of_published_collection",
    });
    expect(unlinkPlace).not.toHaveBeenCalled();
  });

  it("removes one of several places of a published collection", async () => {
    const { deps, unlinkPlace } = setup("published", [placeA, placeB]);

    expect(await removePlaceFromCollection(actor, collectionId, placeA, deps)).toEqual({
      status: "ok",
      value: null,
    });
    expect(unlinkPlace).toHaveBeenCalledTimes(1);
  });

  it("lets a draft lose its last place", async () => {
    const { deps } = setup("draft", [placeA]);

    expect(await removePlaceFromCollection(actor, collectionId, placeA, deps)).toEqual({
      status: "ok",
      value: null,
    });
  });

  it("does not block removing a place that is not the only one listed", async () => {
    const { deps } = setup("published", [placeA]);

    expect(await removePlaceFromCollection(actor, collectionId, placeB, deps)).toEqual({
      status: "ok",
      value: null,
    });
  });
});
