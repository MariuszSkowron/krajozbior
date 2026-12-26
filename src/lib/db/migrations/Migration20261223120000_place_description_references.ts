import { Migration } from "@mikro-orm/migrations";

// D-79: the sources of the description of a place. A column of `places` (not a table), so it uses
// the grants, the policies, the version number and the protection of manual edits that the place
// already has. Data class as the place: public in a published collection, otherwise CUR
// (docs/data-isolation.md). Row security and the policies of `places` stay as they are.
//
// The database is a second wall for the addresses: an entry with an address that does not start
// with "https://" cannot be stored even when the application errs. A `CHECK` allows no subquery,
// so the entries are counted with `jsonb_path_query_array` and searched with `jsonb_path_exists`;
// the length of the array is read only behind `case` (it fails for a value that is not an array).
export class Migration20261223120000_place_description_references extends Migration {
  override async up(): Promise<void> {
    this.addSql(`
      alter table places
        add column description_references jsonb not null default '[]'::jsonb
          constraint places_description_references_check check (
            case
              when jsonb_typeof(description_references) = 'array' then
                jsonb_array_length(description_references) <= 10
                and jsonb_array_length(jsonb_path_query_array(
                  description_references,
                  'strict $[*] ? (@.type() == "object" && @.text.type() == "string")'
                )) = jsonb_array_length(description_references)
                and not jsonb_path_exists(
                  description_references,
                  '$[*] ? (exists (@.url) && !(@.url.type() == "string" && @.url starts with "https://"))'
                )
              else false
            end
          );
    `);
    this.addSql(`grant insert (description_references) on places to krajozbior_app;`);
    this.addSql(`grant update (description_references) on places to krajozbior_app;`);
  }

  override async down(): Promise<void> {
    this.addSql(`alter table places drop column description_references;`);
  }
}
