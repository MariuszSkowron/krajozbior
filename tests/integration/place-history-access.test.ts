import { randomInt, randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { getPlaceHistory } from "@/features/catalog/application/place-history";
import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import { purgePlaceHistory } from "@/features/catalog/infrastructure/postgres-place-history-purge";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E1-S10, phase S10-1 (decision D-50): the history of changes of a place
// (`place_changes`, class SYS). Every claim about access goes through a real
// LOGIN connection of the role; the superuser prepares data and reads the
// catalog. Step 1 covers the writing side: the triggers, the guard, the
// append-only rules and the grants. The reading function has its own tests
// further down (step 3).
const denied = { code: "42501" };
const refusedByTrigger = { code: "55000" };

let db: ScratchDatabase;

type Role = "krajozbior_app" | "krajozbior_auth" | "krajozbior_ops" | "krajozbior_owner";
type Entry = {
  id: string;
  place_id: string | null;
  deleted_place_id: string | null;
  organization_id: string;
  kind: string;
  source: string;
  source_ref: string | null;
  author_user_id: string | null;
  author_kind: string;
  changes: Record<string, { before: unknown; after?: unknown }>;
  changed_at: Date;
};

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);
const as$ = (role: Role, sql: string, params: unknown[] = []) =>
  withClient(db.urls[role], (client) => client.query(sql, params));

