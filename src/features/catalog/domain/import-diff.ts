import type { CollectionInput, CollectionKind, CollectionStatus, Region } from "./collection";
import { sameReferences, type DescriptionReference } from "./description-reference";
import type { PlaceInput } from "./place";

// Pure decisions of loading an approved collection file: what to do with one
// place or collection, given the file and the stored state. No database, so
// the same rules serve the preview and the real load. The load always decides
// again under the lock (a preview is only information).

/** What the key table remembers about an entity loaded earlier. */
export type ImportKeyState = Readonly<{
  entityId: string;
  importedVersion: number;
  /** Composition of a collection as the loader left it; `null` for a place. */
  importedPlaces: readonly string[] | null;
}>;

export type StoredPlace = Readonly<{
  version: number;
  content: PlaceInput;
  /** Sources of the description as stored; `[]` when none. */
  references: readonly DescriptionReference[];
}>;

/**
 * The list to write when the loader updates a place (D-79): the one of the file; without it the
 * stored list stays, except after a change of the description (it belonged to the old text).
 * `undefined`: leave the stored list alone.
 */
export function referencesAfterUpdate(
  stored: StoredPlace,
  wanted: PlaceInput,
  wantedReferences: readonly DescriptionReference[] | undefined,
): readonly DescriptionReference[] | undefined {
  if (wantedReferences !== undefined) {
    return wantedReferences;
  }

  return stored.content.description === wanted.description ? undefined : [];
}

/** True when a place edited by hand keeps a description or sources other than those of the file. */
export function descriptionDiffers(
  stored: StoredPlace,
  wanted: PlaceInput,
  wantedReferences: readonly DescriptionReference[] | undefined,
): boolean {
  return (
    stored.content.description !== wanted.description ||
    (wantedReferences !== undefined && !sameReferences(stored.references, wantedReferences))
  );
}

export type PlaceDecision =
  "create" | "noop" | "update" | "kept_manual_edit" | "kept_manual_delete";

function samePlaceContent(a: PlaceInput, b: PlaceInput): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.address === b.address &&
    a.accessInfo === b.accessInfo &&
    a.accessRestriction === b.accessRestriction &&
    // A file that does not name the mark never changes it (D-E6-11 pkt 6); `none` named
    // explicitly is a change like any other field.
    (b.eventExclusion === undefined || a.eventExclusion === b.eventExclusion) &&
    Number(a.latitude) === Number(b.latitude) &&
    Number(a.longitude) === Number(b.longitude) &&
    Number(a.visitRadiusM) === Number(b.visitRadiusM)
  );
}

/**
 * `key` undefined: never loaded. `stored` null: the entity is gone or not
 * visible (a curator deleted it): the owner's deletion wins, it is not
 * created again. A version other than the loaded one: edited in the panel.
 */
export function decidePlace(
  key: ImportKeyState | undefined,
  stored: StoredPlace | null,
  wanted: PlaceInput,
  wantedReferences?: readonly DescriptionReference[],
): PlaceDecision {
  if (key === undefined) {
    return "create";
  }
  if (stored === null) {
    return "kept_manual_delete";
  }
  if (stored.version !== key.importedVersion) {
    return "kept_manual_edit";
  }

  // A file without sources leaves them alone for the same description (a change of the
  // description is already an update).
  const sameList =
    wantedReferences === undefined || sameReferences(stored.references, wantedReferences);

  return samePlaceContent(stored.content, wanted) && sameList ? "noop" : "update";
}

export type StoredCollection = Readonly<{
  version: number;
  status: CollectionStatus;
  /** Set once the collection was published, also after a withdrawal. */
  firstPublishedAt: Date | string | null;
  content: CollectionInput;
  placeIds: readonly string[];
  /** Extra voivodeships as stored; absent counts as none. Not part of `content` (see `decideExtraRegions`). */
  extraRegions?: readonly Region[];
  /** Kind as stored; absent counts as `theme`. Not part of `content` (see `decideKind`). */
  kind?: CollectionKind;
}>;

