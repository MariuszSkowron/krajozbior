import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createOrmConfig } from "@/lib/db/config";
import { albumFixtures, newUser } from "../support/album-fixtures";
import { createScratchDatabase, type ScratchDatabase } from "../support/database-harness";

// E6-3a, step 0 (characterisation before the migration of record_on_site_visit(), D-E6-2, audit K2):
// the contract of the visit function that the rewrite must keep.
//  1. the shape of the result: `result` and `distance_m` stay the first two columns, the new
//     columns come after them (the application selects columns by name);
//  2. the accuracy threshold of D-64 point 8: the reading is good enough when the accuracy is at
//     most the larger of 150 m and the radius of the place. A rewrite from the album migration
//     (a fixed 150 m) would break (2); it must hold after the migration and after revert + apply.
const FUNCTION =
  "public.record_on_site_visit(uuid, double precision, double precision, double precision, uuid)";

// The name of the migration right before the cards migration, from the migrations folder.
function migrationBeforeCards(): string {
  const names = readdirSync("src/lib/db/migrations")
    .filter((file) => /^Migration\d+_.+\.ts$/.test(file))
    .map((file) => file.replace(/\.ts$/, ""))
    .sort();
  const index = names.findIndex((name) => name.endsWith("_legendary_cards"));

  if (index < 1) {
    throw new Error("the cards migration or the one before it was not found");
  }

  return names[index - 1]!;
}

let db: ScratchDatabase;
let app: MikroORM;

const explorer = newUser("explorer-contract");
const curator = newUser("curator-contract");

const f = albumFixtures({ db: () => db, app: () => app });
const { admin$, as } = f;

const LAT = 54.0;
const LON = 18.0;

type Row = { result: string; distance_m: number | null };

const record = (placeId: string, accuracy: number) =>
  as(
    explorer,
    `select * from public.record_on_site_visit(?::uuid, ?::float8, ?::float8, ?::float8, ?::uuid)`,
    [placeId, LAT, LON, accuracy, randomUUID()],
  ) as Promise<Row[]>;

const resultColumns = () =>
  admin$<{ name: string; type: string }>(
    `select a.name, format_type(a.type, null) as type
       from pg_proc p,
            unnest(p.proargnames, p.proargmodes, p.proallargtypes) with ordinality as a(name, mode, type, position)
      where p.oid = '${FUNCTION}'::regprocedure and a.mode = 't'
      order by a.position`,
  );

let radius300 = "";
let radius200 = "";

describe("the contract of record_on_site_visit()", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_visit_contract");
    await db.migrate();
    await f.insertUsers([explorer, curator]);

    const org = await f.newOrganization("Gmina Kontrakt", "gmina-kontrakt", [curator]);
    const collection = await f.newCollection(curator, org);

    radius300 = await f.newPlace(curator, org, 300);
    radius200 = await f.newPlace(curator, org, 200);
    await f.link(curator, collection, radius300, org, 1);
    await f.link(curator, collection, radius200, org, 2);
    await f.setStatus(curator, collection, "published");

    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("returns `result` and `distance_m` as the first two columns, in this order and with these types", async () => {
    const columns = await resultColumns();

    expect(columns.slice(0, 2)).toEqual([
      { name: "result", type: "text" },
      { name: "distance_m", type: "integer" },
    ]);
    // E6-3a adds `cards` (jsonb) and `cards_withheld` (text) after them, and nothing else (D-E6-2).
    expect(columns.slice(2)).toEqual([
      { name: "cards", type: "jsonb" },
      { name: "cards_withheld", type: "text" },
    ]);
  });

  it("accepts an accuracy of 200 m at a radius of 300 m (D-64) and refuses 301 m", async () => {
    expect((await record(radius300, 200))[0]).toMatchObject({ result: "recorded" });
    expect((await record(radius300, 301))[0]).toMatchObject({
      result: "inaccurate",
      distance_m: null,
    });
  });

  it("keeps the floor of 150 m for a small radius and the larger value for a larger one", async () => {
    // radius 200 m: 200 m passes, 201 m does not (the radius is larger than 150 m);
    expect((await record(radius200, 200))[0]).toMatchObject({ result: "recorded" });
    expect((await record(radius200, 201))[0]).toMatchObject({ result: "inaccurate" });
  });

  // The last test: it takes the cards away and brings them back.
  it("keeps the same contract after a revert and an apply: the D-64 version comes back, not the one of the album (audit K2)", async () => {
    const owner = await MikroORM.init(createOrmConfig(db.urls.krajozbior_owner));
    const holdsContract = async () => {
      expect((await record(radius300, 200))[0]).toMatchObject({ result: "recorded" });
      expect((await record(radius300, 301))[0]).toMatchObject({ result: "inaccurate" });
      expect((await record(radius200, 200))[0]).toMatchObject({ result: "recorded" });
    };

    try {
      await owner.migrator.down({ to: migrationBeforeCards() });
      expect((await resultColumns()).map((column) => column.name)).toEqual([
        "result",
        "distance_m",
      ]);
      await holdsContract();

      await owner.migrator.up();
      expect((await resultColumns()).map((column) => column.name)).toEqual([
        "result",
        "distance_m",
        "cards",
        "cards_withheld",
      ]);
      await holdsContract();

      // The function still carries the grants of D-E6-2: `execute` for krajozbior_app only.
      const executors = await admin$<{ grantee: string }>(
        `select a.grantee::regrole::text as grantee
           from pg_proc p, aclexplode(p.proacl) a
          where p.oid = '${FUNCTION}'::regprocedure and a.privilege_type = 'EXECUTE'
          order by 1`,
      );

      expect(executors).toEqual([{ grantee: "krajozbior_app" }, { grantee: "krajozbior_owner" }]);
    } finally {
      await owner.close(true);
    }
  });
});