// krajozbior_app inside one transaction with the actor set the way the
// application does it (src/lib/db/user-context.ts).
async function asApp<T>(
  actorId: string | null,
  work: (client: Client) => Promise<T>,
  settings: Record<string, string> = {},
): Promise<T> {
  return withClient(db.urls.krajozbior_app, async (client) => {
    await client.query("begin");
    try {
      if (actorId !== null) {
        await client.query(`select set_config('app.user_id', $1, true)`, [actorId]);
      }
      for (const [name, value] of Object.entries(settings)) {
        await client.query(`select set_config($1, $2, true)`, [name, value]);
      }
      const result = await work(client);

      await client.query("commit");

      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
  });
}

const entries = (placeId: string) =>
  admin$<Entry>(`select * from public.place_changes where place_id = $1 order by id`, [placeId]);

const newUser = async (name: string) => {
  const id = randomUUID();

  await admin$(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
    id,
    name,
    `${name}-${id}@example.com`,
  ]);

  return id;
};
const newOrganization = async (slug: string, members: string[]) => {
  const [{ id }] = await admin$<{ id: string }>(
    `insert into public.organizations (name, slug, kind) values ($1, $1, 'municipality') returning id`,
    [slug],
  );

  for (const member of members) {
    await admin$(
      `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
      [id, member],
    );
  }

  return id;
};
// A place created by the curator, as the application does it.
const newPlace = (actor: string, organizationId: string, settings: Record<string, string> = {}) =>
  asApp(
    actor,
    async (client) =>
      (
        await client.query(
          `insert into public.places (organization_id, name, description, address, latitude, longitude)
           values ($1, 'Stary młyn', 'Opis', 'Ul. Młyńska 1', 54.1, 18.7) returning id`,
          [organizationId],
        )
      ).rows[0].id as string,
    settings,
  );

let curA = "";
let curA2 = "";
let curB = "";
let explorer = "";
let orgA = "";
let orgB = "";

describe("place history: the writing side", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_place_history");
    await db.migrate();
    curA = await newUser("cur-a");
    curA2 = await newUser("cur-a2");
    curB = await newUser("cur-b");
    explorer = await newUser("explorer");
    orgA = await newOrganization("gmina-a", [curA, curA2]);
    orgB = await newOrganization("gmina-b", [curB]);
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it("records the creation of a place with every tracked field as {before: null, after}", async () => {
    const placeId = await newPlace(curA, orgA);
    const [entry, ...rest] = await entries(placeId);

    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      kind: "create",
      source: "editor",
      source_ref: null,
      author_user_id: curA,
      author_kind: "user",
      organization_id: orgA,
    });
    expect(Object.keys(entry!.changes).sort()).toEqual(
      [
        "access_info",
        "access_restriction",
        "address",
        "description",
        "latitude",
        "longitude",
        "name",
        "visit_radius_m",
      ].sort(),
    );
    expect(entry!.changes.name).toEqual({ before: null, after: "Stary młyn" });
    expect(Math.abs(entry!.changed_at.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("records one entry with the two changed fields only, authored by the actor of the transaction", async () => {
    const placeId = await newPlace(curA, orgA);

    await asApp(curA2, (client) =>
      client.query(
        `update public.places set description = 'Nowy opis', address = 'Ul. Nowa 2',
                version = version + 1, updated_at = now() where id = $1`,
        [placeId],
      ),
    );
    const [, update, ...rest] = await entries(placeId);

    expect(rest).toEqual([]);
    expect(update).toMatchObject({ kind: "update", author_user_id: curA2, author_kind: "user" });
    expect(update!.changes).toEqual({
      description: { before: "Opis", after: "Nowy opis" },
      address: { before: "Ul. Młyńska 1", after: "Ul. Nowa 2" },
    });
  });

  it("writes no entry when no tracked field changes (version and time alone)", async () => {
    const placeId = await newPlace(curA, orgA);

    await asApp(curA, (client) =>
      client.query(
        `update public.places set name = name, version = version + 1, updated_at = now() where id = $1`,
        [placeId],
      ),
    );

    expect(await entries(placeId)).toHaveLength(1);
  });

  it("writes a change without an actor as author_kind 'system' with no author", async () => {
    const placeId = await newPlace(curA, orgA);

    await admin$(`update public.places set name = 'Zmiana operatora' where id = $1`, [placeId]);
    const last = (await entries(placeId)).at(-1)!;

    expect(last).toMatchObject({ kind: "update", author_user_id: null, author_kind: "system" });
  });

  it("takes the source and its reference from the transaction, and drops what does not fit", async () => {
    const placeId = await newPlace(curA, orgA);
    const change = async (settings: Record<string, string>) => {
      await asApp(
        curA,
        (client) =>
          client.query(`update public.places set name = $2 where id = $1`, [
            placeId,
            randomUUID().slice(0, 12),
          ]),
        settings,
      );

      return (await entries(placeId)).at(-1)!;
    };
    const reportId = randomUUID();

    expect(
      await change({
        "krajozbior.change_source": "import",
        "krajozbior.change_ref": "batch-2026.1",
      }),
    ).toMatchObject({ source: "import", source_ref: "batch-2026.1" });
    expect(
      await change({
        "krajozbior.change_source": "import",
        "krajozbior.change_ref": "zły odnośnik!",
      }),
    ).toMatchObject({ source: "import", source_ref: null });
    expect(
      await change({ "krajozbior.change_source": "report", "krajozbior.change_ref": reportId }),
    ).toMatchObject({ source: "report", source_ref: reportId });
    expect(
      await change({ "krajozbior.change_source": "report", "krajozbior.change_ref": "nie-uuid" }),
    ).toMatchObject({ source: "report", source_ref: null });
    expect(
      await change({ "krajozbior.change_source": "restore", "krajozbior.change_ref": "42" }),
    ).toMatchObject({ source: "restore", source_ref: "42" });
    expect(
      await change({ "krajozbior.change_source": "restore", "krajozbior.change_ref": "abc" }),
    ).toMatchObject({ source: "restore", source_ref: null });
    // Unknown source and 'system' with an actor both become 'editor', without a reference.
    expect(
      await change({ "krajozbior.change_source": "hack", "krajozbior.change_ref": "42" }),
    ).toMatchObject({ source: "editor", source_ref: null });
    expect(
      await change({ "krajozbior.change_source": "system", "krajozbior.change_ref": "42" }),
    ).toMatchObject({ source: "editor", source_ref: null });
    expect(await change({})).toMatchObject({ source: "editor", source_ref: null });
  });

  it("leaves one 'delete' entry (name, author, organization) and removes the other 120 entries of the place", async () => {
    const placeId = await newPlace(curA, orgA);

    // The guard refuses entries that do not come from a trigger, so the history
    // is built the legitimate way: 119 real changes in one transaction.
    await asApp(curA, async (client) => {
      for (let i = 0; i < 119; i += 1) {
        await client.query(`update public.places set name = $2 where id = $1`, [
          placeId,
          `Nazwa ${i}`,
        ]);
      }
    });
    expect(await entries(placeId)).toHaveLength(120);

    await asApp(curA, (client) =>
      client.query(`delete from public.places where id = $1`, [placeId]),
    );

    expect(await entries(placeId)).toEqual([]);
    const left = await admin$<Entry>(
      `select * from public.place_changes where deleted_place_id = $1`,
      [placeId],
    );

    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({
      kind: "delete",
      place_id: null,
      organization_id: orgA,
      author_user_id: curA,
      author_kind: "user",
      changes: { name: { before: "Nazwa 118" } },
    });
  }, 60_000);

  it("writes the 'delete' entry of a cascade without an actor with the source 'system'", async () => {
    const placeId = await newPlace(curA, orgA);

    await admin$(`delete from public.places where id = $1`, [placeId]);
    const [left] = await admin$<Entry>(
      `select * from public.place_changes where deleted_place_id = $1`,
      [placeId],
    );

    expect(left).toMatchObject({ kind: "delete", author_user_id: null, source: "system" });
  });

  it("sets the author to null when the account is deleted, and the entry stays 'user'", async () => {
    const leaver = await newUser("leaver");
    const org = await newOrganization(`gmina-${randomUUID().slice(0, 8)}`, [leaver, curA]);
    const placeId = await newPlace(leaver, org);

    await admin$(`delete from auth.users where id = $1`, [leaver]);
    const [entry] = await entries(placeId);

    expect(entry).toMatchObject({ author_user_id: null, author_kind: "user" });
  });

  it("keeps the list of tracked columns in step with the columns of places", async () => {
    const columns = await admin$<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'places' order by ordinal_position`,
    );
    // Columns that are deliberately not tracked (technical or the key).
    const excluded = ["id", "organization_id", "version", "created_at", "updated_at"];
    const tracked = columns.map((c) => c.column_name).filter((c) => !excluded.includes(c));
    const [{ def }] = await admin$<{ def: string }>(
      `select pg_get_functiondef('public.places_record_change()'::regprocedure) as def`,
    );

    // A new column of places without a decision (track it or exclude it here) stops CI.
    for (const column of tracked) {
      expect(def, column).toContain(`new.${column} is distinct from old.${column}`);
    }
    expect(tracked.sort()).toEqual(
      [
        "name",
        "description",
        "address",
        "access_info",
        "latitude",
        "longitude",
        "visit_radius_m",
        "access_restriction",
      ].sort(),
    );
  });

  it("allows exactly two owner triggers that write to place_changes, both on places", async () => {
    const rows = await admin$<{ table: string; trigger: string }>(
      `select c.relname as "table", t.tgname as trigger
         from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         join pg_proc p on p.oid = t.tgfoid
         join pg_roles r on r.oid = p.proowner
        where not t.tgisinternal and r.rolname = 'krajozbior_owner'
          and p.prosrc ~ 'insert into public\\.place_changes|delete from public\\.place_changes'
        order by 2`,
    );

    expect(rows).toEqual([
      { table: "places", trigger: "places_record_change" },
      { table: "places", trigger: "places_record_deletion" },
    ]);
  });

  it("gives krajozbior_app, krajozbior_auth and krajozbior_ops no privilege on the table", async () => {
    for (const role of ["krajozbior_app", "krajozbior_auth", "krajozbior_ops"] as const) {
      for (const privilege of [
        "select",
        "insert",
        "update",
        "delete",
        "truncate",
        "references",
        "trigger",
      ]) {
        const [{ allowed }] = await admin$<{ allowed: boolean }>(
          `select has_table_privilege($1, 'public.place_changes', $2) as allowed`,
          [role, privilege],
        );

        expect(allowed, `${role} ${privilege}`).toBe(false);
      }
    }
  });

  it("refuses krajozbior_app, krajozbior_auth and krajozbior_ops any direct access and any switch-off", async () => {
    const placeId = await newPlace(curA, orgA);

    for (const role of ["krajozbior_app", "krajozbior_auth", "krajozbior_ops"] as const) {
      for (const statement of [
        `select * from public.place_changes`,
        `insert into public.place_changes (place_id, organization_id, kind, source, author_kind, changes)
           values ('${placeId}', '${orgA}', 'update', 'editor', 'user', '{}')`,
        `update public.place_changes set source = 'import'`,
        `delete from public.place_changes`,
        `truncate public.place_changes`,
        `alter table public.place_changes disable trigger all`,
        `alter table public.place_changes disable trigger place_changes_insert_guard`,
        `alter table public.places disable trigger places_record_change`,
        `alter table public.place_changes no force row level security`,
        `drop trigger places_record_change on public.places`,
        `set session_replication_role = replica`,
      ]) {
        await expect(as$(role, statement), `${role}: ${statement}`).rejects.toMatchObject(denied);
      }
    }
    expect((await entries(placeId)).length).toBeGreaterThan(0);
  });

  it("refuses the application role any way to name the author, the kind of author, the time or the transaction", async () => {
    await expect(
      as$(
        "krajozbior_app",
        `insert into public.place_changes (author_user_id, author_kind, changed_at, transaction_id)
         values (null, 'user', now(), 1)`,
      ),
    ).rejects.toMatchObject(denied);
  });

  it("makes the owner's own writes fail: an insert outside a trigger (guard), and every change of a row", async () => {
    const placeId = await newPlace(curA, orgA);

    await expect(
      as$(
        "krajozbior_owner",
        `insert into public.place_changes (place_id, organization_id, kind, source, author_kind, changes)
         values ($1, $2, 'update', 'editor', 'system', '{}')`,
        [placeId, orgA],
      ),
    ).rejects.toMatchObject(refusedByTrigger);

    // The superuser runs the row triggers too (it skips only row security).
    await expect(
      admin$(
        `insert into public.place_changes (place_id, organization_id, kind, source, author_kind, changes)
              values ($1, $2, 'update', 'editor', 'system', '{}')`,
        [placeId, orgA],
      ),
    ).rejects.toMatchObject(refusedByTrigger);
    await expect(
      admin$(`update public.place_changes set source = 'import' where place_id = $1`, [placeId]),
    ).rejects.toMatchObject(refusedByTrigger);
    await expect(
      admin$(`update public.place_changes set author_user_id = $2 where place_id = $1`, [
        placeId,
        curB,
      ]),
    ).rejects.toMatchObject(refusedByTrigger);
    await expect(
      admin$(`delete from public.place_changes where place_id = $1`, [placeId]),
    ).rejects.toMatchObject(refusedByTrigger);
    await expect(admin$(`truncate public.place_changes`)).rejects.toMatchObject(refusedByTrigger);
    expect(await entries(placeId)).toHaveLength(1);
  });

  it("lets a stale entry go (retention), but never a fresh one", async () => {
    const placeId = await newPlace(curA, orgA);

    // Built by the superuser: the guard does not let anyone name a date, so the
    // trigger is bypassed for this one statement with replica mode.
    await withClient(db.adminUrl, async (client) => {
      await client.query("begin");
      await client.query(`set local session_replication_role = replica`);
      await client.query(
        `update public.place_changes set changed_at = now() - interval '25 months' where place_id = $1`,
        [placeId],
      );
      await client.query("commit");
    });

    await admin$(`delete from public.place_changes where place_id = $1`, [placeId]);
    expect(await entries(placeId)).toEqual([]);

    const fresh = await newPlace(curA, orgA);

    await expect(
      admin$(`delete from public.place_changes where place_id = $1`, [fresh]),
    ).rejects.toMatchObject(refusedByTrigger);
  });

  it("keeps the place of another organization out of reach of the writer: curator B cannot change the place of A", async () => {
    const placeId = await newPlace(curA, orgA);
    const result = await asApp(curB, (client) =>
      client.query(`update public.places set name = 'Cudze' where id = $1`, [placeId]),
    );

    expect(result.rowCount).toBe(0);
    expect(await entries(placeId)).toHaveLength(1);
    // The explorer cannot create a place at all.
    await expect(newPlace(explorer, orgA)).rejects.toMatchObject({ code: "42501" });
    expect(orgB).not.toBe(orgA);
  });
});

