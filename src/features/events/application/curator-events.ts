import type { CollectionRow, CuratorOutcome } from "@/features/catalog/application/catalog-types";
import { admitCurator, admitCuratorRead } from "@/features/catalog/application/curator-runner";
import { MAX_PLACES_PER_COLLECTION } from "@/features/catalog/domain/limits";
import { isUuid } from "@/features/catalog/domain/uuid";
import type { Actor } from "@/features/identity/domain/actor";
import type { TransactionContext } from "@/lib/db/user-context";

import {
  attendanceNeedsContact,
  validateEventInput,
  type EventInput,
  type EventRawInput,
} from "../domain/event-input";
import type { EventRefusal } from "../domain/event-refusal";
import { canChangeStatus, canDeleteEvent, canExtendEnd, eventPhase } from "../domain/event-window";
import type {
  EventConflictReason,
  EventDeps,
  EventOutcome,
  EventRow,
  EventWithPlaces,
  Refused,
} from "./event-types";

// Curator use cases for events with a special card (spec E6, E6-S1, D-E6-12). The same steps as
// the use cases of collections: the actor from the session, the write limit, the context of the
// user; the database repeats every rule in triggers (time, overlap, marks, the scope).

const isVersion = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 1;

const isRefused = (value: unknown): value is Refused =>
  typeof value === "object" && value !== null && "refused" in value;

const conflict = (reason: EventConflictReason, places?: readonly string[]) =>
  ({ status: "conflict", reason, ...(places === undefined ? {} : { places }) }) as const;

/** A refusal of the database as an outcome of the use case. */
function refusal(reason: EventRefusal): EventOutcome<never> {
  switch (reason) {
    case "forbidden":
      return { status: "forbidden" };
    case "too_many_places":
      return { status: "too_many_places" };
    default:
      return conflict(reason);
  }
}

/**
 * What the admission of a curator (session, write limit) can refuse: no session or too many
 * writes. The catalog type of the refusal is wider, so it is narrowed to the two that happen.
 */
function admission(refused: Exclude<CuratorOutcome<never>, { status: "ok" }>): EventOutcome<never> {
  return refused.status === "rate_limited"
    ? { status: "rate_limited", retryAfterSeconds: refused.retryAfterSeconds }
    : { status: "unauthenticated" };
}

type Editable = Readonly<{ tx: TransactionContext; collection: CollectionRow }>;

/**
 * Runs `work` in the context of the curator with the collection loaded. A collection the actor
 * cannot edit (another organization, a missing id) is `not_found`, like in the catalog.
 */
async function inCollection<T>(
  actor: Actor,
  collectionId: string,
  deps: EventDeps,
  work: (editable: Editable) => Promise<EventOutcome<T>>,
): Promise<EventOutcome<T>> {
  return deps.withUserContext(actor, async (tx): Promise<EventOutcome<T>> => {
    // A caller without a membership in an approved organization is refused first; which
    // organizations count is decided by the database (app_org_permission).
    if ((await deps.repository.permittedOrganizationIds(tx)).length === 0) {
      return { status: "forbidden" };
    }

    const collection = await deps.repository.findEditableCollection(tx, collectionId);

    return collection === null ? { status: "not_found" } : work({ tx, collection });
  });
}

const withPlaces = async (
  deps: EventDeps,
  tx: TransactionContext,
  rows: readonly EventRow[],
): Promise<readonly EventWithPlaces[]> => {
  const places =
    rows.length === 0
      ? new Map<string, readonly string[]>()
      : await deps.events.listScopePlaceIds(
          tx,
          rows.map((row) => row.id),
        );

  return rows.map((row) => ({ ...row, placeIds: places.get(row.id) ?? [] }));
};

async function oneWithPlaces(
  deps: EventDeps,
  tx: TransactionContext,
  row: EventRow,
): Promise<EventWithPlaces> {
  return (await withPlaces(deps, tx, [row]))[0];
}

// --- reads (the panel) ------------------------------------------------------------------------

