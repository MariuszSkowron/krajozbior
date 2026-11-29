import { Migration } from "@mikro-orm/migrations";

// A place can be marked as temporarily closed: a last day (inclusive), a reason from a short list
// and a message for explorers. Four public columns of `places`, like the rest of the place.
//
// Row security and the policies of `places` stay as they are: the three columns a curator writes
// join the column grants of INSERT and UPDATE of `krajozbior_app`, so they are written under the
// same policy (`full_edit` of the organization) as the name or the coordinates. A guest, an
// explorer and a member of another organization write nothing. `unavailable_set_at` has no grant:
// only the trigger below sets it (a plain assignment to NEW needs no column privilege).
//
// The state is not switched off by a job: the place counts as closed while its last day is not
// before today in Poland, and the readers compare the dates. `app_warsaw_date(at)` is the one SQL
// definition of "the day in Poland" and takes the moment as a parameter, so tests can ask it about
// any instant.
//
// The trigger is not SECURITY DEFINER. It checks the last day (today up to twelve calendar months
// ahead; 29 February maps to 28 February) only when the date changes, so editing the description
// of a place whose state has expired still works. `unavailable_set_at` takes the moment of a
// new non-empty date (set, extended, shortened, set again) and becomes empty with the date; a
// change of the message or the reason alone, or a write that does not touch the state, keeps it.

const COLUMNS = ["unavailable_until", "unavailable_reason", "unavailable_message"] as const;

export class Migration20261129210000_place_unavailability extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      create function app_warsaw_date(p_at timestamptz) returns date
      language sql immutable
      as $$ select (p_at at time zone 'Europe/Warsaw')::date $$;
    `);
    this.addSql(`revoke all on function app_warsaw_date(timestamptz) from public;`);
    this.addSql(
      `grant execute on function app_warsaw_date(timestamptz) to krajozbior_app, krajozbior_ops;`,
    );

    this.addSql(`
      alter table places
        add column unavailable_until date,
        add column unavailable_reason text,
        add column unavailable_message text,
        add column unavailable_set_at timestamptz,
        add constraint places_unavailability_complete check (
          (unavailable_until is null and unavailable_reason is null and unavailable_message is null)
          or (unavailable_until is not null and unavailable_reason is not null
              and unavailable_message is not null)
        ),
        add constraint places_unavailable_reason_known
          check (unavailable_reason in ('works', 'seasonal', 'hazard', 'other')),
        add constraint places_unavailable_message_length
          check (char_length(unavailable_message) between 10 and 280);
    `);

    this.addSql(`
      create function places_unavailability() returns trigger
      language plpgsql
      set search_path = pg_catalog, public, pg_temp
      as $$
      declare
        v_today date := public.app_warsaw_date(now());
        v_old_until date;
        v_old_set_at timestamptz;
      begin
        if tg_op = 'UPDATE' then
          v_old_until := old.unavailable_until;
          v_old_set_at := old.unavailable_set_at;
        end if;

        if new.unavailable_until is not distinct from v_old_until then
          new.unavailable_set_at := v_old_set_at;
        elsif new.unavailable_until is null then
          new.unavailable_set_at := null;
        else
          if new.unavailable_until < v_today
             or new.unavailable_until > (v_today + interval '12 months')::date then
            raise exception 'unavailable_until is out of range' using errcode = '23514';
          end if;

          new.unavailable_set_at := now();
        end if;

        return new;
      end
      $$;
    `);
    this.addSql(`revoke all on function places_unavailability() from public;`);
    this.addSql(`
      create trigger places_unavailability before insert or update on places
        for each row execute function places_unavailability();
    `);

    this.addSql(`grant insert (${COLUMNS.join(", ")}) on places to krajozbior_app;`);
    this.addSql(`grant update (${COLUMNS.join(", ")}) on places to krajozbior_app;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop trigger places_unavailability on places;`);
    this.addSql(`drop function places_unavailability();`);
    // The constraints that name these columns go with them.
    this.addSql(`
      alter table places
        drop column unavailable_until,
        drop column unavailable_reason,
        drop column unavailable_message,
        drop column unavailable_set_at;
    `);
    this.addSql(`drop function app_warsaw_date(timestamptz);`);
  }
}
