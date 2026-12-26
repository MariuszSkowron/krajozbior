import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { Migration } from "@mikro-orm/migrations";
import { describe, expect, it } from "vitest";

import { unsafeMigrationSteps } from "../../support/migration-safety";

const MIGRATIONS_DIR = join(process.cwd(), "src/lib/db/migrations");

// Migrations that may break the previous version of the application, each with the reason why it is
// safe anyway (for example: "krok 2: od wydania 1.6.0 nikt nie czyta tej kolumny"). The way to go
// without an exception: docs/engineering.md, "Migracje w dwóch krokach".
const EXCEPTIONS: Readonly<Record<string, string>> = {};

type MigrationClass = new (driver: unknown, config: unknown) => Migration;

const names = readdirSync(MIGRATIONS_DIR)
  .filter((file) => /^Migration\d+.*\.ts$/.test(file))
  .map((file) => file.replace(/\.ts$/, ""));

// The SQL of a migration as the migrator would get it, without a database.
async function queriesOf(name: string, direction: "up" | "down" = "up"): Promise<string[]> {
  const loaded = (await import(pathToFileURL(join(MIGRATIONS_DIR, `${name}.ts`)).href)) as Record<
    string,
    MigrationClass
  >;
  const direct: string[] = [];
  const driver = {
    execute: async (sql: string) => {
      direct.push(sql);

      return [];
    },
  };
  const migration = new loaded[name]!(driver, undefined);

  await migration[direction]();

  return [...migration.getQueries().map(String), ...direct];
}

describe("migrations keep the previous version of the application working", () => {
  it.each(names)("%s", async (name) => {
    const queries = await queriesOf(name);

    expect(queries.length).toBeGreaterThan(0);
    if (name in EXCEPTIONS) {
      // An exception without a real problem would hide the next one.
      expect(unsafeMigrationSteps(queries)).not.toEqual([]);
    } else {
      expect(unsafeMigrationSteps(queries)).toEqual([]);
    }
  });

  // The way back of a real migration removes what it added, so it shows that the check sees the SQL
  // of our files, not only the short examples below.
  it("notices removals written the way our migrations write them", async () => {
    expect(
      unsafeMigrationSteps(
        await queriesOf("Migration20261223120000_place_description_references", "down"),
      ),
    ).toEqual(["usuwa kolumnę: drop column description_references"]);

    const steps = unsafeMigrationSteps(
      await queriesOf("Migration20261129210000_place_unavailability", "down"),
    );

    expect(steps.filter((step) => step.startsWith("usuwa kolumnę"))).toHaveLength(4);
  });

  it("every exception names an existing migration and gives a reason", () => {
    for (const [name, reason] of Object.entries(EXCEPTIONS)) {
      expect(names).toContain(name);
      expect(reason.trim().length).toBeGreaterThan(20);
    }
  });
});

describe("unsafeMigrationSteps", () => {
  it.each([
    ["drop table visits;", "usuwa"],
    ["DROP TABLE IF EXISTS visits CASCADE", "usuwa"],
    ["drop view place_cards;", "usuwa"],
    ["truncate visits;", "usuwa"],
    ["alter table places drop column kind;", "usuwa kolumnę"],
    ["alter table places drop kind;", "usuwa kolumnę"],
    ["alter table places add column a text, drop column if exists kind;", "usuwa kolumnę"],
    ["alter table places rename column kind to type;", "zmienia nazwę"],
    ["alter table places rename kind to type;", "zmienia nazwę"],
    ["alter table public.places rename to spots;", "zmienia nazwę"],
    ["alter view place_cards rename to cards;", "zmienia nazwę"],
    ["alter table places alter column kind type integer using kind::integer;", "zmienia typ"],
    ["alter table places alter kind set data type integer;", "zmienia typ"],
    ["alter table places alter column kind set not null;", "wymaga wartości"],
    ["alter table places alter column kind drop default;", "zabiera wartość domyślną"],
    ["alter table places add column kind text not null check (kind in ('a', 'b'));", "wymaganą"],
    ["drop function visit_place(uuid);", "usuwa funkcję"],
    ["-- a note\nalter table places\n  drop column kind;", "usuwa kolumnę"],
    ["do $$ begin alter table places drop column kind; end $$;", "bloku DO"],
  ])("refuses: %s", (sql, message) => {
    const steps = unsafeMigrationSteps([sql]);

    expect(steps).toHaveLength(1);
    expect(steps[0]).toContain(message);
  });

  it.each([
    "create table spots (id uuid primary key, kind text not null);",
    "alter table places add column kind text;",
    "alter table places add column kind text not null default 'other';",
    "alter table places add constraint kind_check check (kind is not null);",
    "alter table places drop constraint kind_check;",
    "alter table places alter column kind drop not null;",
    "alter table places add column kind text; update places set kind = 'a'; alter table places alter column kind set not null;",
    "drop function visit_place(uuid); create function public.visit_place(uuid) returns table (a int) language sql as $$ select 1 $$;",
    "create or replace function f() returns void language plpgsql as $$ begin drop table x; end $$;",
    "comment on table places is 'drop table places; rename to x';",
    "drop policy a on places; drop trigger b on places; drop index c;",
  ])("lets through: %s", (sql) => {
    expect(unsafeMigrationSteps([sql])).toEqual([]);
  });
});
