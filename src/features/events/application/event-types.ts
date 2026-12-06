import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import type { TransactionContext } from "@/lib/db/user-context";

import type { CardCategory } from "../domain/card-category";
import type { EventStatus } from "../domain/event-window";
import type { EventInput, EventScope, ExpectedAttendance } from "../domain/event-input";
import type { EventRefusal } from "../domain/event-refusal";

// An event of a collection as the curator panel sees it (spec E6, E6-S1). Times are instants.
export type EventRow = Readonly<{
  id: string;
  collectionId: string;
  organizationId: string;
  name: string;
  description: string | null;
  startsAt: Date;
  endsAt: Date;
  scope: EventScope;
  status: EventStatus;
  cardCategory: CardCategory;
  expectedAttendance: ExpectedAttendance | null;
  version: number;
}>;

/** An event with the ids of its selected places (empty for the scope "all places"). */
export type EventWithPlaces = EventRow & Readonly<{ placeIds: readonly string[] }>;

/** A place as the choice of an event needs it: its name and whether it may be in the scope. */
export type PlaceMark = Readonly<{
  id: string;
  name: string;
  inCollection: boolean;
  excluded: boolean;
}>;

export type EventConflictReason =
  | Exclude<EventRefusal, "forbidden" | "too_many_places">
  | "version_conflict"
  | "events_disabled"
  | "scope_not_selected"
  | "already_announced"
  | "draft_started"
  | "not_announced";

export type EventOutcome<T> =
  | Readonly<{ status: "ok"; value: T }>
  | Readonly<{ status: "unauthenticated" }>
  | Readonly<{ status: "forbidden" }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "rate_limited"; retryAfterSeconds: number }>
  | Readonly<{ status: "invalid"; errors: readonly string[] }>
  | Readonly<{ status: "too_many_places" }>
  | Readonly<{
      status: "conflict";
      reason: EventConflictReason;
      /** Names of the places behind `place_excluded`, so the panel can list them. */
      places?: readonly string[];
    }>;

/** What a write the database may refuse returns instead of throwing (a savepoint keeps the transaction). */
export type Refused = Readonly<{ refused: EventRefusal }>;

// All database access of the events. Every method runs inside the context the use case opened,
// so the row policies decide what it sees or changes (spec E6, D-E6-12).
export interface EventsRepository {
  /** The events of a collection, soonest first (the panel shows all states). */
  listEvents(tx: TransactionContext, collectionId: string): Promise<readonly EventRow[]>;
  /** Selected places by event id. */
  listScopePlaceIds(
    tx: TransactionContext,
    eventIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>>;
  /** `lock` takes `for no key update`, the mode of the triggers (D-E6-12 pkt 4). */
  findEvent(
    tx: TransactionContext,
    collectionId: string,
    eventId: string,
    options?: { lock?: boolean },
  ): Promise<EventRow | null>;
  /** A new event is always a draft. */
  insertEvent(
    tx: TransactionContext,
    collection: Readonly<{ id: string; organizationId: string }>,
    input: EventInput,
  ): Promise<EventRow | Refused>;
  /**
   * Writes `input` over the stored event `current` (its id and version pick the row). A time that
   * did not change is not written: the database keeps microseconds, a date only milliseconds, so
   * writing it back would move a start the time rules freeze. `null` when the version is gone.
   */
  updateEvent(
    tx: TransactionContext,
    current: EventRow,
    input: EventInput,
  ): Promise<EventRow | Refused | null>;
  setStatus(
    tx: TransactionContext,
    id: string,
    version: number,
    status: "announced" | "cancelled",
  ): Promise<EventRow | Refused | null>;
  deleteEvent(tx: TransactionContext, id: string): Promise<boolean | Refused>;
  /** Marks of the given places as the actor sees them; a place the actor cannot see is absent. */
  placeMarks(
    tx: TransactionContext,
    collectionId: string,
    placeIds: readonly string[],
  ): Promise<readonly PlaceMark[]>;
  /**
   * Replaces the scope by its difference in ONE statement (D-E6-12 pkt 4) and raises the version.
   * `null` when the row is gone.
   */
  replaceScope(
    tx: TransactionContext,
    event: Pick<EventRow, "id" | "organizationId">,
    removed: readonly string[],
    added: readonly string[],
  ): Promise<number | Refused | null>;
}

/** What the announcement writes for the operator: no person, only the event and its range (E6-Q12). */
export type AnnouncementEntry = Readonly<{
  eventId: string;
  expectedAttendance: ExpectedAttendance;
  startsAt: string;
}>;

export type EventDeps = CatalogDeps &
  Readonly<{
    events: EventsRepository;
    now: () => Date;
    /** `EVENTS_ANNOUNCE_ENABLED` (D-E6-8): off by default. */
    announceEnabled: () => boolean;
    logAnnouncement: (entry: AnnouncementEntry) => void;
  }>;
