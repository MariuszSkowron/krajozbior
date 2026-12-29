import { Migration } from "@mikro-orm/migrations";

// The moment a place got its first description with sources (docs#129), for "Nowe opisy" on the
// start page. `updated_at` changes with every correction, so it cannot say what is new. Data class
// as the place; row security and the policies of `places` stay as they are.
//
// The trigger is the only writer: it dates a place when its `description_references` stops being
// empty (or a new place has some at once) and keeps that date for good, also when the sources are
// removed and come back. `krajozbior_app` gets no INSERT or UPDATE grant on the column (a plain
// assignment to NEW needs no column privilege). The trigger is not SECURITY DEFINER.
//
// NOT COMPLETE, DO NOT MERGE: the step that dates the places described before this migration is
// still missing (the owner's decision is needed). It belongs between the new column and the
// trigger. tests/integration/place-description-added-at.test.ts fails until it is there.
export class Migration20261229120000_place_description_added_at extends Migration {
  override async up(): Promise<void> {
    this.addSql(`alter table places add column description_added_at timestamptz;`);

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

  override async down(): Promise<void> {
    this.addSql(`drop trigger places_description_added_at on places;`);
    this.addSql(`drop function places_description_added_at();`);
    this.addSql(`alter table places drop column description_added_at;`);
  }
}