export async function listCuratorEvents(
  actor: Actor | null,
  collectionId: string,
  deps: EventDeps,
): Promise<EventOutcome<readonly EventWithPlaces[]>> {
  const admitted = admitCuratorRead(actor);

  if ("refusal" in admitted) {
    return admission(admitted.refusal);
  }

  if (!isUuid(collectionId)) {
    return { status: "not_found" };
  }

  return inCollection<readonly EventWithPlaces[]>(
    admitted.actor,
    collectionId,
    deps,
    async ({ tx }) => ({
      status: "ok",
      value: await withPlaces(deps, tx, await deps.events.listEvents(tx, collectionId)),
    }),
  );
}

// --- writes -----------------------------------------------------------------------------------

export async function createEvent(
  actor: Actor | null,
  collectionId: string,
  input: EventRawInput,
  deps: EventDeps,
): Promise<EventOutcome<EventWithPlaces>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admission(admitted.refusal);
  }

  const form = validateEventInput(input, deps.now());

  if (!form.ok) {
    return { status: "invalid", errors: form.errors };
  }

  return inCollection<EventWithPlaces>(
    admitted.actor,
    collectionId,
    deps,
    async ({ tx, collection }) => {
      const created = await deps.events.insertEvent(tx, collection, form.value);

      return isRefused(created)
        ? refusal(created.refused)
        : { status: "ok", value: await oneWithPlaces(deps, tx, created) };
    },
  );
}

type Loaded = Readonly<{ tx: TransactionContext; collection: CollectionRow; event: EventRow }>;

/** The event of the collection, locked (`for no key update`); a missing one is `not_found`. */
async function inEvent<T>(
  actor: Actor,
  collectionId: string,
  eventId: string,
  deps: EventDeps,
  work: (loaded: Loaded) => Promise<EventOutcome<T>>,
): Promise<EventOutcome<T>> {
  if (!isUuid(collectionId) || !isUuid(eventId)) {
    return { status: "not_found" };
  }

  return inCollection(actor, collectionId, deps, async ({ tx, collection }) => {
    const event = await deps.events.findEvent(tx, collectionId, eventId, { lock: true });

    return event === null ? { status: "not_found" } : work({ tx, collection, event });
  });
}

type EventPatch = EventRawInput & Readonly<{ version?: unknown }>;

// What the stored event gives to the validation when the patch leaves a field out.
function merged(event: EventRow, patch: EventPatch): EventRawInput {
  return {
    name: patch.name ?? event.name,
    description: patch.description === undefined ? event.description : patch.description,
    startsAt: patch.startsAt ?? event.startsAt.toISOString(),
    endsAt: patch.endsAt ?? event.endsAt.toISOString(),
    scope: patch.scope ?? event.scope,
    cardCategory: patch.cardCategory ?? event.cardCategory,
    expectedAttendance:
      patch.expectedAttendance === undefined ? event.expectedAttendance : patch.expectedAttendance,
  };
}

const FIELDS_FROZEN_AFTER_START = [
  "name",
  "description",
  "startsAt",
  "scope",
  "cardCategory",
  "expectedAttendance",
] as const;

function toInput(event: EventRow, endsAt: Date): EventInput {
  return {
    name: event.name,
    description: event.description,
    startsAt: event.startsAt,
    endsAt,
    scope: event.scope,
    cardCategory: event.cardCategory,
    expectedAttendance: event.expectedAttendance,
  };
}

// A change of a cancelled or ended event is refused for every use case that changes it.
function frozen(event: EventRow, deps: EventDeps): EventOutcome<never> | null {
  if (event.status === "cancelled") {
    return conflict("event_cancelled");
  }

  return eventPhase(event, deps.now()) === "ended" ? conflict("event_ended") : null;
}

