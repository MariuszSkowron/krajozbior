import { Migration } from "@mikro-orm/migrations";

// E6-1a (spec E6, D-E6-4, D-E6-5, D-E6-10, D-E6-11, D-E6-12; docs/data-isolation.md sections 2 and 5):
// events with a special card, the base of the database.
//
// Data classes. `collection_events` and `collection_event_places` are public for an announced or
// cancelled event of a published collection of an approved organization and CUR for a draft: a
// member of the organization reads them, an explorer, a guest and a member of another organization
// see only the public ones. Only `full_edit` of the organization writes them. No other role has a
// grant: `krajozbior_auth` and `krajozbior_ops` get nothing, and `krajozbior_owner` has no write
// policy, so under FORCE it writes no row of the scope either.
//
// The rules live in the database, not only in the use case (a use case that errs, or a raw
// statement, meets the same wall):
//  - time (D-E6-4, D-E6-10): after the start only the end may move later and `announced` may go to
//    `cancelled`; after the end nothing changes; a draft or a not yet started event can be deleted
//    (this also lets the cascade of a draft collection through); rows of the scope follow the
//    event, with the exceptions of D-E6-10 pkt 3 for a cascade and for a place that left the
//    collection;
//  - overlap (D-E6-5): no two announced events of one collection overlap (a lock per collection);
//  - the mark of a place (D-E6-11, [P] E6-P1 A): a place marked as a place of worship, memory or a
//    military area is not put in a scope, and an announced event keeps at least one unmarked place;
//  - the scope (D-E6-12): at most 500 rows per event and the guard of the last unmarked place are
//    checked at the END OF EACH STATEMENT by two statement-level triggers with transition tables
//    (tests/integration/events-scope-trigger-semantics.test.ts holds the PostgreSQL behaviour this
//    relies on), so one statement can replace the whole scope (450 -> 450).
//
// Triggers are not SECURITY DEFINER and have `search_path = ''`: they run with the rights and the
// row security of the writer. A cascade (deleting a collection, an event or a place) runs the row
// triggers as the table owner without forced row security and the statement-level triggers at the
// end of the statement, as the role of the statement (D-E6-10 pkt 5).
//
// The row triggers of `collection_events` run in the order of their names: the time guard first,
// so a frozen change is refused before any lock is taken.
//
// A single row is read into a composite variable with `v := (select ...)` (the pattern of the
// news and report functions), not with `select ... into`.
//
// Frozen lists (copies of the lists in src/features/events/domain and src/features/catalog/domain;
// an integration test compares them).

const quoted = (values: readonly string[]) => values.map((value) => `'${value}'`).join(", ");
const cardCategories = quoted([
  "culture_night",
  "heritage",
  "national_holiday",
  "nature_sky",
  "trail_community",
  "krajozbior",
]);
const eventExclusions = quoted(["none", "worship", "memorial", "military"]);

// "Publicly visible" collection: published, owned by an approved organization.
const publicCollection = (collection: string) => `
  exists (
    select
      from public.collections pc
      join public.organizations po on po.id = pc.organization_id
     where pc.id = ${collection}
       and pc.status = 'published'
       and po.status = 'approved'
  )`;

