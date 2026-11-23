import { randomUUID } from "node:crypto";

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