export async function updateEvent(
  actor: Actor | null,
  collectionId: string,
  eventId: string,
  patch: EventPatch,
  deps: EventDeps,
): Promise<EventOutcome<EventWithPlaces>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admission(admitted.refusal);
  }

  if (!isVersion(patch.version)) {
    return { status: "invalid", errors: ["version"] };
  }

  const version = patch.version;

  return inEvent<EventWithPlaces>(
    admitted.actor,
    collectionId,
    eventId,
    deps,
    async ({ tx, event }) => {
      if (event.version !== version) {
        return conflict("version_conflict");
      }

      const phase = eventPhase(event, deps.now());

      // A draft after its start is neither "running" nor "ended" for the curator: it was never
      // announced, so it can only be deleted (E6-1b, M4).
      if (event.status === "draft" && phase !== "upcoming") {
        return conflict("draft_started");
      }

      const refused = frozen(event, deps);

      if (refused !== null) {
        return refused;
      }

      let input: EventInput;

      if (eventPhase(event, deps.now()) === "running") {
        // A running event only gets a later end (D-E6-4).
        if (FIELDS_FROZEN_AFTER_START.some((field) => patch[field] !== undefined)) {
          return conflict("event_started");
        }

        const endsAt = new Date(typeof patch.endsAt === "string" ? patch.endsAt : NaN);

        if (Number.isNaN(endsAt.getTime()) || !canExtendEnd(event, endsAt)) {
          return { status: "invalid", errors: ["endsAt"] };
        }

        input = toInput(event, endsAt);
      } else {
        const form = validateEventInput(merged(event, patch), deps.now());

        if (!form.ok) {
          return { status: "invalid", errors: form.errors };
        }

        if (event.status === "announced" && form.value.expectedAttendance === null) {
          return { status: "invalid", errors: ["expectedAttendance"] };
        }

        input = form.value;
      }

      const updated = await deps.events.updateEvent(tx, event, input);

      if (updated === null) {
        return conflict("version_conflict");
      }

      return isRefused(updated)
        ? refusal(updated.refused)
        : { status: "ok", value: await oneWithPlaces(deps, tx, updated) };
    },
  );
}

export async function announceEvent(
  actor: Actor | null,
  collectionId: string,
  eventId: string,
  input: Readonly<{ version?: unknown }>,
  deps: EventDeps,
): Promise<EventOutcome<EventWithPlaces>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admission(admitted.refusal);
  }

  if (!isVersion(input.version)) {
    return { status: "invalid", errors: ["version"] };
  }

  const version = input.version;

  const outcome = await inEvent<EventWithPlaces>(
    admitted.actor,
    collectionId,
    eventId,
    deps,
    async ({ tx, collection, event }) => {
      // D-E6-8: while the switch is off, a draft may be written but not announced.
      if (!deps.announceEnabled()) {
        return conflict("events_disabled");
      }

      if (event.version !== version) {
        return conflict("version_conflict");
      }

      if (event.status === "cancelled") {
        return conflict("event_cancelled");
      }

      if (event.status === "announced") {
        return conflict("already_announced");
      }

      if (!canChangeStatus("draft", "announced", eventPhase(event, deps.now()))) {
        return conflict("draft_started");
      }

      if (event.expectedAttendance === null) {
        return { status: "invalid", errors: ["expectedAttendance"] } as const;
      }

      if (collection.status !== "published") {
        return conflict("collection_not_published");
      }

      const scope = await oneWithPlaces(deps, tx, event);

      if (event.scope === "selected_places" && scope.placeIds.length === 0) {
        return conflict("scope_empty");
      }

      const announced = await deps.events.setStatus(tx, event.id, version, "announced");

      if (announced === null) {
        return conflict("version_conflict");
      }

      return isRefused(announced)
        ? refusal(announced.refused)
        : { status: "ok", value: { ...announced, placeIds: scope.placeIds } };
    },
  );

  // E6-Q12: a large event is a note for the operator (no person, only the event and its range).
  if (
    outcome.status === "ok" &&
    outcome.value.expectedAttendance !== null &&
    attendanceNeedsContact(outcome.value.expectedAttendance)
  ) {
    deps.logAnnouncement({
      eventId: outcome.value.id,
      expectedAttendance: outcome.value.expectedAttendance,
      startsAt: outcome.value.startsAt.toISOString(),
    });
  }

  return outcome;
}

export async function cancelEvent(
  actor: Actor | null,
  collectionId: string,
  eventId: string,
  input: Readonly<{ version?: unknown }>,
  deps: EventDeps,
): Promise<EventOutcome<EventWithPlaces>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admission(admitted.refusal);
  }

  if (!isVersion(input.version)) {
    return { status: "invalid", errors: ["version"] };
  }

  const version = input.version;

  return inEvent<EventWithPlaces>(
    admitted.actor,
    collectionId,
    eventId,
    deps,
    async ({ tx, event }) => {
      if (event.version !== version) {
        return conflict("version_conflict");
      }

      const refused = frozen(event, deps);

      if (refused !== null) {
        return refused;
      }

      if (!canChangeStatus(event.status, "cancelled", eventPhase(event, deps.now()))) {
        return conflict("not_announced");
      }

      const cancelled = await deps.events.setStatus(tx, event.id, version, "cancelled");

      if (cancelled === null) {
        return conflict("version_conflict");
      }

      return isRefused(cancelled)
        ? refusal(cancelled.refused)
        : { status: "ok", value: await oneWithPlaces(deps, tx, cancelled) };
    },
  );
}

