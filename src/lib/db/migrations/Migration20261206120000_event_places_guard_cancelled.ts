import { Migration } from "@mikro-orm/migrations";

// E6-1b (review finding S1, V4 of the E6-1a verification): the guard of the scope rows also
// refuses an INSERT into the scope of a cancelled event (23514, constraint
// `collection_event_places_cancelled`), so the rule lives in the database and not only in the use
// case. A cancelled event is frozen (a cancellation is final), and its scope is public. A DELETE
// stays without this lock: the rows of a cancelled event leave with a cascade (a deleted place or
// collection), as before. The rest of the function is as in
// Migration20261205210000_collection_events; `create or replace` keeps the owner and the grants.
export class Migration20261206120000_event_places_guard_cancelled extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create or replace function collection_event_places_guard() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      declare
        v_exclusion text;
        v_event public.collection_events;
        v_event_id uuid := case when tg_op = 'DELETE' then old.event_id else new.event_id end;
      begin
        v_event := (select e from public.collection_events e where e.id = v_event_id);

        if tg_op = 'DELETE' then
          -- (a) the event is gone (a cascade), a draft, or not started; (b) the place left the
          -- collection (it gives no card anyway; this also lets a cascade from a deleted place and
          -- the removal by a catalog load through).
          if v_event.id is null or v_event.status = 'draft'
             or clock_timestamp() < v_event.starts_at then
            return old;
          end if;

          if not exists (
            select
              from public.collection_places cp
             where cp.collection_id = v_event.collection_id and cp.place_id = old.place_id
          ) then
            return old;
          end if;

          raise exception 'the scope of a started event is not changed'
            using errcode = '23514', constraint = 'collection_event_places_started';
        end if;

        if v_event.id is null then
          raise exception 'the event of the scope row is not visible'
            using errcode = '42501', constraint = 'collection_event_places_scope_hidden';
        end if;

        if not (v_event.status = 'draft' or clock_timestamp() < v_event.starts_at) then
          raise exception 'the scope of a started event is not changed'
            using errcode = '23514', constraint = 'collection_event_places_started';
        end if;

        if tg_op = 'UPDATE' then
          return new;
        end if;

        -- A cancelled event that has not started is frozen as well (its scope is public).
        if v_event.status = 'cancelled' then
          raise exception 'the scope of a cancelled event is not changed'
            using errcode = '23514', constraint = 'collection_event_places_cancelled';
        end if;

        -- The place (D-E6-11 pkt 1, D-E6-12 pkt 2): not marked, and in the collection of the event.
        -- One function for the time and the place, so that a row of a 500-place statement costs
        -- one read of the event, not two.
        v_exclusion := (select p.event_exclusion from public.places p where p.id = new.place_id);

        if v_exclusion is null then
          raise exception 'the place of the scope row is not visible'
            using errcode = '42501', constraint = 'collection_event_places_scope_hidden';
        end if;

        if v_exclusion <> 'none' then
          raise exception 'a marked place takes no part in an event'
            using errcode = '23514', constraint = 'collection_event_places_excluded';
        end if;

        if not exists (
          select
            from public.collection_places cp
           where cp.collection_id = v_event.collection_id and cp.place_id = new.place_id
        ) then
          raise exception 'the place is not in the collection of the event'
            using errcode = '23514', constraint = 'collection_event_places_not_in_collection';
        end if;

        return new;
      end
      $$;
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`
      create or replace function collection_event_places_guard() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      declare
        v_exclusion text;
        v_event public.collection_events;
        v_event_id uuid := case when tg_op = 'DELETE' then old.event_id else new.event_id end;
      begin
        v_event := (select e from public.collection_events e where e.id = v_event_id);

        if tg_op = 'DELETE' then
          if v_event.id is null or v_event.status = 'draft'
             or clock_timestamp() < v_event.starts_at then
            return old;
          end if;

          if not exists (
            select
              from public.collection_places cp
             where cp.collection_id = v_event.collection_id and cp.place_id = old.place_id
          ) then
            return old;
          end if;

          raise exception 'the scope of a started event is not changed'
            using errcode = '23514', constraint = 'collection_event_places_started';
        end if;

        if v_event.id is null then
          raise exception 'the event of the scope row is not visible'
            using errcode = '42501', constraint = 'collection_event_places_scope_hidden';
        end if;

        if not (v_event.status = 'draft' or clock_timestamp() < v_event.starts_at) then
          raise exception 'the scope of a started event is not changed'
            using errcode = '23514', constraint = 'collection_event_places_started';
        end if;

        if tg_op = 'UPDATE' then
          return new;
        end if;

        v_exclusion := (select p.event_exclusion from public.places p where p.id = new.place_id);

        if v_exclusion is null then
          raise exception 'the place of the scope row is not visible'
            using errcode = '42501', constraint = 'collection_event_places_scope_hidden';
        end if;

        if v_exclusion <> 'none' then
          raise exception 'a marked place takes no part in an event'
            using errcode = '23514', constraint = 'collection_event_places_excluded';
        end if;

        if not exists (
          select
            from public.collection_places cp
           where cp.collection_id = v_event.collection_id and cp.place_id = new.place_id
        ) then
          raise exception 'the place is not in the collection of the event'
            using errcode = '23514', constraint = 'collection_event_places_not_in_collection';
        end if;

        return new;
      end
      $$;
    `);
  }
}
