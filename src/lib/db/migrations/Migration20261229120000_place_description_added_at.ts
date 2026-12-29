import { Migration } from "@mikro-orm/migrations";

// The moment a place got its first description with sources, for "Nowe opisy" on the start
// page. `updated_at` changes with every correction, so it cannot say what is new. Data class
// as the place; after the migration the policies of `places` are the same as before it, and row
// security stays enabled and forced all the time.
//
// The trigger is the only writer: it dates a place when its `description_references` stops being
// empty (or a new place has some at once) and keeps that date for good, also when the sources are
// removed and come back. `krajozbior_app` gets no INSERT or UPDATE grant on the column (a plain
// assignment to NEW needs no column privilege). The trigger is not SECURITY DEFINER.
//
// The places described before get the time of their last change, once. Row security binds the
// owner of the tables too, and the owner has no UPDATE policy on `places`, so a plain update would
// change 0 rows without an error. The owner of the product agreed to a policy for this one update,
// dropped right after it (docs#129). It is FOR UPDATE only. The owner's SELECT policy shows just
// public places, and PostgreSQL applies it to an update that reads a column, so drafts would be
// left out: the update therefore reads none, and a trigger as short-lived as the policy copies
// `updated_at` within the row. The lasting trigger comes last; it would put the empty date back.
// The migrator runs all of it in one transaction, so nobody else ever sees the policy.
export class Migration20261229120000_place_description_added_at extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table places add column description_added_at timestamptz;`);

    this.addSql(`
      create function places_description_added_at_backfill() returns trigger
      language plpgsql
      set search_path = pg_catalog, public, pg_temp
      as $$
      begin
        new.description_added_at := new.updated_at;

        return new;
      end
      $$;
    `);
    this.addSql(`revoke all on function places_description_added_at_backfill() from public;`);
    this.addSql(`
      create trigger places_description_added_at_backfill before update on places
        for each row execute function places_description_added_at_backfill();
    `);
    this.addSql(`
      create policy places_description_added_at_backfill on places
        for update to krajozbior_owner
        using (description_references <> '[]'::jsonb);
    `);
    // No WHERE and no column on the right side: the policy above picks the rows.
    this.addSql(`update places set description_added_at = now();`);
    this.addSql(`drop policy places_description_added_at_backfill on places;`);
    this.addSql(`drop trigger places_description_added_at_backfill on places;`);
    this.addSql(`drop function places_description_added_at_backfill();`);

    this.addSql(`
      create function places_description_added_at() returns trigger
      language plpgsql
      set search_path = pg_catalog, public, pg_temp
      as $$
      declare
        v_had_sources boolean := false;
      begin
        if tg_op = 'UPDATE' then
          if old.description_added_at is not null then
            new.description_added_at := old.description_added_at;

            return new;
          end if;

          v_had_sources := old.description_references <> '[]'::jsonb;
        end if;

        if not v_had_sources and new.description_references <> '[]'::jsonb then
          new.description_added_at := now();
        else
          new.description_added_at := null;
        end if;

        return new;
      end
      $$;
    `);
    this.addSql(`revoke all on function places_description_added_at() from public;`);
    this.addSql(`
      create trigger places_description_added_at before insert or update on places
        for each row execute function places_description_added_at();
    `);
  }

  // The policy, the trigger and the function of the backfill are already gone. The dates go with
  // the column; applying the migration again fills them from `updated_at`.
  override async down(): Promise<void> {
    this.addSql(`drop trigger places_description_added_at on places;`);
    this.addSql(`drop function places_description_added_at();`);
    this.addSql(`alter table places drop column description_added_at;`);
  }
}