export async function deleteEvent(
  actor: Actor | null,
  collectionId: string,
  eventId: string,
  deps: EventDeps,
): Promise<EventOutcome<null>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admission(admitted.refusal);
  }

  return inEvent<null>(admitted.actor, collectionId, eventId, deps, async ({ tx, event }) => {
    // The status comes first: a running or an upcoming announced event gets the same refusal.
    if (!canDeleteEvent(event.status)) {
      return conflict("event_not_draft");
    }

    const deleted = await deps.events.deleteEvent(tx, event.id);

    if (isRefused(deleted)) {
      return refusal(deleted.refused);
    }

    return deleted ? { status: "ok", value: null } : { status: "not_found" };
  });
}

export type EventPlacesInput = Readonly<{ version?: unknown; placeIds?: unknown }>;

/**
 * The whole scope "selected places" in one write (D-E6-12): the full target set, at most 500
 * places, one statement. A set with a marked place or a place outside the collection changes
 * nothing; the names of the marked places come back so the panel can list them.
 */
export async function setEventPlaces(
  actor: Actor | null,
  collectionId: string,
  eventId: string,
  input: EventPlacesInput,
  deps: EventDeps,
): Promise<EventOutcome<EventWithPlaces>> {
  const admitted = await admitCurator(actor, deps);

  if ("refusal" in admitted) {
    return admission(admitted.refusal);
  }

  if (!isVersion(input.version)) {
    return { status: "invalid", errors: ["version"] };
  }

  const { placeIds } = input;

  if (!Array.isArray(placeIds) || !placeIds.every(isUuid)) {
    return { status: "invalid", errors: ["placeIds"] };
  }

  // Identifiers are compared in lower case: the database writes them so, and an identifier in
  // capitals is the same place, not "outside the collection".
  const wanted: readonly string[] = placeIds.map((id) => id.toLowerCase());

  if (new Set(wanted).size !== wanted.length) {
    return { status: "invalid", errors: ["placeIds"] };
  }

  if (wanted.length > MAX_PLACES_PER_COLLECTION) {
    return { status: "too_many_places" };
  }
  const version = input.version;

  return inEvent<EventWithPlaces>(
    admitted.actor,
    collectionId,
    eventId,
    deps,
    async ({ tx, event }) => {
      if (event.scope !== "selected_places") {
        return conflict("scope_not_selected");
      }

      if (event.version !== version) {
        return conflict("version_conflict");
      }

      if (event.status === "cancelled") {
        return conflict("event_cancelled");
      }

      if (eventPhase(event, deps.now()) !== "upcoming") {
        return conflict(event.status === "draft" ? "draft_started" : "event_started");
      }

      if (wanted.length === 0 && event.status === "announced") {
        return conflict("scope_empty");
      }

      const marks = await deps.events.placeMarks(tx, event.collectionId, wanted);
      const known = new Map(marks.map((mark) => [mark.id, mark]));

      if (wanted.some((id) => known.get(id)?.inCollection !== true)) {
        return conflict("place_not_in_collection");
      }

      const excluded = marks.filter((mark) => mark.excluded).map((mark) => mark.name);

      if (excluded.length > 0) {
        return conflict("place_excluded", excluded);
      }

      const current = (await deps.events.listScopePlaceIds(tx, [event.id])).get(event.id) ?? [];
      const target = new Set(wanted);
      const stored = new Set(current);
      const removed = current.filter((id) => !target.has(id));
      const added = wanted.filter((id) => !stored.has(id));

      const next = await deps.events.replaceScope(tx, event, removed, added);

      if (next === null) {
        return conflict("version_conflict");
      }

      return isRefused(next)
        ? refusal(next.refused)
        : { status: "ok", value: { ...event, version: next, placeIds: wanted } };
    },
  );
}