export type CollectionContentDecision =
  | "create"
  | "noop"
  | "update"
  | "kept_manual_edit"
  | "kept_manual_delete"
  | "skipped_already_published";

export type CompositionDecision =
  "sync" | "kept_manual_edit" | "kept_manual_delete" | "skipped_already_published";

export type ExtraRegionsDecision = "set" | "noop" | "not_in_file" | "kept_manual_delete";

/**
 * Extra voivodeships follow the file whenever it names them (`wanted` not null), also for a
 * published collection or one edited in the panel: they are a place in the filter, not content,
 * and do not touch the version. `stored` null: the collection is gone (the owner's deletion
 * wins). The lists are compared as sets (the database does not promise an order).
 */
export function decideExtraRegions(
  stored: readonly Region[] | null,
  wanted: readonly Region[] | null,
): ExtraRegionsDecision {
  if (stored === null) {
    return "kept_manual_delete";
  }
  if (wanted === null) {
    return "not_in_file";
  }

  const same = stored.length === wanted.length && wanted.every((region) => stored.includes(region));

  return same ? "noop" : "set";
}

export type KindDecision = "set" | "noop" | "not_in_file" | "kept_manual_delete";

/**
 * The kind (land or theme) follows the file whenever it names it (`wanted` not null), also for
 * a published collection or one edited in the panel: it is an order of the catalog, not content,
 * and does not touch the version. `stored` null: the collection is gone (the owner's deletion
 * wins).
 */
export function decideKind(
  stored: CollectionKind | null,
  wanted: CollectionKind | null,
): KindDecision {
  if (stored === null) {
    return "kept_manual_delete";
  }
  if (wanted === null) {
    return "not_in_file";
  }

  return stored === wanted ? "noop" : "set";
}

export type CollectionDecision = Readonly<{
  content: CollectionContentDecision;
  composition: CompositionDecision;
}>;

export function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * Title, summary and region follow the file only in a draft whose version is
 * the loaded one. Composition and order also need the places to be as the
 * loader left them: adding, removing and reordering in the panel does not
 * raise the version, so the stored list shows it.
 */
export function decideCollection(
  key: ImportKeyState | undefined,
  stored: StoredCollection | null,
  wanted: CollectionInput,
): CollectionDecision {
  if (key === undefined) {
    return { content: "create", composition: "sync" };
  }
  if (stored === null) {
    return { content: "kept_manual_delete", composition: "kept_manual_delete" };
  }
  // Published at any time (a withdrawn draft too): content and composition stay.
  // The loader records the version it left after publishing, so a version that
  // differs means the owner edited it in the panel since.
  if (stored.status === "published" || stored.firstPublishedAt !== null) {
    const edited = stored.version !== key.importedVersion;
    const kind = edited ? "kept_manual_edit" : "skipped_already_published";

    return { content: kind, composition: kind };
  }

  const untouched = stored.version === key.importedVersion;
  const sameComposition = sameIds(stored.placeIds, key.importedPlaces ?? []);
  const composition = untouched && sameComposition ? "sync" : "kept_manual_edit";

  if (!untouched) {
    return { content: "kept_manual_edit", composition };
  }

  const same =
    stored.content.title === wanted.title &&
    stored.content.summary === wanted.summary &&
    stored.content.region === wanted.region;

  return { content: same ? "noop" : "update", composition };
}

export type CompositionDiff = Readonly<{
  remove: readonly string[];
  add: readonly string[];
  reorder: boolean;
}>;

/** Steps that turn `current` into `desired`: remove, append the missing in file order, reorder. */
export function diffComposition(
  current: readonly string[],
  desired: readonly string[],
): CompositionDiff {
  const wanted = new Set(desired);
  const present = new Set(current);
  const remove = current.filter((id) => !wanted.has(id));
  const add = desired.filter((id) => !present.has(id));
  const after = [...current.filter((id) => wanted.has(id)), ...add];

  return { remove, add, reorder: !sameIds(after, desired) };
}
