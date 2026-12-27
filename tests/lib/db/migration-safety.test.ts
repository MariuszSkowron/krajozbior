import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { Migration } from "@mikro-orm/migrations";
import { describe, expect, it } from "vitest";

import { unsafeMigrationSteps } from "../../support/migration-safety";

const MIGRATIONS_DIR = join(process.cwd(), "src/lib/db/migrations");

// Migrations that may break the previous version of the application: the exact steps (copied from the
// message of this test) and the reason why they are safe anyway, for example: "krok 2: od wydania
// 1.6.0 nikt nie czyta tej kolumny". The way to go without an exception: docs/engineering.md,
// "Migracje w dwóch krokach".
const EXCEPTIONS: Readonly<Record<string, Readonly<{ steps: string[]; reason: string }>>> = {};

const HELP =
  "Ta migracja zepsułaby poprzednią wersję aplikacji, do której serwer wraca po nieudanym wdrożeniu. " +
  "Zobacz docs/engineering.md, „Migracje w dwóch krokach”. Świadomy wyjątek wpisz do EXCEPTIONS w tym pliku.";

type MigrationClass = new (driver: unknown, config: unknown) => Migration;

// The migrator reads `.ts` and `.js` (src/lib/db/config.ts); runs of migrations also leave
// `.snapshot-*.json` here, which git ignores.
const files = readdirSync(MIGRATIONS_DIR).filter((file) => /\.[jt]s$/.test(file));
const names = files.map((file) => file.replace(/\.ts$/, ""));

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
  // The migrator runs every file of the folder, so a file with another name must not slip by.
  it("every file of the folder is a migration this test reads", () => {
    expect(files.filter((file) => !/^Migration\d{14}_\w+\.ts$/.test(file))).toEqual([]);
    expect(names.length).toBeGreaterThan(40);
  });

  it.each(names)("%s", async (name) => {
    const queries = await queriesOf(name);

    expect(queries.length).toBeGreaterThan(0);
    expect(unsafeMigrationSteps(queries), HELP).toEqual(EXCEPTIONS[name]?.steps ?? []);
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

  it("every exception names an existing migration, its steps and a reason", () => {
    for (const [name, { steps, reason }] of Object.entries(EXCEPTIONS)) {
      expect(names).toContain(name);
      expect(steps.length).toBeGreaterThan(0);
      expect(reason.trim().length).toBeGreaterThan(20);
    }
  });
});

describe("unsafeMigrationSteps", () => {
  const body = "language sql as $$ select 1 $$;";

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
    ["alter table places set schema archive;", "przenosi tabelę"],
    ["alter table places alter column kind type integer using kind::integer;", "zmienia typ"],
    ["alter table places alter kind set data type integer;", "zmienia typ"],
    ["alter table places alter column kind set not null;", "poprzednia wersja nie poda"],
    ["alter table places alter column kind drop default;", "zabiera wartość domyślną"],
    ["alter table places add column kind text not null check (kind in ('a', 'b'));", "wymaganą"],
    ["alter table places add column kind text not null default null;", "wymaganą"],
    // The usual three steps: the previous version still inserts a place without `kind`.
    [
      "alter table places add column kind text; update places set kind = 'a'; alter table places alter column kind set not null;",
      "poprzednia wersja nie poda",
    ],
    // A default value of another table does not help.
    [
      "alter table visits add column kind text default 'a'; alter table places alter column kind set not null;",
      "poprzednia wersja nie poda",
    ],
    ["drop function visit_place(uuid);", "usuwa funkcję"],
    ["drop procedure tidy_up();", "usuwa funkcję"],
    [
      `drop function visit_place(uuid); create function visit_place(p uuid, q text) returns int ${body}`,
      "zmienia jej argumenty",
    ],
    [
      `drop function a(uuid), b(uuid); create function a(p uuid) returns int ${body}`,
      "zmienia jej argumenty: b(uuid)",
    ],
    ["-- a note\nalter table places\n  drop column kind;", "usuwa kolumnę"],
    ["comment on table places is 'a -- b /* c'; alter table places drop column kind;", "usuwa"],
    ["do $$ begin alter table places drop column kind; end $$;", "bloku DO"],
    ["do $$ declare n int; begin n := 1; drop table places; end $$;", "bloku DO"],
  ])("refuses: %s", (sql, message) => {
    const steps = unsafeMigrationSteps([sql]);

    expect(steps).toHaveLength(1);
    expect(steps[0]).toContain(message);
  });

  it.each([
    "create table spots (id uuid primary key, kind text not null);",
    "create table spots (id uuid primary key); alter table public.spots add column kind text not null;",
    "alter table places add column kind text;",
    "alter table places add column kind text not null default 'other';",
    "alter table places add constraint kind_check check (kind is not null);",
    "alter table places drop constraint kind_check;",
    "alter table places alter column kind drop not null;",
    "alter table places add column kind text default 'a'; update places set kind = 'b'; alter table places alter column kind set not null;",
    `drop function visit_place(uuid); create function public.visit_place(p uuid) returns table (a int) ${body}`,
    // The previous version calls it with one argument, which still works.
    `drop function visit_place(uuid); create function visit_place(p uuid, q text default 'a') returns int ${body}`,
    "create or replace function f() returns void language plpgsql as $$ begin drop table x; end $$;",
    "comment on table places is 'drop table places; rename to x';",
    "drop policy a on places; drop trigger b on places; drop index c;",
    "do $$ begin perform 1; end $$;",
  ])("lets through: %s", (sql) => {
    expect(unsafeMigrationSteps([sql])).toEqual([]);
  });
});
