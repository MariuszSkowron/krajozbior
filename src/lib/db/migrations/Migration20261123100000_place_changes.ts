import { Migration } from "@mikro-orm/migrations";

// E1-S10, phase S10-1 step 1: the history of changes of a place (class SYS,
// docs/data-isolation.md section 2; decision D-50).
//
// Every change of a tracked column of `places` leaves one row in `place_changes`,
// written by two row triggers on `places` that run as the owner of the tables
// (security definer, owner krajozbior_owner, the migration role): there is no
// path of writing a place that skips them, and no login role can add, change or
// remove a row. This is the second narrow exception to "the owner of the tables
// does not write the log" (the first: D-31 pt 3); no login role gets a privilege.
//
// - Author and time come from the database, not from the application: the
//   BEFORE INSERT guard overwrites `author_user_id` with app_current_user_id(),
//   `author_kind` ('user' with an actor in the transaction, else 'system'),
//   `changed_at` and `transaction_id`, and refuses (55000) a row that does not
//   come from a trigger (pg_trigger_depth() < 2).
// - Append-only with three exceptions, recognised without a switch: UPDATE only
//   as the `on delete set null` of a deleted account (nothing else changes);
//   DELETE as the cascade from `places` (trigger depth > 1) or of a row past the
//   retention period (place_changes_retention_cutoff(), the only place with the
//   period, 24 months). TRUNCATE is refused by a statement trigger.
// - Foreign-key actions run as the owner of the table and skip row security, so
//   the cascades need no policy; the owner has only the INSERT policy and the
//   DELETE policy of expired rows (FORCE ROW LEVEL SECURITY binds the owner).
// - `krajozbior_app`, `krajozbior_auth` and `krajozbior_ops` have no privilege
//   on the table. Reading goes through a function with a scope check (step 3).
//
// Tracked columns: name, description, address, access_info, latitude, longitude,
// visit_radius_m, access_restriction. A test compares the list with the columns
// of `places`, so a new column needs a decision.
//
// The source of a change is declared by the use case with the transaction
// settings `krajozbior.change_source` and `krajozbior.change_ref` (a label, not
// a guarantee): an unknown source becomes `editor`, `system` is allowed only
// without an actor, a reference of a wrong format becomes NULL.

const sources = `'editor', 'import', 'report', 'restore', 'system'`;
const kinds = `'create', 'update', 'delete'`;

const trackedColumns = [
  "name",
  "description",
  "address",
  "access_info",
  "latitude",
  "longitude",
  "visit_radius_m",
  "access_restriction",
] as const;

const allColumnsOfPlaceChange = [
  "id",
  "place_id",
  "deleted_place_id",
  "organization_id",
  "via_organization_id",
  "kind",
  "source",
  "source_ref",
  "author_kind",
  "changes",
  "changed_at",
  "transaction_id",
];

// The new fields of an INSERT: every tracked column as {before: null, after}.
const createdFields = trackedColumns
  .map((column) => `'${column}', jsonb_build_object('before', null, 'after', new.${column})`)
  .join(",\n            ");
// The changed fields of an UPDATE, one statement per column.
const changedFields = trackedColumns
  .map(
    (column) => `
        if new.${column} is distinct from old.${column} then
          v_changes := v_changes || jsonb_build_object('${column}',
            jsonb_build_object('before', old.${column}, 'after', new.${column}));
        end if;`,
  )
  .join("");