// Reading (step 3): `app_place_history` is the only way to the history.
describe("place history: the reading function", () => {
  let app: MikroORM;
  let placeId = "";
  let otherPlaceId = "";
  let curSuspended = "";
  let orgSuspended = "";

  const history = (
    actorId: string | null,
    place: string | null,
    before: string | null = null,
    limit: number | null = 50,
  ) =>
    asApp(actorId, async (client) =>
      (
        await client.query(`select * from public.app_place_history($1, $2, $3)`, [
          place,
          before,
          limit,
        ])
      ).rows.map((row) => ({
        id: String(row.entry_id),
        kind: row.entry_kind as string,
        source: row.entry_source as string,
        sourceRef: row.entry_source_ref as string | null,
        author: row.entry_author_label as string,
        changes: row.entry_changes as Record<string, unknown>,
        changedAt: row.entry_changed_at as Date,
      })),
    );
  const rename = (actorId: string, place: string, name: string, settings = {}) =>
    asApp(
      actorId,
      (client) => client.query(`update public.places set name = $2 where id = $1`, [place, name]),
      settings,
    );

  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_place_history_read");
    await db.migrate();
    curA = await newUser("cur-a");
    curA2 = await newUser("cur-a2");
    curB = await newUser("cur-b");
    explorer = await newUser("explorer");
    curSuspended = await newUser("cur-s");
    orgA = await newOrganization("gmina-a", [curA, curA2]);
    orgB = await newOrganization("gmina-b", [curB]);
    orgSuspended = await newOrganization("gmina-s", [curSuspended]);
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
    placeId = await newPlace(curA, orgA);
    otherPlaceId = await newPlace(curB, orgB);
    // 120 entries on the place of A: 1 'create' + 119 changes by A and A2.
    await asApp(curA, async (client) => {
      for (let i = 0; i < 119; i += 1) {
        await client.query(`update public.places set name = $2 where id = $1`, [
          placeId,
          `Nazwa ${i}`,
        ]);
      }
    });
    await rename(curB, otherPlaceId, "Zmiana B");
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("gives the team of the place the entries newest first, with an author label and no account id", async () => {
    await admin$(
      `insert into public.profiles (user_id, first_name, family_initial, visibility)
       values ($1, 'Anna', 'K', 'private')`,
      [curA2],
    );
    const place = await newPlace(curA, orgA);

    await rename(curA2, place, "Od Anny");
    await rename(curA, place, "Od A");
    const rows = await history(curA, place);

    expect(rows.map((row) => row.author)).toEqual([
      "Członek zespołu",
      "Anna K.",
      "Członek zespołu",
    ]);
    expect(rows.map((row) => row.kind)).toEqual(["update", "update", "create"]);
    expect(rows[0]!.changes).toEqual({ name: { before: "Od Anny", after: "Od A" } });
    expect(JSON.stringify(rows)).not.toContain(curA);
    expect(JSON.stringify(rows)).not.toContain(curA2);
    // A private profile of the author does not hide the name from the team.
    expect((await history(curA2, place))[1]!.author).toBe("Anna K.");
  });

  it("labels a change without an actor 'System' and a deleted account 'Usunięte konto'", async () => {
    const leaver = await newUser("leaver");
    const org = await newOrganization(`gmina-${randomUUID().slice(0, 8)}`, [leaver, curA]);
    const place = await newPlace(leaver, org);

    await admin$(`update public.places set name = 'Zmiana operatora' where id = $1`, [place]);
    expect((await history(curA, place)).map((row) => row.author)).toEqual([
      "System",
      "Członek zespołu",
    ]);

    await admin$(`delete from auth.users where id = $1`, [leaver]);
    expect((await history(curA, place)).map((row) => row.author)).toEqual([
      "System",
      "Usunięte konto",
    ]);
  });

  it("gives the same not_found to a curator of another organization, an explorer, a guest, a missing place and a null place", async () => {
    const outcomes = [
      [curB, placeId],
      [explorer, placeId],
      [null, placeId],
      [curA, randomUUID()],
      [curA, null],
      [curA, otherPlaceId],
    ] as const;

    for (const [actor, place] of outcomes) {
      await expect(history(actor, place), `${actor}: ${place}`).rejects.toMatchObject({
        code: "P0002",
        message: "not_found",
      });
    }
  });

  it("gives not_found to a member of a suspended organization", async () => {
    const place = await newPlace(curSuspended, orgSuspended);

    expect(await history(curSuspended, place)).toHaveLength(1);
    await admin$(`update public.organizations set status = 'suspended' where id = $1`, [
      orgSuspended,
    ]);
    await expect(history(curSuspended, place)).rejects.toMatchObject({ code: "P0002" });
  });

  it("returns at most 100 entries however much is asked, and the cursor stays inside the one place", async () => {
    expect(await history(curA, placeId, null, 1000)).toHaveLength(100);
    expect(await history(curA, placeId, null, 0)).toHaveLength(1);
    expect(await history(curA, placeId, null, null)).toHaveLength(50);

    const [{ id: foreignEntry }] = await admin$<{ id: string }>(
      `select max(id)::text as id from public.place_changes where place_id = $1`,
      [otherPlaceId],
    );
    // A cursor taken from the other place cannot show the entries of that place.
    const rows = await history(curA, placeId, String(Number(foreignEntry) + 1), 100);

    expect(rows.length).toBeLessThanOrEqual(100);
    expect(rows.every((row) => row.author !== undefined)).toBe(true);
    const own = new Set((await entries(placeId)).map((entry) => entry.id));

    expect(rows.every((row) => own.has(row.id))).toBe(true);
  });

  it("does not return an entry past the retention period, though the cleanup has not removed it", async () => {
    const place = await newPlace(curA, orgA);

    await rename(curA, place, "Nowa");
    await withClient(db.adminUrl, async (client) => {
      await client.query("begin");
      await client.query(`set local session_replication_role = replica`);
      await client.query(
        `update public.place_changes set changed_at = now() - interval '25 months'
          where place_id = $1 and kind = 'create'`,
        [place],
      );
      await client.query("commit");
    });

    expect((await history(curA, place)).map((row) => row.kind)).toEqual(["update"]);
  });

  it("returns a source reference only for 'import' and 'restore'", async () => {
    const place = await newPlace(curA, orgA);
    const reportId = randomUUID();

    await rename(curA, place, "z pliku", {
      "krajozbior.change_source": "import",
      "krajozbior.change_ref": "paczka-1",
    });
    await rename(curA, place, "z poprawki", {
      "krajozbior.change_source": "report",
      "krajozbior.change_ref": reportId,
    });
    expect((await history(curA, place)).map((row) => [row.source, row.sourceRef])).toEqual([
      ["report", null],
      ["import", "paczka-1"],
      ["editor", null],
    ]);
    expect(JSON.stringify(await history(curA, place))).not.toContain(reportId);
  });

  it("is executable only for krajozbior_app", async () => {
    for (const role of ["krajozbior_auth", "krajozbior_ops"] as const) {
      await expect(
        as$(role, `select * from public.app_place_history($1, null, 50)`, [placeId]),
        role,
      ).rejects.toMatchObject(denied);
    }
    const [{ allowed }] = await admin$<{ allowed: boolean }>(
      `select has_function_privilege('public', 'public.app_place_history(uuid, bigint, integer)', 'execute') as allowed`,
    );

    expect(allowed).toBe(false);
  });

  it("owns the three narrow policies of the owner, by name, command and condition", async () => {
    const rows = await admin$<{ tablename: string; policyname: string; cmd: string; qual: string }>(
      `select tablename, policyname, cmd, qual from pg_policies
        where schemaname = 'public' and 'krajozbior_owner' = any (roles)
          and policyname in ('place_changes_function_select', 'places_history_function_select',
                             'profiles_history_function_select')
        order by policyname`,
    );

    expect(rows.map((row) => [row.tablename, row.policyname, row.cmd])).toEqual([
      ["place_changes", "place_changes_function_select", "SELECT"],
      ["places", "places_history_function_select", "SELECT"],
      ["profiles", "profiles_history_function_select", "SELECT"],
    ]);
    expect(rows[0]!.qual).toContain("app_org_permission(organization_id)");
    expect(rows[1]!.qual).toContain("app_org_permission(organization_id)");
    expect(rows[2]!.qual).toContain("place_changes");
    expect(rows[2]!.qual).toContain("app_org_permission");
  });

  it("serves the use case: 50 entries a page, 'next' until the 120th entry, nothing for a stranger", async () => {
    const deps = {
      withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
      withGuestContext: (work) => runInGuestContext(app.em, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository: postgresCatalogRepository,
      random: (max: number) => randomInt(max),
    } satisfies CatalogDeps;
    const actor = (id: string) => ({ id, role: "user" as const, email: `${id}@example.com` });
    const page = async (cursor: string | null) => {
      const outcome = await getPlaceHistory(actor(curA), placeId, cursor, deps);

      if (outcome.status !== "ok") {
        throw new Error(`expected ok, got ${outcome.status}`);
      }

      return outcome.value;
    };

    const first = await page(null);
    const second = await page(first.nextCursor);
    const third = await page(second.nextCursor);

    expect([first.entries.length, second.entries.length, third.entries.length]).toEqual([
      50, 50, 20,
    ]);
    expect([first.nextCursor === null, second.nextCursor === null, third.nextCursor]).toEqual([
      false,
      false,
      null,
    ]);
    expect(third.entries.at(-1)!.kind).toBe("create");
    expect(
      new Set([...first.entries, ...second.entries, ...third.entries].map((e) => e.id)).size,
    ).toBe(120);

    for (const stranger of [curB, explorer]) {
      expect(
        (await getPlaceHistory(actor(stranger), placeId, null, deps)).status,
        stranger,
      ).toMatch(/^(not_found|forbidden)$/);
    }
    expect((await getPlaceHistory(null, placeId, null, deps)).status).toBe("unauthenticated");
    expect((await getPlaceHistory(actor(curA), placeId, "1; drop", deps)).status).toBe("invalid");
    expect((await getPlaceHistory(actor(curA), "nie-uuid", null, deps)).status).toBe("not_found");
  });
});

// Cleanup (step 5, Q5): whole entries past 24 months go, nothing else.
describe("place history: the cleanup of old entries", () => {
  let app: MikroORM;

  const purge = (actorId: string | null, limit: number | null = 1000) =>
    asApp(actorId, async (client) =>
      Number(
        (await client.query(`select public.app_job_place_history_purge($1) as removed`, [limit]))
          .rows[0].removed,
      ),
    );
  // Ages entries the way only the superuser can (the guard names the time itself).
  const age = (where: string, params: unknown[] = [], interval = "25 months") =>
    withClient(db.adminUrl, async (client) => {
      await client.query("begin");
      await client.query(`set local session_replication_role = replica`);
      await client.query(
        `update public.place_changes set changed_at = now() - interval '${interval}' where ${where}`,
        params,
      );
      await client.query("commit");
    });
  const count = async (where = "true", params: unknown[] = []) =>
    (
      await admin$<{ n: number }>(
        `select count(*)::int as n from public.place_changes where ${where}`,
        params,
      )
    )[0]!.n;

  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_place_history_purge");
    await db.migrate();
    curA = await newUser("cur-a");
    curB = await newUser("cur-b");
    orgA = await newOrganization("gmina-a", [curA]);
    orgB = await newOrganization("gmina-b", [curB]);
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("removes the entries past the period (also 'delete' ones), keeps the fresh ones, and a second run removes nothing", async () => {
    const kept = await newPlace(curA, orgA);
    const old = await newPlace(curA, orgA);
    const doomed = await newPlace(curB, orgB);

    await asApp(curA, (client) =>
      client.query(`update public.places set name = 'Zmiana' where id = $1`, [old]),
    );
    await asApp(curB, (client) =>
      client.query(`delete from public.places where id = $1`, [doomed]),
    );
    await age(`place_id = $1 or deleted_place_id = $2`, [old, doomed]);
    const before = await count();

    expect(await purge(null)).toBe(3);
    expect(await count()).toBe(before - 3);
    expect(await count(`place_id = $1`, [kept])).toBe(1);
    expect(await count(`place_id = $1`, [old])).toBe(0);
    expect(await count(`deleted_place_id = $1`, [doomed])).toBe(0);
    expect(await purge(null)).toBe(0);
  });

  it("removes at most the limit, the oldest first", async () => {
    const place = await newPlace(curA, orgA);

    for (const name of ["Jeden", "Dwa"]) {
      await asApp(curA, (client) =>
        client.query(`update public.places set name = $2 where id = $1`, [place, name]),
      );
    }
    const ids = (
      await admin$<{ id: string }>(
        `select id::text from public.place_changes where place_id = $1 order by id`,
        [place],
      )
    ).map((row) => row.id);

    await age(`id = $1`, [ids[0]], "30 months");
    await age(`id = $1`, [ids[1]], "26 months");
    await age(`id = $1`, [ids[2]], "25 months");

    expect(await purge(null, 2)).toBe(2);
    expect(
      (
        await admin$<{ id: string }>(
          `select id::text from public.place_changes where place_id = $1`,
          [place],
        )
      ).map((row) => row.id),
    ).toEqual([ids[2]]);
    expect(await purge(null, 2)).toBe(1);
  });

  it("refuses inside the context of a signed-in person and removes nothing", async () => {
    const place = await newPlace(curA, orgA);

    await age(`place_id = $1`, [place]);
    await expect(purge(curA)).rejects.toMatchObject({ code: "42501", message: "forbidden" });
    expect(await count(`place_id = $1`, [place])).toBe(1);
    expect(await purge(null)).toBeGreaterThanOrEqual(1);
  });

  it("is executable only for krajozbior_app", async () => {
    for (const role of ["krajozbior_auth", "krajozbior_ops"] as const) {
      await expect(
        as$(role, `select public.app_job_place_history_purge(10)`),
        role,
      ).rejects.toMatchObject({ code: "42501" });
    }
    const [{ allowed }] = await admin$<{ allowed: boolean }>(
      `select has_function_privilege('public', 'public.app_job_place_history_purge(integer)', 'execute') as allowed`,
    );

    expect(allowed).toBe(false);
  });

  it("lets the owner remove only an expired entry directly, and change nothing in any entry", async () => {
    const place = await newPlace(curA, orgA);
    const [{ id: freshId }] = await admin$<{ id: string }>(
      `select id::text from public.place_changes where place_id = $1`,
      [place],
    );

    // A fresh entry: the delete policy matches no row.
    expect(
      (await as$("krajozbior_owner", `delete from public.place_changes where id = $1`, [freshId]))
        .rowCount,
    ).toBe(0);
    expect(await count(`id = $1`, [freshId])).toBe(1);
    // An expired entry is visible to the owner (purge policy) but no policy allows an UPDATE.
    await age(`id = $1`, [freshId]);
    expect(
      (
        await as$(
          "krajozbior_owner",
          `update public.place_changes set source = 'import' where id = $1`,
          [freshId],
        )
      ).rowCount,
    ).toBe(0);
    expect(
      (
        await admin$<{ source: string }>(`select source from public.place_changes where id = $1`, [
          freshId,
        ])
      )[0]!.source,
    ).toBe("editor");
    expect(
      (await as$("krajozbior_owner", `delete from public.place_changes where id = $1`, [freshId]))
        .rowCount,
    ).toBe(1);
  });

  it("runs through the adapter of the daily job as the application role", async () => {
    const place = await newPlace(curA, orgA);

    await age(`place_id = $1`, [place]);
    expect(await purgePlaceHistory(app.em.fork())).toBeGreaterThanOrEqual(1);
    expect(await count(`place_id = $1`, [place])).toBe(0);
  });
});
