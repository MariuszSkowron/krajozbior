import type { Actor } from "@/features/identity/domain/actor";
import { warsawToday } from "@/lib/time/warsaw-today";

import {
  removeReferences,
  validateReferences,
  type DescriptionReference,
} from "../domain/description-reference";
import { MAX_PLACES_PER_COLLECTION } from "../domain/limits";
import { nextPosition, validateReorder } from "../domain/order";
import { validatePlaceInput } from "../domain/place";
import { mergeUnavailability } from "../domain/place-availability";
import { isUuid } from "../domain/uuid";
import type { CatalogDeps, CuratorOutcome, PlaceRow } from "./catalog-types";
import { admitCurator, inCuratorContext } from "./curator-runner";

// Curator use cases for places and their order in a collection (E1). A place
// always belongs to the organization of the collection it is added to; that
// id comes from the stored collection row, never from the request.

function isVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

export type AddPlaceInput = Readonly<Record<string, unknown>>;

/**
 * What only the loader of files may say, in an argument of its own: the request body of the panel
 * reaches the use cases unchanged, so it must never carry the whole list of sources (D-79).
 */
export type FromImport = Readonly<{
  /** The whole new list of sources of the description; absent: keep it (a new place gets none). */
  references?: readonly DescriptionReference[];
}>;

// `placeId` links an existing place of the same organization; otherwise the
// fields create a new place and link it. The place goes to the end of the list.
export async function addPlace(
  actor: Actor | null,
  collectionId: string,
  input: AddPlaceInput,
  deps: CatalogDeps,
  fromImport: FromImport = {},
): Promise<CuratorOutcome<{ placeId: string; position: number }>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  const existingId = input.placeId;

  if (existingId !== undefined && !isUuid(existingId)) {
    return { status: "invalid", errors: ["placeId"] };
  }

  const form = existingId === undefined ? validatePlaceInput(input) : null;

  if (form !== null && !form.ok) {
    return { status: "invalid", errors: form.errors };
  }

  const references =
    fromImport.references === undefined ? [] : validateReferences(fromImport.references);

  if (references === null) {
    return { status: "invalid", errors: ["descriptionReferences"] };
  }

  return inCuratorContext<{ placeId: string; position: number }>(
    admitted.actor,
    deps,
    async (tx) => {
      // Locks the collection row: two adds cannot take the same position.
      const collection = await deps.repository.findEditableCollection(tx, collectionId, {
        lock: true,
      });

      if (collection === null) {
        return { status: "not_found" } as const;
      }

      // Checked before anything is written, under the same lock as the position.
      const positions = await deps.repository.listCollectionPositions(tx, collectionId);

      if (positions.length >= MAX_PLACES_PER_COLLECTION) {
        return { status: "conflict", reason: "too_many_places" } as const;
      }

      let placeId: string;

      if (existingId === undefined) {
        const value = (
          form as { ok: true; value: Parameters<typeof deps.repository.insertPlace>[2] }
        ).value;

        placeId = (
          await deps.repository.insertPlace(
            tx,
            collection.organizationId,
            value,
            // Without a description there is nothing the sources belong to.
            value.description === "" ? [] : references,
          )
        ).id;
      } else if (
        await deps.repository.placeInOrganization(tx, existingId, collection.organizationId)
      ) {
        placeId = existingId;
      } else {
        return { status: "not_found" } as const;
      }

      const position = nextPosition(positions);
      const linked = await deps.repository.linkPlace(
        tx,
        collectionId,
        placeId,
        collection.organizationId,
        position,
      );

      return linked
        ? ({ status: "ok", value: { placeId, position } } as const)
        : ({ status: "conflict", reason: "already_in_collection" } as const);
    },
  );
}

