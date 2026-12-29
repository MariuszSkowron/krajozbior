import type { TransactionContext } from "@/lib/db/user-context";

import { eventRefusalOf } from "../domain/event-refusal";
import type { EventRow, EventsRepository, PlaceMark, Refused } from "../application/event-types";

// Raw SQL on the transaction of the use case (user context), so the row policies decide what each
// statement sees or changes (spec E6, D-E6-12). No statement names a user id: the owner of a
// write is the organization checked by the policies and the triggers of the migration.

const eventColumns = `id, collection_id as "collectionId", organization_id as "organizationId",
  name, description, starts_at as "startsAt", ends_at as "endsAt", scope, status,
  card_category as "cardCategory", expected_attendance as "expectedAttendance", version`;

const first = <T>(rows: readonly T[]): T | null => rows[0] ?? null;

// A raw query gives the instants as text; the use cases work with dates.
type RawEvent = Omit<EventRow, "startsAt" | "endsAt"> &
  Readonly<{ startsAt: string | Date; endsAt: string | Date }>;

const toEvent = (row: RawEvent): EventRow => ({
  ...row,
  startsAt: new Date(row.startsAt),
  endsAt: new Date(row.endsAt),
});

const firstEvent = (rows: readonly RawEvent[]): EventRow | null => {
  const row = first(rows);

  return row === null ? null : toEvent(row);
};

// The ids travel as one JSON text: a bound array would be spread into a list of values, which an
// empty set cannot use.
const idList = (ids: readonly string[]) => JSON.stringify(ids);
const idsOf = (parameter: string) =>
  `select v::uuid from jsonb_array_elements_text(${parameter}::jsonb) v`;

/**
 * A write the triggers may refuse (time, overlap, marks, the limit of the scope). A savepoint keeps
 * the transaction usable: the refusal comes back as a reason, any other error is thrown.
 */
async function guarded<T>(
  tx: TransactionContext,
  name: string,
  work: () => Promise<T>,
): Promise<T | Refused> {
  await tx.em.execute(`savepoint ${name}`);

  try {
    const value = await work();

    await tx.em.execute(`release savepoint ${name}`);

    return value;
  } catch (error) {
    const refused = eventRefusalOf(error);

    if (refused === null) {
      throw error;
    }

    await tx.em.execute(`rollback to savepoint ${name}`);

    return { refused };
  }
}

export const postgresEventsRepository: EventsRepository = {
  async listEvents(tx, collectionId) {
    const rows = await tx.em.execute<RawEvent[]>(
      `select ${eventColumns}
         from public.collection_events
        where collection_id = ?
        order by starts_at, id`,
      [collectionId],
    );

    return rows.map(toEvent);
  },

  async listScopePlaceIds(tx, eventIds) {
    if (eventIds.length === 0) {
      return new Map();
    }

    const rows = await tx.em.execute<{ eventId: string; placeId: string }[]>(
      `select event_id as "eventId", place_id as "placeId"
         from public.collection_event_places
        where event_id in (${idsOf("?")})`,
      [idList(eventIds)],
    );
    const byEvent = new Map<string, string[]>();

    for (const { eventId, placeId } of rows) {
      byEvent.set(eventId, [...(byEvent.get(eventId) ?? []), placeId]);
    }

    return byEvent;
  },

  async findEvent(tx, collectionId, eventId, options) {
    return firstEvent(
      await tx.em.execute<RawEvent[]>(
        `select ${eventColumns}
           from public.collection_events
          where id = ? and collection_id = ?${options?.lock === true ? " for no key update" : ""}`,
        [eventId, collectionId],
      ),
    );
  },

  async insertEvent(tx, collection, input) {
    return guarded(tx, "event_insert", async () => {
      const rows = await tx.em.execute<RawEvent[]>(
        `insert into public.collection_events
           (collection_id, organization_id, name, description, starts_at, ends_at, scope,
            card_category, expected_attendance)
         values (?, ?, ?, ?, ?, ?, ?, ?, ?)
         returning ${eventColumns}`,
        [
          collection.id,
          collection.organizationId,
          input.name,
          input.description,
          input.startsAt,
          input.endsAt,
          input.scope,
          input.cardCategory,
          input.expectedAttendance,
        ],
      );

      return toEvent(rows[0]);
    });
  },

  async updateEvent(tx, current, input) {
    // `coalesce(null, column)` keeps the stored instant (with its microseconds) for a time that
    // did not change.
    const changed = (next: Date, stored: Date) =>
      next.getTime() === stored.getTime() ? null : next;

    return guarded(tx, "event_update", async () =>
      firstEvent(
        await tx.em.execute<RawEvent[]>(
          `update public.collection_events
              set name = ?, description = ?,
                  starts_at = coalesce(?::timestamptz, starts_at),
                  ends_at = coalesce(?::timestamptz, ends_at),
                  scope = ?, card_category = ?, expected_attendance = ?,
                  version = version + 1, updated_at = now()
            where id = ? and version = ?
            returning ${eventColumns}`,
          [
            input.name,
            input.description,
            changed(input.startsAt, current.startsAt),
            changed(input.endsAt, current.endsAt),
            input.scope,
            input.cardCategory,
            input.expectedAttendance,
            current.id,
            current.version,
          ],
        ),
      ),
    );
  },

  async setStatus(tx, id, version, status) {
    return guarded(tx, "event_status", async () =>
      firstEvent(
        await tx.em.execute<RawEvent[]>(
          `update public.collection_events
              set status = ?, version = version + 1, updated_at = now()
            where id = ? and version = ?
            returning ${eventColumns}`,
          [status, id, version],
        ),
      ),
    );
  },

  async deleteEvent(tx, id) {
    return guarded(tx, "event_delete", async () => {
      const rows = await tx.em.execute<{ id: string }[]>(
        `delete from public.collection_events where id = ? returning id`,
        [id],
      );

      return rows.length > 0;
    });
  },

  async placeMarks(tx, collectionId, placeIds) {
    if (placeIds.length === 0) {
      return [];
    }

    return tx.em.execute<PlaceMark[]>(
      `select p.id, p.name, p.event_exclusion <> 'none' as excluded,
              exists (
                select from public.collection_places cp
                 where cp.collection_id = ? and cp.place_id = p.id
              ) as "inCollection"
         from public.places p
        where p.id in (${idsOf("?")})`,
      [collectionId, idList(placeIds)],
    );
  },

  async replaceScope(tx, event, removed, added) {
    // D-E6-12 pkt 4: the difference in ONE statement. The triggers of the statement level check
    // the end state (the limit of 500, the last unmarked place), so a swap of 450 places passes.
    return guarded(tx, "event_scope", async () => {
      const rows = await tx.em.execute<{ version: number }[]>(
        `with removed as (
           delete from public.collection_event_places
            where event_id = ? and place_id in (${idsOf("?")})
            returning 1
         ), added as (
           insert into public.collection_event_places (event_id, place_id, organization_id)
           select ?::uuid, v::uuid, ?::uuid from jsonb_array_elements_text(?::jsonb) v
           returning 1
         )
         update public.collection_events
            set version = version + 1, updated_at = now()
          where id = ?
          returning version`,
        [event.id, idList(removed), event.id, event.organizationId, idList(added), event.id],
      );

      return first(rows)?.version ?? null;
    });
  },
};