export class Migration20261123100000_place_changes extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create table place_changes (
        id bigint generated always as identity primary key,
        place_id uuid null references places (id) on delete cascade,
        deleted_place_id uuid null,
        organization_id uuid not null,
        via_organization_id uuid null,
        kind text not null check (kind in (${kinds})),
        source text not null check (source in (${sources})),
        source_ref text null check (char_length(source_ref) <= 64),
        author_user_id uuid null references auth.users (id) on delete set null,
        author_kind text not null check (author_kind in ('user', 'system')),
        changes jsonb not null check (jsonb_typeof(changes) = 'object'),
        changed_at timestamptz not null default now(),
        transaction_id bigint not null default txid_current(),
        check ((kind = 'delete') = (place_id is null)),
        check ((kind = 'delete') = (deleted_place_id is not null)),
        check (author_kind = 'user' or author_user_id is null)
      );
    `);
    this.addSql(`create index place_changes_place_id_idx on place_changes (place_id, id desc);`);
    this.addSql(`create index place_changes_changed_at_idx on place_changes (changed_at);`);
    this.addSql(`create index place_changes_author_user_id_idx on place_changes (author_user_id);`);

    this.addSql(`alter table place_changes enable row level security;`);
    this.addSql(`alter table place_changes force row level security;`);
    this.addSql(
      `revoke all on place_changes from public, krajozbior_app, krajozbior_auth, krajozbior_ops;`,
    );

    // The retention period: the only place that names it (Q5).
    this.addSql(`
      create function place_changes_retention_cutoff() returns timestamptz
      language sql stable
      set search_path = ''
      as $$ select pg_catalog.now() - interval '24 months' $$;
    `);
    this.addSql(`revoke all on function place_changes_retention_cutoff() from public;`);

    // Policies of the owner (the triggers run as the owner and FORCE binds it).
    this.addSql(`
      create policy place_changes_trigger_insert on place_changes
        for insert to krajozbior_owner
        with check (
          kind in (${kinds})
          and source in (${sources})
          and (source <> 'system' or author_kind = 'system')
          and author_user_id is not distinct from (select app_current_user_id())
        );
    `);
    this.addSql(`
      create policy place_changes_purge_delete on place_changes
        for delete to krajozbior_owner
        using (changed_at < place_changes_retention_cutoff());
    `);

    // Guard: only a trigger on places writes; the database sets author and time.
    this.addSql(`
      create function place_changes_insert_guard() returns trigger
      language plpgsql security definer
      set search_path = ''
      as $$
      begin
        if pg_catalog.pg_trigger_depth() < 2 then
          raise exception 'place_changes is written only by the triggers of places'
            using errcode = '55000';
        end if;

        new.author_user_id := public.app_current_user_id();
        new.author_kind := case when new.author_user_id is null then 'system' else 'user' end;
        new.changed_at := pg_catalog.now();
        new.transaction_id := pg_catalog.txid_current();

        return new;
      end
      $$;
    `);
    this.addSql(`revoke all on function place_changes_insert_guard() from public;`);
    this.addSql(`
      create trigger place_changes_insert_guard before insert on place_changes
        for each row execute function place_changes_insert_guard();
    `);

    // Append-only: only the removal of the author (deleted account), the
    // cascade from places and the removal past the retention period pass.
    this.addSql(`
      create function place_changes_append_only() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      begin
        if tg_op = 'UPDATE' then
          if old.author_user_id is not null and new.author_user_id is null
             and (${allColumnsOfPlaceChange.map((c) => `new.${c}`).join(", ")})
                 is not distinct from
                 (${allColumnsOfPlaceChange.map((c) => `old.${c}`).join(", ")}) then
            return new;
          end if;
        elsif tg_op = 'DELETE' then
          if pg_catalog.pg_trigger_depth() > 1
             or old.changed_at < public.place_changes_retention_cutoff() then
            return old;
          end if;
        end if;

        raise exception 'place_changes is append-only' using errcode = '55000';
      end
      $$;
    `);
    this.addSql(`revoke all on function place_changes_append_only() from public;`);
    this.addSql(`
      create trigger place_changes_append_only before update or delete on place_changes
        for each row execute function place_changes_append_only();
    `);
    this.addSql(`
      create function place_changes_no_truncate() returns trigger
      language plpgsql
      set search_path = ''
      as $$
      begin
        raise exception 'place_changes is append-only' using errcode = '55000';
      end
      $$;
    `);
    this.addSql(`revoke all on function place_changes_no_truncate() from public;`);
    this.addSql(`
      create trigger place_changes_no_truncate before truncate on place_changes
        for each statement execute function place_changes_no_truncate();
    `);

    // The writer for an INSERT or UPDATE of a place.
    this.addSql(`
      create function places_record_change() returns trigger
      language plpgsql security definer
      set search_path = ''
      as $$
      declare
        v_changes jsonb := '{}'::jsonb;
        v_source text := coalesce(nullif(pg_catalog.current_setting('krajozbior.change_source', true), ''), 'editor');
        v_ref text := nullif(pg_catalog.current_setting('krajozbior.change_ref', true), '');
      begin
        if tg_op = 'INSERT' then
          v_changes := jsonb_build_object(
            ${createdFields}
          );
        else${changedFields}
          if v_changes = '{}'::jsonb then
            return null;
          end if;
        end if;

        -- The source is a label from a closed list; 'system' only without an actor.
        if v_source not in (${sources})
           or (v_source = 'system' and public.app_current_user_id() is not null) then
          v_source := 'editor';
        end if;
        -- The reference has the format of its source or is dropped.
        if not (
          (v_source = 'import' and v_ref ~ '^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$')
          or (v_source = 'report' and v_ref ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
          or (v_source = 'restore' and v_ref ~ '^[0-9]{1,18}$')
        ) then
          v_ref := null;
        end if;

        insert into public.place_changes
          (place_id, organization_id, via_organization_id, kind, source, source_ref,
           author_kind, changes)
        values
          (new.id, new.organization_id, new.organization_id,
           case when tg_op = 'INSERT' then 'create' else 'update' end,
           v_source, v_ref, 'system', v_changes);

        return null;
      end
      $$;
    `);
    this.addSql(`revoke all on function places_record_change() from public;`);
    this.addSql(`
      create trigger places_record_change after insert or update on places
        for each row execute function places_record_change();
    `);

    // The entry "place removed" (Q6 C): written before the cascade, which
    // removes the other entries of the place and leaves this one.
    this.addSql(`
      create function places_record_deletion() returns trigger
      language plpgsql security definer
      set search_path = ''
      as $$
      begin
        insert into public.place_changes
          (place_id, deleted_place_id, organization_id, via_organization_id, kind, source,
           author_kind, changes)
        values
          (null, old.id, old.organization_id, old.organization_id, 'delete',
           case when public.app_current_user_id() is null
                     and pg_catalog.current_setting('krajozbior.change_source', true) = 'system'
                then 'system' else 'editor' end,
           'system', jsonb_build_object('name', jsonb_build_object('before', old.name)));

        return old;
      end
      $$;
    `);
    this.addSql(`revoke all on function places_record_deletion() from public;`);
    this.addSql(`
      create trigger places_record_deletion before delete on places
        for each row execute function places_record_deletion();
    `);
  }

  override async down(): Promise<void> {
    this.addSql(`drop trigger places_record_deletion on places;`);
    this.addSql(`drop trigger places_record_change on places;`);
    this.addSql(`drop function places_record_deletion();`);
    this.addSql(`drop function places_record_change();`);
    // The table goes with its triggers and policies; the functions of the
    // triggers go after it.
    this.addSql(`drop table place_changes;`);
    this.addSql(`drop function place_changes_no_truncate();`);
    this.addSql(`drop function place_changes_append_only();`);
    this.addSql(`drop function place_changes_insert_guard();`);
    this.addSql(`drop function place_changes_retention_cutoff();`);
  }
}