export class Migration20261205210000_collection_events extends Migration {
  override async up(): Promise<void> {
    // E6-P1 A (D-E6-11): the mark of a place that never takes part in an event. A public column of
    // `places` like the rest of the place, written under the same policy (`full_edit`).
    this.addSql(`
      alter table places
        add column event_exclusion text not null default 'none'
          check (event_exclusion in (${eventExclusions}));
    `);
    this.addSql(`grant insert (event_exclusion) on places to krajozbior_app;`);
    this.addSql(`grant update (event_exclusion) on places to krajozbior_app;`);

    this.addSql(`
      create table collection_events (
        id uuid primary key default gen_random_uuid(),
        collection_id uuid not null,
        organization_id uuid not null,
        name text not null
          check (char_length(name) between 3 and 80 and position('<' in name) = 0),
        description text null
          check (char_length(description) <= 280 and position('<' in description) = 0),
        starts_at timestamptz not null,
        ends_at timestamptz not null,
        scope text not null check (scope in ('all_places', 'selected_places')),
        status text not null default 'draft' check (status in ('draft', 'announced', 'cancelled')),
        card_category text not null default 'krajozbior'
          check (card_category in (${cardCategories})),
        expected_attendance text null
          check (expected_attendance in ('up_to_100', '100_500', 'over_500')),
        version integer not null default 1,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        unique (id, organization_id),
        constraint collection_events_window_check check (
          ends_at > starts_at
          and ends_at - starts_at between interval '1 hour' and interval '14 days'
        ),
        constraint collection_events_attendance_check
          check (status = 'draft' or expected_attendance is not null),
        foreign key (collection_id, organization_id)
          references collections (id, organization_id) on delete cascade
      );
    `);
    this.addSql(
      `create index collection_events_organization_id_idx on collection_events (organization_id);`,
    );
    // The partial index below skips drafts and cancelled events; the cascade of a deleted
    // collection (and its foreign key) looks every event of the collection up by this column.
    this.addSql(
      `create index collection_events_collection_id_idx on collection_events (collection_id);`,
    );
    this.addSql(`
      create index collection_events_announced_idx on collection_events (collection_id, starts_at)
        where status = 'announced';
    `);

    // The scope "selected places": a row per place. A place that is deleted takes its row (D-E6-10).
    this.addSql(`
      create table collection_event_places (
        event_id uuid not null,
        place_id uuid not null,
        organization_id uuid not null,
        primary key (event_id, place_id),
        foreign key (event_id, organization_id)
          references collection_events (id, organization_id) on delete cascade,
        foreign key (place_id, organization_id)
          references places (id, organization_id) on delete cascade
      );
    `);
    this.addSql(
      `create index collection_event_places_place_id_idx on collection_event_places (place_id);`,
    );
    this.addSql(
      `create index collection_event_places_organization_id_idx on collection_event_places (organization_id);`,
    );

    for (const table of ["collection_events", "collection_event_places"]) {
      this.addSql(`alter table ${table} enable row level security;`);
      // FORCE: the table owner is bound by the policies too.
      this.addSql(`alter table ${table} force row level security;`);
      this.addSql(
        `revoke all on ${table} from public, krajozbior_app, krajozbior_auth, krajozbior_ops;`,
      );
    }

    this.addSql(`grant select on collection_events, collection_event_places to krajozbior_app;`);
    this.addSql(`
      grant insert (collection_id, organization_id, name, description, starts_at, ends_at, scope,
                    status, card_category, expected_attendance)
        on collection_events to krajozbior_app;
    `);
    this.addSql(`
      grant update (name, description, starts_at, ends_at, scope, status, card_category,
                    expected_attendance, version, updated_at)
        on collection_events to krajozbior_app;
    `);
    this.addSql(`grant delete on collection_events to krajozbior_app;`);
    this.addSql(
      `grant insert (event_id, place_id, organization_id) on collection_event_places to krajozbior_app;`,
    );
    this.addSql(`grant delete on collection_event_places to krajozbior_app;`);

    // collection_events: an announced or cancelled event of a public collection is public.
    this.addSql(`
      create policy collection_events_select on collection_events for select to krajozbior_app
        using (
          (status <> 'draft' and ${publicCollection("collection_events.collection_id")})
          or app_org_permission(organization_id) is not null
        );
    `);
    this.addSql(`
      create policy collection_events_insert on collection_events for insert to krajozbior_app
        with check (app_org_permission(organization_id) = 'full_edit');
    `);
    this.addSql(`
      create policy collection_events_update on collection_events for update to krajozbior_app
        using (app_org_permission(organization_id) = 'full_edit')
        with check (app_org_permission(organization_id) = 'full_edit');
    `);
    this.addSql(`
      create policy collection_events_delete on collection_events for delete to krajozbior_app
        using (app_org_permission(organization_id) = 'full_edit');
    `);

    // collection_event_places: the same visibility as the event it belongs to. The delete policy is
    // the update policy of the event (M2 of the review): whoever may delete a row of the scope may
    // also lock the row of the event in the trigger below.
    this.addSql(`
      create policy collection_event_places_select on collection_event_places
        for select to krajozbior_app
        using (
          app_org_permission(organization_id) is not null
          or exists (
            select
              from public.collection_events e
             where e.id = collection_event_places.event_id
               and e.status <> 'draft'
               and ${publicCollection("e.collection_id")}
          )
        );
    `);
    this.addSql(`
      create policy collection_event_places_insert on collection_event_places
        for insert to krajozbior_app
        with check (app_org_permission(organization_id) = 'full_edit');
    `);
    this.addSql(`
      create policy collection_event_places_delete on collection_event_places
        for delete to krajozbior_app
        using (app_org_permission(organization_id) = 'full_edit');
    `);

    // --- collection_events: time (D-E6-4, D-E6-10 pkt 2) ----------------------------------------
    this.addSql(`
      create function collection_events_guard_time() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      declare
        v_now timestamptz := clock_timestamp();
      begin
        if tg_op = 'DELETE' then
          -- A draft is never public and never gave a card; a not yet started event has no history.
          if old.status = 'draft' or v_now < old.starts_at then
            return old;
          end if;

          raise exception 'a started event is not deleted'
            using errcode = '23514', constraint = 'collection_events_started';
        end if;

        if v_now < old.starts_at then
          return new;
        end if;

        if v_now >= old.ends_at then
          raise exception 'an ended event is not changed'
            using errcode = '23514', constraint = 'collection_events_ended';
        end if;

        -- Running: only a later end and the cancellation of an announced event.
        if old.status = 'announced'
           and new.status in ('announced', 'cancelled')
           and new.ends_at >= old.ends_at
           and new.starts_at = old.starts_at
           and new.collection_id = old.collection_id
           and new.organization_id = old.organization_id
           and new.name = old.name
           and new.description is not distinct from old.description
           and new.scope = old.scope
           and new.card_category = old.card_category
           and new.expected_attendance is not distinct from old.expected_attendance
        then
          return new;
        end if;

        raise exception 'a running event only gets a later end or is cancelled'
          using errcode = '23514', constraint = 'collection_events_started';
      end
      $$;
    `);
    this.addSql(`revoke all on function collection_events_guard_time() from public;`);
    this.addSql(`
      create trigger collection_events_a_time before update or delete on collection_events
        for each row execute function collection_events_guard_time();
    `);

    // --- collection_events: states (D-E6-4, owner's decision after review A of E6-1a) ----------
    // A new event is a draft or announced (never cancelled), and an announced one starts in the
    // future. Only `draft -> announced` and `announced -> cancelled` change the state; a
    // cancellation is final (nothing leaves `cancelled`). Announcing, and moving the start of an
    // announced event, never put the start in the past. A running event keeps its start (the time
    // guard). Named so that it runs right after the time guard and before the locks of the rest.
    this.addSql(`
      create function collection_events_guard_state() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      begin
        if tg_op = 'INSERT' then
          if new.status = 'cancelled' then
            raise exception 'a new event is a draft or announced'
              using errcode = '23514', constraint = 'collection_events_state';
          end if;
        elsif new.status is distinct from old.status then
          if old.status = 'cancelled' then
            raise exception 'a cancelled event stays cancelled'
              using errcode = '23514', constraint = 'collection_events_state';
          end if;

          if old.status = 'announced' and new.status = 'draft' then
            raise exception 'an announced event is edited or cancelled, not taken back to a draft'
              using errcode = '23514', constraint = 'collection_events_state';
          end if;

          if new.status = 'cancelled' and old.status <> 'announced' then
            raise exception 'only an announced event is cancelled'
              using errcode = '23514', constraint = 'collection_events_state';
          end if;
        end if;

        -- A cancelled event is frozen, and the cancellation itself changes nothing but the status:
        -- every other column stays as it was, except the technical ones (version, updated_at).
        -- Otherwise a cancelled event could be moved into the past and stay in a published
        -- collection for good.
        if tg_op = 'UPDATE' and (old.status = 'cancelled' or new.status = 'cancelled')
           and (to_jsonb(new) - 'status' - 'version' - 'updated_at')
               is distinct from (to_jsonb(old) - 'status' - 'version' - 'updated_at') then
          raise exception 'a cancelled event is not changed, and the cancellation changes nothing else'
            using errcode = '23514', constraint = 'collection_events_state';
        end if;

        if new.status = 'announced'
           and (tg_op = 'INSERT' or old.status <> 'announced'
                or new.starts_at is distinct from old.starts_at)
           and new.starts_at <= clock_timestamp() then
          raise exception 'an announced event starts in the future'
            using errcode = '23514', constraint = 'collection_events_starts_in_past';
        end if;

        return new;
      end
      $$;
    `);
    this.addSql(`revoke all on function collection_events_guard_state() from public;`);
    this.addSql(`
      create trigger collection_events_ab_state before insert or update on collection_events
        for each row execute function collection_events_guard_state();
    `);

    // --- collection_events: announcing (D-E6-11 pkt 2, N-2) --------------------------------------
    // Only three shapes are checked: an insert as `announced`, the move to `announced`, and a
    // change of `scope` of an announced event. Other changes (a later end of a running event, the
    // cancellation, a new name) are not, so a mark set during the event cannot block a repair.
    this.addSql(`
      create function collection_events_guard_announce() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      declare
        v_becoming boolean;
        v_collection_status text;
      begin
        if new.status <> 'announced' then
          return new;
        end if;

        if tg_op = 'UPDATE' then
          v_becoming := old.status <> 'announced';

          if not v_becoming and new.scope = old.scope then
            return new;
          end if;
        else
          v_becoming := true;
        end if;

        if v_becoming then
          v_collection_status := (
            select c.status from public.collections c where c.id = new.collection_id
          );

          if v_collection_status is distinct from 'published' then
            raise exception 'an event is announced only in a published collection'
              using errcode = '23514', constraint = 'collection_events_collection_unpublished';
          end if;
        end if;

        if new.scope = 'selected_places' then
          -- A new row has no scope yet, so it is refused whatever the collection holds: the
          -- use case announces in the order draft -> scope -> announcement (N-2).
          if tg_op = 'INSERT' or not exists (
            select
              from public.collection_event_places s
              join public.places p on p.id = s.place_id
              join public.collection_places cp
                on cp.collection_id = new.collection_id and cp.place_id = s.place_id
             where s.event_id = new.id and p.event_exclusion = 'none'
          ) then
            raise exception 'an announced event needs an unmarked place'
              using errcode = '23514', constraint = 'collection_events_scope_unmarked';
          end if;
        elsif not exists (
          select
            from public.collection_places cp
            join public.places p on p.id = cp.place_id
           where cp.collection_id = new.collection_id and p.event_exclusion = 'none'
        ) then
          raise exception 'an announced event needs an unmarked place'
            using errcode = '23514', constraint = 'collection_events_scope_unmarked';
        end if;

        return new;
      end
      $$;
    `);
    this.addSql(`revoke all on function collection_events_guard_announce() from public;`);
    this.addSql(`
      create trigger collection_events_b_announce
        before insert or update of status, scope on collection_events
        for each row execute function collection_events_guard_announce();
    `);

    // --- collection_events: no overlap of announced events (D-E6-5) ------------------------------
    this.addSql(`
      create function collection_events_guard_overlap() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      begin
        if new.status <> 'announced' then
          return new;
        end if;

        if tg_op = 'UPDATE'
           and old.status = new.status
           and old.starts_at = new.starts_at
           and old.ends_at = new.ends_at then
          return new;
        end if;

        -- One writer at a time per collection; the check below then reads a fresh snapshot, so a
        -- waiting transaction sees the event the first one committed.
        perform pg_advisory_xact_lock(
          hashtextextended('collection_events:' || new.collection_id::text, 0));

        if exists (
          select
            from public.collection_events o
           where o.collection_id = new.collection_id
             and o.id <> new.id
             and o.status = 'announced'
             and o.starts_at < new.ends_at
             and new.starts_at < o.ends_at
        ) then
          raise exception 'announced events of a collection do not overlap'
            using errcode = '23P01', constraint = 'collection_events_overlap';
        end if;

        return new;
      end
      $$;
    `);
    this.addSql(`revoke all on function collection_events_guard_overlap() from public;`);
    this.addSql(`
      create trigger collection_events_c_overlap before insert or update on collection_events
        for each row execute function collection_events_guard_overlap();
    `);

    // --- collection_event_places: time and place (D-E6-4, D-E6-10 pkt 3, D-E6-11 pkt 1) ----------
    this.addSql(`
      create function collection_event_places_guard() returns trigger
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
    this.addSql(`revoke all on function collection_event_places_guard() from public;`);
    this.addSql(`
      create trigger collection_event_places_a_guard
        before insert or update or delete on collection_event_places
        for each row execute function collection_event_places_guard();
    `);

    // --- collection_event_places: limit and the guard of the last unmarked place (D-E6-12 pkt 1) --
    // One function, two statement-level triggers (PostgreSQL refuses transition tables on a
    // trigger with more than one event). A row of the scope is never updated (no grant); should an
    // UPDATE grant come, this function gets a third trigger.
    this.addSql(`
      create function collection_event_places_scope_check() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      declare
        v_event_id uuid;
        v_event_ids uuid[];
        v_event public.collection_events;
      begin
        if tg_op = 'INSERT' then
          v_event_ids := (select array_agg(distinct event_id order by event_id) from inserted_rows);
        else
          v_event_ids := (select array_agg(distinct event_id order by event_id) from deleted_rows);
        end if;

        -- A statement that touched no row (also a cascade that found none) checks nothing.
        if v_event_ids is null then
          return null;
        end if;

        -- The events are locked in the order of their ids, so two statements that touch several
        -- events (two cascades) cannot wait for each other in a circle.
        foreach v_event_id in array v_event_ids
        loop
          -- for no key update: an insert into the scope holds key share on the event row, which
          -- 'for update' would clash with; this mode serializes the writers of one event.
          v_event := (
            select e from public.collection_events e where e.id = v_event_id for no key update
          );

          if v_event.id is null then
            -- Inserted: the writer just passed the insert policy of this event, so it cannot be
            -- gone: refuse. Deleted: the event may be deleted by the same statement (a cascade),
            -- then there is nothing to guard. An event that exists but cannot be locked by the
            -- writer is refused, never skipped (M2).
            if tg_op = 'INSERT' or exists (
              select from public.collection_events e where e.id = v_event_id
            ) then
              raise exception 'the event of the scope is not visible'
                using errcode = '42501', constraint = 'collection_event_places_scope_hidden';
            end if;

            continue;
          end if;

          if tg_op = 'INSERT' then
            -- Frozen copy of MAX_EVENT_PLACES = MAX_PLACES_PER_COLLECTION (500).
            if (
              select count(*) from public.collection_event_places s where s.event_id = v_event_id
            ) > 500 then
              raise exception 'an event has at most 500 places in its scope'
                using errcode = '23514', constraint = 'collection_event_places_limit';
            end if;
          elsif v_event.status = 'announced' and v_event.scope = 'selected_places'
                and clock_timestamp() < v_event.starts_at
                -- Only rows of places that still are in the collection and are unmarked count:
                -- removing a detached, marked or deleted place checks nothing (D-E6-10 pkt 3b).
                and exists (
                  select
                    from deleted_rows d
                    join public.places p on p.id = d.place_id
                    join public.collection_places cp
                      on cp.collection_id = v_event.collection_id and cp.place_id = d.place_id
                   where d.event_id = v_event_id and p.event_exclusion = 'none'
                )
                and not exists (
                  select
                    from public.collection_event_places s
                    join public.places p on p.id = s.place_id
                    join public.collection_places cp
                      on cp.collection_id = v_event.collection_id and cp.place_id = s.place_id
                   where s.event_id = v_event_id and p.event_exclusion = 'none'
                ) then
            raise exception 'an announced event keeps at least one unmarked place'
              using errcode = '23514', constraint = 'collection_event_places_unmarked';
          end if;
        end loop;

        return null;
      end
      $$;
    `);
    this.addSql(`revoke all on function collection_event_places_scope_check() from public;`);
    this.addSql(`
      create trigger collection_event_places_scope_insert after insert on collection_event_places
        referencing new table as inserted_rows
        for each statement execute function collection_event_places_scope_check();
    `);
    this.addSql(`
      create trigger collection_event_places_scope_delete after delete on collection_event_places
        referencing old table as deleted_rows
        for each statement execute function collection_event_places_scope_check();
    `);
  }

  override async down(): Promise<void> {
    // Tables tied by policies and keys go in one statement, without CASCADE (the triggers go
    // with them); then the functions and the column.
    this.addSql(`drop table collection_event_places, collection_events;`);
    this.addSql(`drop function collection_event_places_scope_check();`);
    this.addSql(`drop function collection_event_places_guard();`);
    this.addSql(`drop function collection_events_guard_overlap();`);
    this.addSql(`drop function collection_events_guard_announce();`);
    this.addSql(`drop function collection_events_guard_state();`);
    this.addSql(`drop function collection_events_guard_time();`);
    this.addSql(`alter table places drop column event_exclusion;`);
  }
}