// Partial edit merged with the stored place; the version guards a stale save. The fields of the
// temporary closure are merged by the presence of the key (`null` takes the closure away, no key
// leaves it); `now` is the clock for "today in Poland", a parameter so tests can set it.
export async function updatePlace(
  actor: Actor | null,
  placeId: string,
  input: Readonly<Record<string, unknown>>,
  deps: CatalogDeps,
  now: Date = new Date(),
  fromImport: FromImport = {},
): Promise<CuratorOutcome<PlaceRow>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  if (!isVersion(input.version)) {
    return { status: "invalid", errors: ["version"] };
  }

  const version = input.version;

  return inCuratorContext<PlaceRow>(admitted.actor, deps, async (tx) => {
    const current = await deps.repository.findEditablePlace(tx, placeId);

    if (current === null) {
      return { status: "not_found" } as const;
    }

    if (current.version !== version) {
      return { status: "conflict", reason: "stale_version" } as const;
    }

    const form = validatePlaceInput({
      name: input.name ?? current.name,
      description: input.description ?? current.description,
      address: input.address ?? current.address,
      accessInfo: input.accessInfo ?? current.accessInfo,
      accessRestriction: input.accessRestriction ?? current.accessRestriction,
      eventExclusion: input.eventExclusion ?? current.eventExclusion,
      latitude: input.latitude ?? current.latitude,
      longitude: input.longitude ?? current.longitude,
      visitRadiusM: input.visitRadiusM ?? current.visitRadiusM,
    });

    if (!form.ok) {
      return { status: "invalid", errors: form.errors } as const;
    }

    const availability = mergeUnavailability(
      input,
      {
        until: current.unavailableUntil,
        reason: current.unavailableReason,
        message: current.unavailableMessage,
      },
      warsawToday(now),
    );

    if (availability.kind === "invalid") {
      return { status: "invalid", errors: availability.errors } as const;
    }

    // Sources of the description (D-79): the loader names the whole list; the panel only names
    // positions to remove, counted in the list of this version of the place. An empty description
    // clears the list.
    let references: readonly DescriptionReference[] | null | undefined;

    if (fromImport.references !== undefined) {
      references = validateReferences(fromImport.references);

      if (references === null) {
        return { status: "invalid", errors: ["descriptionReferences"] } as const;
      }
    } else if (input.removedDescriptionReferences !== undefined) {
      references = removeReferences(
        current.descriptionReferences,
        input.removedDescriptionReferences,
      );

      if (references === null) {
        return { status: "invalid", errors: ["removedDescriptionReferences"] } as const;
      }
    }

    if (form.value.description === "") {
      references = [];
    }

    const updated = await deps.repository.updatePlace(
      tx,
      placeId,
      version,
      form.value,
      availability,
      references ?? undefined,
    );

    if (updated === null) {
      return { status: "conflict", reason: "stale_version" } as const;
    }

    if ("rejected" in updated) {
      return { status: "invalid", errors: [updated.rejected] } as const;
    }

    // A description a person changed is no longer the one the file loaded (D-33).
    if (form.value.description !== current.description) {
      await deps.repository.markDescriptionCurated(tx, placeId);
    }

    return { status: "ok", value: updated } as const;
  });
}

// The request lists every place of the collection once, in the new order.
export async function reorderPlaces(
  actor: Actor | null,
  collectionId: string,
  input: Readonly<{ placeIds?: unknown }>,
  deps: CatalogDeps,
): Promise<CuratorOutcome<{ placeIds: readonly string[] }>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  return inCuratorContext<{ placeIds: readonly string[] }>(admitted.actor, deps, async (tx) => {
    const collection = await deps.repository.findEditableCollection(tx, collectionId, {
      lock: true,
    });

    if (collection === null) {
      return { status: "not_found" } as const;
    }

    const current = await deps.repository.listCollectionPlaceIds(tx, collectionId);
    const order = validateReorder(current, input.placeIds);

    if (!order.ok) {
      return { status: "invalid", errors: ["placeIds"] } as const;
    }

    await deps.repository.reorderPlaces(tx, collectionId, order.placeIds);

    return { status: "ok", value: { placeIds: order.placeIds } } as const;
  });
}

// Removes the link only; the place and the visits of explorers stay (R-07).
export async function removePlaceFromCollection(
  actor: Actor | null,
  collectionId: string,
  placeId: string,
  deps: CatalogDeps,
): Promise<CuratorOutcome<null>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  return inCuratorContext<null>(admitted.actor, deps, async (tx) => {
    const collection = await deps.repository.findEditableCollection(tx, collectionId, {
      lock: true,
    });

    if (collection === null) {
      return { status: "not_found" } as const;
    }

    // A published collection keeps at least one place (the collection row is
    // locked above, so two removals cannot both pass this check).
    if (collection.status === "published") {
      const current = await deps.repository.listCollectionPlaceIds(tx, collectionId);

      if (current.length === 1 && current[0] === placeId) {
        return { status: "conflict", reason: "last_place_of_published_collection" } as const;
      }
    }

    return (await deps.repository.unlinkPlace(tx, collectionId, placeId))
      ? ({ status: "ok", value: null } as const)
      : ({ status: "not_found" } as const);
  });
}
