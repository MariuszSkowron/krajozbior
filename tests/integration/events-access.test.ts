import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { performance } from "node:perf_hooks";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { CARD_CATEGORIES } from "@/features/events/domain/card-category";
import { MAX_EVENT_PLACES } from "@/features/events/domain/limits";
import { EVENT_EXCLUSIONS } from "@/features/catalog/domain/place";
import { createOrmConfig } from "@/lib/db/config";
import {
  commitAndClose,
  inAppTransaction,
  openAppTransaction,
  rollbackAndClose,
  type AppTransaction,
} from "../support/app-client";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";
import { findApplicationRoleGaps, findRowLevelSecurityGaps } from "../support/rls-guard";

// E6-1a: events with a special card, on the real database (spec E6, D-E6-4, D-E6-5, D-E6-10,
// D-E6-11, D-E6-12; docs/data-isolation.md). Every claim about access is checked through a
// LOGIN connection of `krajozbior_app` (tests/support/app-client.ts); the superuser connection only
// prepares rows, moves an event in time (with the time trigger switched off for that one
// statement) and reads the catalog. The PostgreSQL behaviour the scope trigger relies on is pinned
// in events-scope-trigger-semantics.test.ts.
const TABLES = ["public.collection_events", "public.collection_event_places"];

// The name of the migration right before the events migration, from the migrations folder.
function migrationBeforeEvents(): string {
  const names = readdirSync("src/lib/db/migrations")
    .filter((file) => /^Migration\d+_.+\.ts$/.test(file))
    .map((file) => file.replace(/\.ts$/, ""))
    .sort();
  const index = names.findIndex((name) => name.endsWith("_collection_events"));

  if (index < 1) {
    throw new Error("the events migration or the one before it was not found");
  }

  return names[index - 1]!;
}

let db: ScratchDatabase;

const user = (name: string) => ({ id: randomUUID(), email: `${name}@example.com` });
const curA = user("cur-a");
const curB = user("cur-b");
const explorer = user("explorer");
const outsider = user("outsider");

let orgA = "";
let orgB = "";
let counter = 0;

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

// One statement as `krajozbior_app` for `actor` (`null`: no user, a guest) in its own transaction.
const app$ = <T = Record<string, unknown>>(
  actor: { id: string } | null,
  sql: string,
  params: unknown[] = [],
) => inAppTransaction(db.urls.krajozbior_app, actor?.id ?? null, (tx) => tx.query<T>(sql, params));

type PgError = { code?: string; constraint?: string; message?: string };

async function failure(work: Promise<unknown>): Promise<PgError> {
  try {
    await work;
  } catch (error) {
    return error as PgError;
  }

  throw new Error("expected the statement to fail");
}

const sqlState = async (work: Promise<unknown>) => (await failure(work)).code;

// A published collection of `org` with `placeCount` places, made by the superuser. Returns the
// places in the order of the collection.
async function seedCollection(
  org: string,
  placeCount: number,
  published = true,
): Promise<{ collectionId: string; placeIds: string[] }> {
  counter += 1;

  const [{ id: collectionId }] = await admin$<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, region, status)
     values ($1, $2, 'Kolekcja', 'pomorskie', $3) returning id`,
    [`kolekcja-${counter}`, org, published ? "published" : "draft"],
  );
  const placeIds = (
    await admin$<{ id: string }>(
      `insert into public.places (organization_id, name, latitude, longitude)
       select $1, 'Miejsce ' || g, 54.1, 18.7 from generate_series(1, $2::int) g returning id`,
      [org, placeCount],
    )
  ).map((row) => row.id);

  await admin$(
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     select $1, p, $2, o from unnest($3::uuid[]) with ordinality as t(p, o)`,
    [collectionId, org, placeIds],
  );

  return { collectionId, placeIds };
}

type EventOptions = {
  scope?: "all_places" | "selected_places";
  status?: "draft" | "announced";
  starts?: string;
  ends?: string;
  category?: string;
  actor?: { id: string };
};

// A new event of `org` made by a curator. Dates are relative to now: a day ahead, two hours long.
async function newEvent(
  collectionId: string,
  org: string,
  options: EventOptions = {},
): Promise<string> {
  const { scope = "selected_places", status = "draft", actor = curA } = options;
  const rows = await app$<{ id: string }>(
    actor,
    `insert into public.collection_events
       (collection_id, organization_id, name, starts_at, ends_at, scope, status, card_category,
        expected_attendance)
     values ($1, $2, 'Noc Muzeów', now() + $3::interval, now() + $4::interval, $5, $6, $7,
             case when $6 = 'draft' then null else 'up_to_100' end)
     returning id`,
    [
      collectionId,
      org,
      options.starts ?? "1 day",
      options.ends ?? "26 hours",
      scope,
      status,
      options.category ?? "krajozbior",
    ],
  );

  return rows[0]!.id;
}

const addScope = (
  eventId: string,
  org: string,
  placeIds: readonly string[],
  actor: { id: string } | null = curA,
) =>
  app$(
    actor,
    `insert into public.collection_event_places (event_id, place_id, organization_id)
     select $1, p, $2 from unnest($3::uuid[]) as p`,
    [eventId, org, placeIds],
  );

const announce = (eventId: string, actor: { id: string } = curA) =>
  app$(
    actor,
    `update public.collection_events
        set status = 'announced', expected_attendance = 'up_to_100', version = version + 1
      where id = $1 returning id`,
    [eventId],
  );

// A selected-places event, already announced, before its start.
async function announcedEvent(
  collectionId: string,
  org: string,
  placeIds: readonly string[],
  window: Pick<EventOptions, "starts" | "ends"> = {},
): Promise<string> {
  const eventId = await newEvent(collectionId, org, window);

  await addScope(eventId, org, placeIds);
  await announce(eventId);

  return eventId;
}

// Moves the window of an event around now, as the superuser, with the time trigger off for this
// statement only (an event cannot get there through the application: the start is frozen).
async function moveWindow(eventId: string, starts: string, ends: string): Promise<void> {
  await withClient(db.adminUrl, async (client) => {
    await client.query("begin");
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events disable trigger ${trigger}`);
    }
    await client.query(
      `update public.collection_events
          set starts_at = now() + $2::interval, ends_at = now() + $3::interval where id = $1`,
      [eventId, starts, ends],
    );
    for (const trigger of ["collection_events_a_time", "collection_events_ab_state"]) {
      await client.query(`alter table public.collection_events enable trigger ${trigger}`);
    }
    await client.query("commit");
  });
}

// Protective limit (ms) for replacing a whole scope in one statement.
const SCOPE_REPLACE_GUARD_MS = 5000;

const makeRunning = (eventId: string) => moveWindow(eventId, "-1 hour", "1 hour");
const makeEnded = (eventId: string) => moveWindow(eventId, "-5 hours", "-3 hours");

const scopeCount = async (eventId: string) =>
  Number(
    (
      await admin$<{ n: string }>(
        `select count(*) as n from public.collection_event_places where event_id = $1`,
        [eventId],
      )
    )[0]!.n,
  );

const eventExists = async (eventId: string) =>
  (await admin$(`select 1 from public.collection_events where id = $1`, [eventId])).length === 1;

const setExclusion = (placeId: string, value: string, actor: { id: string } | null = curA) =>
  app$(actor, `update public.places set event_exclusion = $2 where id = $1 returning id`, [
    placeId,
    value,
  ]);

describe("events with a special card", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_events_access");
    await db.migrate();

    for (const { id, email } of [curA, curB, explorer, outsider]) {
      await admin$(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
        id,
        email.split("@")[0],
        email,
      ]);
    }

    const org = async (name: string, slug: string, member: { id: string }) => {
      const [{ id }] = await admin$<{ id: string }>(
        `insert into public.organizations (name, slug, kind) values ($1, $2, 'municipality') returning id`,
        [name, slug],
      );

      await admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [id, member.id],
      );

      return id;
    };

    orgA = await org("Gmina A", "gmina-a", curA);
    orgB = await org("Gmina B", "gmina-b", curB);
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  describe("catalog: row security, grants, triggers", () => {
    it("has row security enabled, forced and policies on both tables, and a safe app role", async () => {
      const gaps = await withClient(db.adminUrl, async (client) => [
        ...(await findRowLevelSecurityGaps(client, TABLES)),
        ...(await findApplicationRoleGaps(client)),
      ]);

      expect(gaps).toEqual([]);
    });

    it("gives krajozbior_app exactly the operations of the use cases and the other roles nothing", async () => {
      const privilege = async (role: string, table: string, kinds: string) =>
        (
          await admin$<{ ok: boolean }>(`select has_table_privilege($1, $2, $3) as ok`, [
            role,
            table,
            kinds,
          ])
        )[0]!.ok;

      for (const table of ["public.collection_events", "public.collection_event_places"]) {
        expect(await privilege("krajozbior_app", table, "select")).toBe(true);
        expect(await privilege("krajozbior_app", table, "truncate")).toBe(false);
        expect(await privilege("krajozbior_app", table, "references")).toBe(false);
        expect(await privilege("krajozbior_app", table, "trigger")).toBe(false);
        expect(await privilege("krajozbior_app", table, "delete")).toBe(true);
        // Table-level insert and update are not granted: the columns are (below).
        expect(await privilege("krajozbior_app", table, "insert")).toBe(false);
        expect(await privilege("krajozbior_app", table, "update")).toBe(false);

        for (const role of ["krajozbior_auth", "krajozbior_ops"]) {
          expect(
            await privilege(
              role,
              table,
              "select, insert, update, delete, truncate, references, trigger",
            ),
          ).toBe(false);
        }
      }

      const column = async (table: string, name: string, kind: string) =>
        (
          await admin$<{ ok: boolean }>(
            `select has_column_privilege('krajozbior_app', $1, $2, $3) as ok`,
            [table, name, kind],
          )
        )[0]!.ok;
      const eventInsert = [
        "collection_id",
        "organization_id",
        "name",
        "description",
        "starts_at",
        "ends_at",
        "scope",
        "status",
        "card_category",
        "expected_attendance",
      ];
      const eventUpdate = [
        "name",
        "description",
        "starts_at",
        "ends_at",
        "scope",
        "status",
        "card_category",
        "expected_attendance",
        "version",
        "updated_at",
      ];

      for (const name of eventInsert) {
        expect(await column("public.collection_events", name, "insert")).toBe(true);
      }
      for (const name of eventUpdate) {
        expect(await column("public.collection_events", name, "update")).toBe(true);
      }
      for (const name of ["id", "collection_id", "organization_id", "created_at"]) {
        expect(await column("public.collection_events", name, "update")).toBe(false);
      }
      for (const name of ["id", "version", "created_at", "updated_at"]) {
        expect(await column("public.collection_events", name, "insert")).toBe(false);
      }
      for (const name of ["event_id", "place_id", "organization_id"]) {
        expect(await column("public.collection_event_places", name, "insert")).toBe(true);
        // A row of the scope is made or removed, never changed.
        expect(await column("public.collection_event_places", name, "update")).toBe(false);
      }
    });

    it("has no write policy for the table owner, exactly the read policies of E6-3a for it, and no grant for the operator and the sign-in role", async () => {
      const policies = await admin$<{
        tablename: string;
        policyname: string;
        cmd: string;
        roles: string[];
      }>(
        `select tablename, policyname, cmd, roles::text[] as roles from pg_policies
          where tablename in ('collection_events', 'collection_event_places')`,
      );

      expect(policies.length).toBeGreaterThan(0);

      // E6-3a (D-E6-7, audit W1): the owner of the tables reads an announced event of a public
      // collection and its scope for `grant_event_cards()`, and nothing else. Every other policy
      // belongs to `krajozbior_app`. The list is exact: a policy of the owner that writes, or an
      // extra one, fails here. E6-3c (D-E6-9 point 2) adds `collection_events_ops_select`, a read of
      // an announced or cancelled event that holds only for `session_user = 'krajozbior_ops'` with
      // the switch of the revoke functions on (the text is pinned in legendary-cards-revoke).
      const ownerPolicies = policies
        .filter((policy) => policy.roles.includes("krajozbior_owner"))
        .map(({ tablename, policyname, cmd, roles }) => ({ tablename, policyname, cmd, roles }))
        .sort((a, b) => a.policyname.localeCompare(b.policyname));

      expect(ownerPolicies).toEqual([
        {
          tablename: "collection_event_places",
          policyname: "collection_event_places_function_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
        {
          tablename: "collection_events",
          policyname: "collection_events_function_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
        {
          tablename: "collection_events",
          policyname: "collection_events_ops_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
      ]);
      for (const policy of policies.filter((p) => !p.roles.includes("krajozbior_owner"))) {
        expect(policy.roles).toEqual(["krajozbior_app"]);
      }
      expect(
        policies.filter(
          (policy) =>
            ["INSERT", "UPDATE", "DELETE", "ALL"].includes(policy.cmd) &&
            policy.roles.includes("krajozbior_owner"),
        ),
      ).toEqual([]);

      // The owner under FORCE writes no row of the scope (no policy), whatever the context.
      const { collectionId, placeIds } = await seedCollection(orgA, 1);
      const eventId = await newEvent(collectionId, orgA);

      await expect(
        withClient(db.urls.krajozbior_owner, (client) =>
          client.query(
            `insert into public.collection_event_places (event_id, place_id, organization_id)
             values ($1, $2, $3)`,
            [eventId, placeIds[0], orgA],
          ),
        ),
      ).rejects.toMatchObject({ code: "42501" });
    });

    it("keeps the triggers as designed: two statement-level scope triggers, no constraint triggers, nothing security definer (L2)", async () => {
      const statementTriggers = await admin$<{
        tgname: string;
        is_before: boolean;
        insert_event: boolean;
        delete_event: boolean;
        tgnewtable: string | null;
        tgoldtable: string | null;
      }>(
        `select tgname, (tgtype & 2) = 2 as is_before, (tgtype & 4) = 4 as insert_event,
                (tgtype & 8) = 8 as delete_event, tgnewtable, tgoldtable
           from pg_trigger
          where tgrelid = 'public.collection_event_places'::regclass
            and not tgisinternal and (tgtype & 1) = 0
          order by tgname`,
      );

      expect(statementTriggers).toEqual([
        {
          tgname: "collection_event_places_scope_delete",
          is_before: false,
          insert_event: false,
          delete_event: true,
          tgnewtable: null,
          tgoldtable: "deleted_rows",
        },
        {
          tgname: "collection_event_places_scope_insert",
          is_before: false,
          insert_event: true,
          delete_event: false,
          tgnewtable: "inserted_rows",
          tgoldtable: null,
        },
      ]);

      // No deferred or constraint trigger anywhere on the two tables.
      const constraintTriggers = await admin$(
        `select tgname from pg_trigger
          where tgrelid in ('public.collection_event_places'::regclass,
                            'public.collection_events'::regclass)
            and not tgisinternal and (tgconstraint <> 0 or tgdeferrable)`,
      );

      expect(constraintTriggers).toEqual([]);

      // Every function of the events runs with the rights of the writer and a fixed search path.
      const functions = await admin$<{ proname: string; secdef: boolean; config: string[] | null }>(
        `select proname, prosecdef as secdef, proconfig as config from pg_proc
          where proname like 'collection\\_event%' order by proname`,
      );

      expect(functions.map((f) => f.proname).sort()).toEqual(
        [
          "collection_event_places_guard",
          "collection_event_places_scope_check",
          "collection_events_guard_announce",
          "collection_events_guard_overlap",
          "collection_events_guard_state",
          "collection_events_guard_time",
        ].sort(),
      );
      for (const fn of functions) {
        expect(fn.secdef).toBe(false);
        expect(fn.config).toEqual(['search_path=""']);
      }
    });

    it("indexes the collection of every event, drafts and cancelled ones included, for the cascade", async () => {
      const indexes = await admin$<{ indexdef: string }>(
        `select indexdef from pg_indexes
          where tablename = 'collection_events' and indexdef like '%(collection_id)%'`,
      );

      expect(indexes).toHaveLength(1);
      expect(indexes[0]!.indexdef).not.toContain(" WHERE ");
    });

    it("lets whoever may delete a row of the scope lock its event: the two policies are the same (M2)", async () => {
      const [{ del }] = await admin$<{ del: string }>(
        `select qual as del from pg_policies
          where tablename = 'collection_event_places' and policyname = 'collection_event_places_delete'`,
      );
      const [{ upd }] = await admin$<{ upd: string }>(
        `select qual as upd from pg_policies
          where tablename = 'collection_events' and policyname = 'collection_events_update'`,
      );

      expect(del).toBe("(app_org_permission(organization_id) = 'full_edit'::text)");
      expect(upd).toBe(del);
    });

    it("takes the lists of the check from the lists of the domain", async () => {
      const definition = async (table: string, fragment: string) =>
        (
          await admin$<{ def: string }>(
            `select pg_get_constraintdef(c.oid) as def from pg_constraint c
              where c.conrelid = $1::regclass and c.contype = 'c' and pg_get_constraintdef(c.oid) like $2`,
            [table, `%${fragment}%`],
          )
        )[0]!.def;
      const listed = (def: string) =>
        [...def.matchAll(/'([a-z_0-9]+)'::text/g)].map((match) => match[1]);

      expect(listed(await definition("public.collection_events", "card_category"))).toEqual([
        ...CARD_CATEGORIES,
      ]);
      expect(listed(await definition("public.places", "event_exclusion"))).toEqual([
        ...EVENT_EXCLUSIONS,
      ]);
      expect(MAX_EVENT_PLACES).toBe(500);
    });
  });

  describe("who may write and who sees what", () => {
    it("lets a curator of the organization make, change and delete an event", async () => {
      const { collectionId } = await seedCollection(orgA, 2);
      const eventId = await newEvent(collectionId, orgA);

      expect(
        await app$(
          curA,
          `update public.collection_events set name = 'Inna nazwa', version = version + 1
            where id = $1 returning id`,
          [eventId],
        ),
      ).toHaveLength(1);
      expect(
        await app$(curA, `delete from public.collection_events where id = $1 returning id`, [
          eventId,
        ]),
      ).toHaveLength(1);
    });

    it("refuses a curator of another organization, a user without membership and a guest", async () => {
      const { collectionId } = await seedCollection(orgA, 1);
      const eventId = await newEvent(collectionId, orgA);
      const insert = (actor: { id: string } | null, org: string) =>
        app$(
          actor,
          `insert into public.collection_events
             (collection_id, organization_id, name, starts_at, ends_at, scope)
           values ($1, $2, 'Cudze', now() + interval '1 day', now() + interval '2 days', 'all_places')`,
          [collectionId, org],
        );

      // Another organization claiming the collection of A: the policy of its own organization
      // passes, the composite key to the collection refuses (23503); claiming organization A: the
      // policy refuses (42501). A user without membership and a guest: the policy.
      expect(await sqlState(insert(curB, orgB))).toBe("23503");
      expect(await sqlState(insert(curB, orgA))).toBe("42501");
      expect(await sqlState(insert(outsider, orgA))).toBe("42501");
      expect(await sqlState(insert(explorer, orgA))).toBe("42501");
      expect(await sqlState(insert(null, orgA))).toBe("42501");

      // The collection of organization B cannot be claimed by a curator of A either.
      const other = await seedCollection(orgB, 1);

      expect(
        await sqlState(
          app$(
            curA,
            `insert into public.collection_events
               (collection_id, organization_id, name, starts_at, ends_at, scope)
             values ($1, $2, 'Obce', now() + interval '1 day', now() + interval '2 days', 'all_places')`,
            [other.collectionId, orgA],
          ),
        ),
      ).toBe("23503");

      // The event of A is not changed or removed by anyone outside A: the rows are not visible.
      for (const actor of [curB, outsider, explorer, null]) {
        expect(
          await app$(
            actor,
            `update public.collection_events set name = 'Zmiana' where id = $1 returning id`,
            [eventId],
          ),
        ).toHaveLength(0);
        expect(
          await app$(actor, `delete from public.collection_events where id = $1 returning id`, [
            eventId,
          ]),
        ).toHaveLength(0);
      }
      expect(await eventExists(eventId)).toBe(true);
    });

    it("shows a draft only to the organization; an announced event of a public collection to everyone", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 2);
      const draft = await newEvent(collectionId, orgA, { scope: "all_places" });
      const announced = await announcedEvent(collectionId, orgA, placeIds.slice(0, 1));

      await addScope(draft, orgA, placeIds.slice(0, 1));

      const visible = async (
        actor: { id: string } | null,
        table: string,
        column: string,
        id: string,
      ) => (await app$(actor, `select 1 from public.${table} where ${column} = $1`, [id])).length;

      for (const actor of [curA, curB, explorer, outsider, null]) {
        const own = actor === curA;

        expect(await visible(actor, "collection_events", "id", draft)).toBe(own ? 1 : 0);
        expect(await visible(actor, "collection_event_places", "event_id", draft)).toBe(
          own ? 1 : 0,
        );
        expect(await visible(actor, "collection_events", "id", announced)).toBe(1);
        expect(await visible(actor, "collection_event_places", "event_id", announced)).toBe(1);
      }

      // Withdrawing the collection hides the announced event from everyone but the organization.
      await app$(curA, `update public.collections set status = 'draft' where id = $1`, [
        collectionId,
      ]);
      for (const actor of [curB, explorer, null]) {
        expect(await visible(actor, "collection_events", "id", announced)).toBe(0);
        expect(await visible(actor, "collection_event_places", "event_id", announced)).toBe(0);
      }
      expect(await visible(curA, "collection_events", "id", announced)).toBe(1);
    });

    it("reads nothing and writes nothing without a user in the transaction", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 1);
      const draft = await newEvent(collectionId, orgA);

      await addScope(draft, orgA, placeIds);
      expect(
        await app$(null, `select 1 from public.collection_events where id = $1`, [draft]),
      ).toHaveLength(0);
      expect(
        await sqlState(
          app$(
            null,
            `insert into public.collection_event_places (event_id, place_id, organization_id)
             values ($1, $2, $3)`,
            [draft, placeIds[0], orgA],
          ),
        ),
      ).toBe("42501");
    });

    it("refuses a scope row from another organization, from a user without membership and from a guest", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 1);
      const eventId = await newEvent(collectionId, orgA);

      for (const actor of [curB, explorer, outsider, null]) {
        expect(await sqlState(addScope(eventId, orgA, placeIds, actor))).toBe("42501");
      }
      expect(await scopeCount(eventId)).toBe(0);
    });
  });

  describe("fields", () => {
    it("holds the category to six values and defaults to krajozbior", async () => {
      const { collectionId } = await seedCollection(orgA, 1);

      expect(
        await sqlState(newEvent(collectionId, orgA, { category: "muzeum", scope: "all_places" })),
      ).toBe("23514");

      const [row] = await app$<{ card_category: string }>(
        curA,
        `insert into public.collection_events
           (collection_id, organization_id, name, starts_at, ends_at, scope)
         values ($1, $2, 'Bez kategorii', now() + interval '1 day', now() + interval '2 days', 'all_places')
         returning card_category`,
        [collectionId, orgA],
      );

      expect(row!.card_category).toBe("krajozbior");

      for (const category of CARD_CATEGORIES) {
        await expect(
          newEvent(collectionId, orgA, { category, scope: "all_places" }),
        ).resolves.toBeDefined();
      }
    });

    it("holds name, window, scope, status and attendance to their rules", async () => {
      const { collectionId } = await seedCollection(orgA, 1);
      const insert = (columns: string, values: string) =>
        app$(
          curA,
          `insert into public.collection_events (collection_id, organization_id, ${columns})
           values ($1, $2, ${values})`,
          [collectionId, orgA],
        );
      const window = (hours: string, name = "'Noc Muzeów'") =>
        insert(
          "name, starts_at, ends_at, scope",
          `${name}, now() + interval '1 day', now() + interval '1 day' + interval '${hours}', 'all_places'`,
        );

      expect(await sqlState(window("59 minutes"))).toBe("23514");
      expect(await sqlState(window("0 hours"))).toBe("23514");
      expect(await sqlState(window("-1 hours"))).toBe("23514");
      expect(await sqlState(window("14 days 1 minute"))).toBe("23514");
      await expect(window("1 hour")).resolves.toBeDefined();
      await expect(window("14 days")).resolves.toBeDefined();
      expect(await sqlState(window("2 hours", "'ab'"))).toBe("23514");
      expect(await sqlState(window("2 hours", `'${"x".repeat(81)}'`))).toBe("23514");
      expect(await sqlState(window("2 hours", "'<b>Noc</b>'"))).toBe("23514");
      await expect(window("2 hours", `'${"x".repeat(80)}'`)).resolves.toBeDefined();
      expect(
        await sqlState(
          insert(
            "name, description, starts_at, ends_at, scope",
            `'Noc Muzeów', '${"x".repeat(281)}', now() + interval '1 day', now() + interval '2 days', 'all_places'`,
          ),
        ),
      ).toBe("23514");
      expect(
        await sqlState(
          insert(
            "name, starts_at, ends_at, scope",
            `'Noc Muzeów', now() + interval '1 day', now() + interval '2 days', 'everywhere'`,
          ),
        ),
      ).toBe("23514");
      expect(
        await sqlState(
          insert(
            "name, starts_at, ends_at, scope, status",
            `'Noc Muzeów', now() + interval '1 day', now() + interval '2 days', 'all_places', 'open'`,
          ),
        ),
      ).toBe("23514");
      // An announced event names the expected attendance (E6-Q12 A).
      expect(
        await sqlState(
          insert(
            "name, starts_at, ends_at, scope, status",
            `'Noc Muzeów', now() + interval '1 day', now() + interval '2 days', 'all_places', 'announced'`,
          ),
        ),
      ).toBe("23514");
    });

    it("marks a place only with one of the four values, by a curator of its organization", async () => {
      const { placeIds } = await seedCollection(orgA, 1);
      const placeId = placeIds[0]!;

      expect(
        (
          await admin$<{ event_exclusion: string }>(
            `select event_exclusion from public.places where id = $1`,
            [placeId],
          )
        )[0]!.event_exclusion,
      ).toBe("none");
      expect(await sqlState(setExclusion(placeId, "church"))).toBe("23514");

      for (const value of ["worship", "memorial", "military", "none"]) {
        expect(await setExclusion(placeId, value)).toHaveLength(1);
      }

      // An explorer, a guest, a curator of another organization and a user without membership
      // change 0 rows; the other roles have no grant on the column.
      for (const actor of [curB, outsider, explorer, null]) {
        expect(await setExclusion(placeId, "worship", actor)).toHaveLength(0);
      }
      expect(
        await sqlState(
          app$(
            curB,
            `insert into public.places (organization_id, name, latitude, longitude, event_exclusion)
             values ($1, 'x', 1, 1, 'memorial')`,
            [orgA],
          ),
        ),
      ).toBe("42501");

      const grants = await admin$<{ auth: boolean; ops: boolean }>(
        `select has_column_privilege('krajozbior_auth', 'places', 'event_exclusion', 'select, insert, update') as auth,
                has_column_privilege('krajozbior_ops', 'places', 'event_exclusion', 'select, insert, update') as ops`,
      );

      expect(grants[0]).toEqual({ auth: false, ops: false });
    });
  });

  // Review A of E6-1a: the states are guarded in the database, on raw statements. A cancellation
  // is final (the owner's decision): `cancelled` is reached only from `announced`, and nothing
  // leaves it.
  describe("states and the start of an announced event (review A)", () => {
    const insertEvent = (
      collectionId: string,
      status: string,
      starts: string,
      ends: string,
      actor: { id: string } | null = curA,
    ) =>
      app$<{ id: string }>(
        actor,
        `insert into public.collection_events
           (collection_id, organization_id, name, starts_at, ends_at, scope, status,
            expected_attendance)
         values ($1, $2, 'Noc Muzeów', now() + $3::interval, now() + $4::interval, 'all_places',
                 $5, case when $5 = 'draft' then null else 'up_to_100' end)
         returning id`,
        [collectionId, orgA, starts, ends, status],
      );
    const update = (eventId: string, set: string) =>
      app$(curA, `update public.collection_events set ${set} where id = $1 returning id`, [
        eventId,
      ]);
    const state = async (work: Promise<unknown>) => {
      const error = await failure(work);

      return `${error.code}/${error.constraint}`;
    };

    it("refuses a new cancelled event and a new announced event that starts in the past", async () => {
      const { collectionId } = await seedCollection(orgA, 2);

      expect(await state(insertEvent(collectionId, "cancelled", "1 day", "26 hours"))).toBe(
        "23514/collection_events_state",
      );
      expect(await state(insertEvent(collectionId, "cancelled", "-2 hours", "1 hour"))).toBe(
        "23514/collection_events_state",
      );
      expect(await state(insertEvent(collectionId, "announced", "-2 hours", "1 hour"))).toBe(
        "23514/collection_events_starts_in_past",
      );
      expect(await state(insertEvent(collectionId, "announced", "-1 second", "2 hours"))).toBe(
        "23514/collection_events_starts_in_past",
      );
    });

    it("refuses a '<' in the name and in the description, in an insert and in an update", async () => {
      const { collectionId } = await seedCollection(orgA, 1);
      const create = (name: string, description: string | null) =>
        app$(
          curA,
          `insert into public.collection_events
             (collection_id, organization_id, name, description, starts_at, ends_at, scope)
           values ($1, $2, $3, $4, now() + interval '1 day', now() + interval '26 hours',
                   'all_places')
           returning id`,
          [collectionId, orgA, name, description],
        );

      expect((await failure(create("Noc <b>Muzeów", null))).constraint).toBe(
        "collection_events_name_check",
      );
      expect((await failure(create("Noc Muzeów", "Opis <script>"))).constraint).toBe(
        "collection_events_description_check",
      );
      expect((await failure(create("Noc Muzeów", "<"))).code).toBe("23514");

      const [created] = await create("Noc Muzeów", "Opis z > i & bez nawiasu otwierającego");

      expect(created).toBeDefined();
      expect(
        (await failure(update(created!.id as string, "description = 'a < b'"))).constraint,
      ).toBe("collection_events_description_check");
      expect(
        (await failure(update(created!.id as string, "name = 'Nowa <nazwa'"))).constraint,
      ).toBe("collection_events_name_check");
    });

    it("lets a draft be created at any time and a future announced event be created", async () => {
      const { collectionId } = await seedCollection(orgA, 2);

      expect(await insertEvent(collectionId, "draft", "-2 days", "-47 hours")).toHaveLength(1);
      expect(await insertEvent(collectionId, "announced", "1 day", "26 hours")).toHaveLength(1);
    });

    it("refuses to announce a draft whose start has passed or moves into the past, and lets a future one through", async () => {
      const { collectionId } = await seedCollection(orgA, 2);
      const [past] = await insertEvent(collectionId, "draft", "-2 hours", "1 hour");
      const [moving] = await insertEvent(collectionId, "draft", "2 days", "50 hours");
      const [future] = await insertEvent(collectionId, "draft", "2 days", "50 hours");
      const announceSet = "status = 'announced', expected_attendance = 'up_to_100'";

      // A started draft is frozen by the time guard, which runs first.
      expect(await state(update(past!.id, announceSet))).toBe("23514/collection_events_started");
      // A not yet started draft announced together with a start in the past: the state guard.
      expect(
        await state(
          update(
            moving!.id,
            `${announceSet}, starts_at = now() - interval '1 hour', ends_at = now() + interval '2 hours'`,
          ),
        ),
      ).toBe("23514/collection_events_starts_in_past");
      expect(await update(future!.id, announceSet)).toHaveLength(1);
    });

    it("does not let the start of an announced event move into the past", async () => {
      const { collectionId } = await seedCollection(orgA, 2);
      const [event] = await insertEvent(collectionId, "announced", "1 day", "26 hours");

      expect(
        await state(
          update(
            event!.id,
            "starts_at = now() - interval '1 hour', ends_at = now() + interval '2 hours'",
          ),
        ),
      ).toBe("23514/collection_events_starts_in_past");
      expect(
        await update(
          event!.id,
          "starts_at = now() + interval '3 days', ends_at = now() + interval '3 days 2 hours'",
        ),
      ).toHaveLength(1);
      // Another field of the event, the start unchanged: still allowed.
      expect(await update(event!.id, "name = 'Inna nazwa'")).toHaveLength(1);
    });

    it("cancels only an announced event", async () => {
      const { collectionId } = await seedCollection(orgA, 2);
      const [draft] = await insertEvent(collectionId, "draft", "1 day", "26 hours");
      const [announced] = await insertEvent(collectionId, "announced", "3 days", "74 hours");

      expect(await state(update(draft!.id, "status = 'cancelled'"))).toBe(
        "23514/collection_events_state",
      );
      expect(
        await update(announced!.id, "status = 'cancelled', version = version + 1"),
      ).toHaveLength(1);
    });

    it("keeps a cancellation final, before and after the start", async () => {
      const { collectionId } = await seedCollection(orgA, 2);
      const [before] = await insertEvent(collectionId, "announced", "1 day", "26 hours");
      const [running] = await insertEvent(collectionId, "announced", "5 days", "126 hours");

      await update(before!.id, "status = 'cancelled'");
      await update(running!.id, "status = 'cancelled'");
      await makeRunning(running!.id);

      for (const id of [before!.id, running!.id]) {
        for (const to of ["announced", "draft"]) {
          const set = `status = '${to}', expected_attendance = 'up_to_100'`;
          const code = (await failure(update(id, set))).code;

          expect(code, `${id} -> ${to}`).toBe("23514");
        }
      }

      // The state error comes first for an event that has not started.
      expect(await state(update(before!.id, "status = 'announced'"))).toBe(
        "23514/collection_events_state",
      );
      expect(await state(update(before!.id, "status = 'draft'"))).toBe(
        "23514/collection_events_state",
      );
    });

    it("does not take an announced event back to a draft, even before the start", async () => {
      const { collectionId } = await seedCollection(orgA, 2);
      const [announced] = await insertEvent(collectionId, "announced", "1 day", "26 hours");

      expect(await state(update(announced!.id, "status = 'draft'"))).toBe(
        "23514/collection_events_state",
      );
      expect(
        await state(update(announced!.id, "status = 'draft', expected_attendance = null")),
      ).toBe("23514/collection_events_state");

      // It can still be edited (the start stays in the future) and cancelled.
      await update(announced!.id, "name = 'Nowa nazwa', version = version + 1");
      await update(announced!.id, "status = 'cancelled'");
    });

    it("freezes a cancelled event and cancels without any other change", async () => {
      const { collectionId } = await seedCollection(orgA, 2);
      const [cancelled] = await insertEvent(collectionId, "announced", "1 day", "26 hours");
      const [moved] = await insertEvent(collectionId, "announced", "2 days", "50 hours");
      const [plain] = await insertEvent(collectionId, "announced", "3 days", "74 hours");

      await update(cancelled!.id, "status = 'cancelled'");

      // A cancelled event is not edited: name, dates, nothing but the technical columns.
      for (const set of [
        "name = 'Inna nazwa'",
        "starts_at = now() - interval '2 days', ends_at = now() - interval '1 day'",
        "ends_at = ends_at + interval '1 hour'",
        "description = 'Nowy opis'",
      ]) {
        expect(await state(update(cancelled!.id, set)), set).toBe("23514/collection_events_state");
      }
      await update(cancelled!.id, "version = version + 1, updated_at = now()");

      // The cancellation itself changes nothing else.
      expect(
        await state(
          update(
            moved!.id,
            "status = 'cancelled', starts_at = now() - interval '2 days', ends_at = now() - interval '1 day'",
          ),
        ),
      ).toBe("23514/collection_events_state");
      expect(await state(update(moved!.id, "status = 'cancelled', name = 'Inna nazwa'"))).toBe(
        "23514/collection_events_state",
      );

      await update(plain!.id, "status = 'cancelled', version = version + 1, updated_at = now()");
    });

    it("refuses a new scope row of a cancelled event that has not started, and lets a row go (E6-1b, V4)", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 3);
      const eventId = await announcedEvent(collectionId, orgA, placeIds.slice(0, 2));

      await update(eventId, "status = 'cancelled'");

      // The same insert that worked for an announced event is refused by the database itself.
      expect(await failure(addScope(eventId, orgA, placeIds.slice(2)))).toMatchObject({
        code: "23514",
        constraint: "collection_event_places_cancelled",
      });
      expect(await scopeCount(eventId)).toBe(2);

      // A delete is not locked: the scope of a cancelled event goes with a cascade.
      await app$(
        curA,
        `delete from public.collection_event_places where event_id = $1 and place_id = $2`,
        [eventId, placeIds[0]],
      );
      expect(await scopeCount(eventId)).toBe(1);
    });
  });

  describe("time (D-E6-4, D-E6-10)", () => {
    it("lets a running announced event only get a later end or be cancelled", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 2);
      const eventId = await announcedEvent(collectionId, orgA, placeIds);

      await makeRunning(eventId);

      const change = (set: string) =>
        app$(curA, `update public.collection_events set ${set} where id = $1 returning id`, [
          eventId,
        ]);

      for (const set of [
        "starts_at = starts_at + interval '5 minutes'",
        "starts_at = starts_at - interval '5 minutes'",
        "ends_at = ends_at - interval '5 minutes'",
        "name = 'Inna nazwa'",
        "description = 'Opis'",
        "scope = 'all_places'",
        "card_category = 'heritage'",
        "expected_attendance = 'over_500'",
        "status = 'draft'",
      ]) {
        expect(await sqlState(change(set)), set).toBe("23514");
      }

      // The version and the date of the change move with every write; a later end is allowed.
      expect(
        await change(
          "ends_at = ends_at + interval '30 minutes', version = version + 1, updated_at = now()",
        ),
      ).toHaveLength(1);
      expect(await change("version = version + 1")).toHaveLength(1);
      expect(await change("status = 'cancelled', version = version + 1")).toHaveLength(1);

      // A cancelled running event stays as it is.
      expect(await sqlState(change("status = 'announced'"))).toBe("23514");
      const refusedDelete = await failure(
        app$(curA, `delete from public.collection_events where id = $1`, [eventId]),
      );

      expect([refusedDelete.code, refusedDelete.constraint]).toEqual([
        "23514",
        "collection_events_not_draft",
      ]);
    });

    it("keeps the length limits when the end moves later, and freezes an ended event", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 1);
      const running = await announcedEvent(collectionId, orgA, placeIds);

      await makeRunning(running);
      expect(
        await sqlState(
          app$(
            curA,
            `update public.collection_events set ends_at = starts_at + interval '15 days' where id = $1`,
            [running],
          ),
        ),
      ).toBe("23514");

      const ended = await newEvent(collectionId, orgA, {
        scope: "all_places",
        status: "announced",
        starts: "3 days",
        ends: "4 days",
      });

      await makeEnded(ended);
      for (const set of [
        "ends_at = ends_at + interval '1 hour'",
        "status = 'cancelled'",
        "version = version + 1",
      ]) {
        expect(
          await sqlState(
            app$(curA, `update public.collection_events set ${set} where id = $1`, [ended]),
          ),
          set,
        ).toBe("23514");
      }
      const refusedEndedDelete = await failure(
        app$(curA, `delete from public.collection_events where id = $1`, [ended]),
      );

      expect([refusedEndedDelete.code, refusedEndedDelete.constraint]).toEqual([
        "23514",
        "collection_events_not_draft",
      ]);
    });

    it("lets a not yet started event change freely, but refuses to delete it (only a draft is deleted)", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 3);
      const eventId = await announcedEvent(collectionId, orgA, placeIds);
      const cancelledId = await announcedEvent(collectionId, orgA, placeIds, {
        starts: "20 days",
        ends: "21 days",
      });

      await app$(
        curA,
        `update public.collection_events set status = 'cancelled', version = version + 1
          where id = $1`,
        [cancelledId],
      );

      expect(
        await app$(
          curA,
          `update public.collection_events
              set name = 'Przesunięte', starts_at = now() + interval '2 days',
                  ends_at = now() + interval '3 days', card_category = 'heritage'
            where id = $1 returning id`,
          [eventId],
        ),
      ).toHaveLength(1);
      const scopeBefore = await scopeCount(eventId);

      // An announced event and a cancelled one, both before the start: the database refuses.
      for (const id of [eventId, cancelledId]) {
        const refused = await failure(
          app$(curA, `delete from public.collection_events where id = $1`, [id]),
        );

        expect([refused.code, refused.constraint], id).toEqual([
          "23514",
          "collection_events_not_draft",
        ]);
        expect(await eventExists(id)).toBe(true);
      }

      expect(await scopeCount(eventId)).toBe(scopeBefore);
      expect(scopeBefore).toBeGreaterThan(0);
    });

    it("deletes a draft with a past date, and a draft collection with such a draft", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 2, false);
      const draft = await newEvent(collectionId, orgA);

      await addScope(draft, orgA, placeIds);
      await makeEnded(draft);
      expect(
        await app$(curA, `delete from public.collection_events where id = $1 returning id`, [
          draft,
        ]),
      ).toHaveLength(1);

      const second = await newEvent(collectionId, orgA);

      await addScope(second, orgA, placeIds);
      await makeEnded(second);
      await app$(curA, `delete from public.collection_places where collection_id = $1`, [
        collectionId,
      ]);
      expect(
        await app$(curA, `delete from public.collections where id = $1 returning id`, [
          collectionId,
        ]),
      ).toHaveLength(1);
      expect(await eventExists(second)).toBe(false);
      expect(await scopeCount(second)).toBe(0);
    });

    it("keeps the scope of a running event, except for a place that left the collection", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 3);
      const eventId = await announcedEvent(collectionId, orgA, placeIds);

      await makeRunning(eventId);

      // A new row, a deleted row of a place still in the collection: refused.
      expect(await sqlState(addScope(eventId, orgA, placeIds.slice(0, 1)))).toBe("23514");
      expect(
        await sqlState(
          app$(
            curA,
            `delete from public.collection_event_places where event_id = $1 and place_id = $2`,
            [eventId, placeIds[0]],
          ),
        ),
      ).toBe("23514");
      expect(
        await sqlState(
          app$(curA, `delete from public.collection_event_places where event_id = $1`, [eventId]),
        ),
      ).toBe("23514");
      expect(await scopeCount(eventId)).toBe(3);

      // The place left the collection: its row may go (D-E6-10 pkt 3b).
      await app$(
        curA,
        `delete from public.collection_places where collection_id = $1 and place_id = $2`,
        [collectionId, placeIds[0]],
      );
      expect(
        await app$(
          curA,
          `delete from public.collection_event_places where event_id = $1 and place_id = $2 returning 1`,
          [eventId, placeIds[0]],
        ),
      ).toHaveLength(1);
    });
  });

  describe("who can delete the rows of a scope", () => {
    it("lets no other organization, no outsider and no guest delete a row, of a draft or an announced event", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 3);
      const draft = await newEvent(collectionId, orgA);
      const announced = await announcedEvent(collectionId, orgA, placeIds, {
        starts: "5 days",
        ends: "122 hours",
      });

      await addScope(draft, orgA, placeIds);

      for (const eventId of [draft, announced]) {
        const before = await scopeCount(eventId);

        expect(before).toBe(3);

        for (const actor of [curB, outsider, explorer, null]) {
          expect(
            await app$(
              actor,
              `delete from public.collection_event_places where event_id = $1 returning 1`,
              [eventId],
            ),
            `${actor?.id ?? "guest"} deleted a row of ${eventId}`,
          ).toHaveLength(0);
        }

        expect(await scopeCount(eventId)).toBe(before);
      }
    });
  });

  describe("no overlap of announced events (D-E6-5)", () => {
    it("refuses an overlapping announced event, also by a raw statement", async () => {
      const { collectionId } = await seedCollection(orgA, 1);
      const first = await newEvent(collectionId, orgA, {
        scope: "all_places",
        status: "announced",
        starts: "1 day",
        ends: "2 days",
      });

      expect(first).toBeDefined();
      expect(
        await sqlState(
          newEvent(collectionId, orgA, {
            scope: "all_places",
            status: "announced",
            starts: "30 hours",
            ends: "3 days",
          }),
        ),
      ).toBe("23P01");
      expect(
        await sqlState(
          newEvent(collectionId, orgA, {
            scope: "all_places",
            status: "announced",
            starts: "12 hours",
            ends: "25 hours",
          }),
        ),
      ).toBe("23P01");

      // A draft overlaps freely; announcing it is refused; so is extending the first into it.
      const draft = await newEvent(collectionId, orgA, {
        scope: "all_places",
        starts: "36 hours",
        ends: "40 hours",
      });

      expect(await sqlState(announce(draft))).toBe("23P01");

      // Neighbours do not overlap (the window is half-open); extending the first into the
      // neighbour is refused; a cancelled or another collection's event does not count.
      await expect(
        newEvent(collectionId, orgA, {
          scope: "all_places",
          status: "announced",
          starts: "2 days",
          ends: "50 hours",
        }),
      ).resolves.toBeDefined();
      expect(
        await sqlState(
          app$(
            curA,
            `update public.collection_events set ends_at = ends_at + interval '1 hour' where id = $1`,
            [first],
          ),
        ),
      ).toBe("23P01");
      await expect(
        newEvent(collectionId, orgA, {
          scope: "all_places",
          status: "announced",
          starts: "4 days",
          ends: "100 hours",
        }),
      ).resolves.toBeDefined();
      await app$(curA, `update public.collection_events set status = 'cancelled' where id = $1`, [
        first,
      ]);
      await expect(
        newEvent(collectionId, orgA, {
          scope: "all_places",
          status: "announced",
          starts: "26 hours",
          ends: "28 hours",
        }),
      ).resolves.toBeDefined();

      const other = await seedCollection(orgA, 1);

      await expect(
        newEvent(other.collectionId, orgA, {
          scope: "all_places",
          status: "announced",
          starts: "26 hours",
          ends: "28 hours",
        }),
      ).resolves.toBeDefined();
    });

    it("lets only one of two parallel transactions announce overlapping events", async () => {
      const { collectionId } = await seedCollection(orgA, 1);
      const a = await newEvent(collectionId, orgA, {
        scope: "all_places",
        starts: "1 day",
        ends: "2 days",
      });
      const b = await newEvent(collectionId, orgA, {
        scope: "all_places",
        starts: "30 hours",
        ends: "3 days",
      });
      const t1 = await openAppTransaction(db.urls.krajozbior_app, curA.id);
      const t2 = await openAppTransaction(db.urls.krajozbior_app, curA.id);
      const announceIn = (tx: AppTransaction, id: string) =>
        tx.query(
          `update public.collection_events set status = 'announced', expected_attendance = 'up_to_100' where id = $1`,
          [id],
        );

      try {
        await announceIn(t1, a);

        const second = failure(announceIn(t2, b));

        await new Promise((resolve) => setTimeout(resolve, 300));
        await commitAndClose(t1);

        expect((await second).code).toBe("23P01");
      } finally {
        await rollbackAndClose(t2);
      }

      const announced = await admin$<{ id: string }>(
        `select id from public.collection_events where collection_id = $1 and status = 'announced'`,
        [collectionId],
      );

      expect(announced.map((row) => row.id)).toEqual([a]);
    });
  });

  describe("places that take no part in an event (D-E6-11)", () => {
    it("refuses a marked place and a place outside the collection, also by a raw statement", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 3);
      const outside = (await seedCollection(orgA, 1)).placeIds[0]!;
      const eventId = await newEvent(collectionId, orgA);

      await setExclusion(placeIds[0]!, "memorial");
      expect(await failure(addScope(eventId, orgA, placeIds.slice(0, 1)))).toMatchObject({
        code: "23514",
        constraint: "collection_event_places_excluded",
      });
      expect(await failure(addScope(eventId, orgA, [outside]))).toMatchObject({
        code: "23514",
        constraint: "collection_event_places_not_in_collection",
      });
      // The statement is whole: one bad place keeps the good ones out too.
      expect(await sqlState(addScope(eventId, orgA, placeIds))).toBe("23514");
      expect(await scopeCount(eventId)).toBe(0);
      await expect(addScope(eventId, orgA, placeIds.slice(1))).resolves.toBeDefined();
      expect(await scopeCount(eventId)).toBe(2);
    });

    it("announces only an event with an unmarked place, in every way of announcing", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 2);

      for (const placeId of placeIds) {
        await setExclusion(placeId, "worship");
      }

      // all_places and nothing but marked places: refused at insert and at the move.
      expect(
        await failure(newEvent(collectionId, orgA, { scope: "all_places", status: "announced" })),
      ).toMatchObject({ code: "23514", constraint: "collection_events_scope_unmarked" });

      const draftAll = await newEvent(collectionId, orgA, { scope: "all_places" });

      expect(await sqlState(announce(draftAll))).toBe("23514");

      await setExclusion(placeIds[1]!, "none");
      expect(await announce(draftAll)).toHaveLength(1);

      // selected_places: an insert as announced is refused whatever the collection holds (N-2) ...
      expect(
        await sqlState(
          newEvent(collectionId, orgA, {
            scope: "selected_places",
            status: "announced",
            starts: "5 days",
            ends: "6 days",
          }),
        ),
      ).toBe("23514");

      // ... the same event as a draft, then a row, then the move, passes.
      const draft = await newEvent(collectionId, orgA, { starts: "5 days", ends: "6 days" });

      expect(await sqlState(announce(draft))).toBe("23514");
      await addScope(draft, orgA, placeIds.slice(1));
      expect(await announce(draft)).toHaveLength(1);
    });

    it("changes the scope of an announced event only to one that keeps an unmarked place", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 2);
      const first = await announcedEvent(collectionId, orgA, placeIds.slice(0, 1));
      const second = await announcedEvent(collectionId, orgA, placeIds.slice(1), {
        starts: "3 days",
        ends: "74 hours",
      });
      const switchScope = (eventId: string, scope: string) =>
        app$(curA, `update public.collection_events set scope = $2 where id = $1 returning id`, [
          eventId,
          scope,
        ]);

      // The place of the first scope is marked after the announcement; the collection still has an
      // unmarked place, so the switch to all_places passes. Back to selected_places the only row of
      // the scope is marked: refused.
      await setExclusion(placeIds[0]!, "military");
      expect(await switchScope(first, "all_places")).toHaveLength(1);
      expect(await sqlState(switchScope(first, "selected_places"))).toBe("23514");

      // With both places marked the second event cannot switch to all_places either.
      await setExclusion(placeIds[1]!, "memorial");
      expect(await sqlState(switchScope(second, "all_places"))).toBe("23514");
    });

    it("lets a running event be extended after all its places were marked, and cancelled", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 2);
      const eventId = await announcedEvent(collectionId, orgA, placeIds);

      await makeRunning(eventId);
      for (const placeId of placeIds) {
        await setExclusion(placeId, "worship");
      }

      expect(
        await app$(
          curA,
          `update public.collection_events set ends_at = ends_at + interval '1 hour', version = version + 1
            where id = $1 returning id`,
          [eventId],
        ),
      ).toHaveLength(1);
      expect(
        await app$(
          curA,
          `update public.collection_events set status = 'cancelled' where id = $1 returning id`,
          [eventId],
        ),
      ).toHaveLength(1);
    });

    it("announces only in a published collection", async () => {
      const { collectionId } = await seedCollection(orgA, 1, false);

      expect(
        await failure(newEvent(collectionId, orgA, { scope: "all_places", status: "announced" })),
      ).toMatchObject({ code: "23514", constraint: "collection_events_collection_unpublished" });

      const draft = await newEvent(collectionId, orgA, { scope: "all_places" });

      expect(await sqlState(announce(draft))).toBe("23514");
      await app$(curA, `update public.collections set status = 'published' where id = $1`, [
        collectionId,
      ]);
      expect(await announce(draft)).toHaveLength(1);
    });
  });

  describe("the scope of an event (D-E6-12)", () => {
    it("keeps the last unmarked place of an announced event, in one statement or many", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 3);
      const eventId = await announcedEvent(collectionId, orgA, placeIds.slice(0, 2));

      // One of two: allowed; the last one: refused; all at once: refused, the scope stays.
      expect(
        await app$(
          curA,
          `delete from public.collection_event_places where event_id = $1 and place_id = $2 returning 1`,
          [eventId, placeIds[0]],
        ),
      ).toHaveLength(1);
      expect(
        await failure(
          app$(
            curA,
            `delete from public.collection_event_places where event_id = $1 and place_id = $2`,
            [eventId, placeIds[1]],
          ),
        ),
      ).toMatchObject({ code: "23514", constraint: "collection_event_places_unmarked" });
      expect(await scopeCount(eventId)).toBe(1);

      // A marked row in the scope (marked after the announcement) does not count as a place.
      await addScope(eventId, orgA, [placeIds[2]!]);
      await setExclusion(placeIds[2]!, "worship");
      await setExclusion(placeIds[1]!, "none");
      expect(
        await sqlState(
          app$(
            curA,
            `delete from public.collection_event_places where event_id = $1 and place_id = $2`,
            [eventId, placeIds[1]],
          ),
        ),
      ).toBe("23514");
      // Removing the marked row checks nothing: an unmarked place stays anyway.
      expect(
        await app$(
          curA,
          `delete from public.collection_event_places where event_id = $1 and place_id = $2 returning 1`,
          [eventId, placeIds[2]],
        ),
      ).toHaveLength(1);

      // A draft may be emptied.
      const draft = await newEvent(collectionId, orgA, { starts: "6 days", ends: "7 days" });

      await addScope(draft, orgA, placeIds.slice(0, 2));
      expect(
        await app$(
          curA,
          `delete from public.collection_event_places where event_id = $1 returning 1`,
          [draft],
        ),
      ).toHaveLength(2);
    });

    it("takes 500 places in one statement and refuses the 501st, also raw", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 520);
      const eventId = await newEvent(collectionId, orgA);

      await addScope(eventId, orgA, placeIds.slice(0, 500));
      expect(await scopeCount(eventId)).toBe(500);
      expect(await failure(addScope(eventId, orgA, [placeIds[500]!]))).toMatchObject({
        code: "23514",
        constraint: "collection_event_places_limit",
      });
      expect(await scopeCount(eventId)).toBe(500);

      const second = await newEvent(collectionId, orgA, { starts: "4 days", ends: "5 days" });

      expect(await failure(addScope(second, orgA, placeIds.slice(0, 501)))).toMatchObject({
        code: "23514",
        constraint: "collection_event_places_limit",
      });
      expect(await scopeCount(second)).toBe(0);
    });

    // The use case replaces the scope with one statement: a delete part and an insert part plus a
    // bump of `version` (D-E6-12 pkt 4). The check counts the final state of the statement.
    const replaceScope = (
      tx: AppTransaction,
      eventId: string,
      remove: readonly string[],
      add: readonly string[],
    ) =>
      tx.query(
        `with removed as (
           delete from public.collection_event_places
            where event_id = $1 and place_id = any($2::uuid[]) returning 1
         ), added as (
           insert into public.collection_event_places (event_id, place_id, organization_id)
           select $1, p, $3 from unnest($4::uuid[]) as p returning 1
         )
         update public.collection_events set version = version + 1, updated_at = now()
          where id = $1 returning version`,
        [eventId, remove, orgA, add],
      );

    for (const size of [450, 500]) {
      it(`replaces ${size} places with ${size} completely different ones in one statement of an announced event`, async () => {
        const { collectionId, placeIds } = await seedCollection(orgA, size * 2);
        const first = placeIds.slice(0, size);
        const next = placeIds.slice(size);
        const eventId = await announcedEvent(collectionId, orgA, first);

        expect(await scopeCount(eventId)).toBe(size);

        const tx = await openAppTransaction(db.urls.krajozbior_app, curA.id);
        const started = performance.now();

        try {
          await replaceScope(tx, eventId, first, next);
          const elapsed = performance.now() - started;

          await commitAndClose(tx);
          // The goal is about one second; it is measured in CI and written to the run of the task.
          // The limit below only guards against a regression such as a check per row.
          console.info(`[E6-1a] replace ${size} -> ${size}: ${Math.round(elapsed)} ms`);
          expect(elapsed).toBeLessThan(SCOPE_REPLACE_GUARD_MS);
        } catch (error) {
          await rollbackAndClose(tx);
          throw error;
        }

        const stored = await admin$<{ place_id: string }>(
          `select place_id from public.collection_event_places where event_id = $1`,
          [eventId],
        );

        expect(stored.map((row) => row.place_id).sort()).toEqual([...next].sort());
      });
    }

    it("refuses the same replacement in two statements, in either order", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 900);
      const first = placeIds.slice(0, 450);
      const next = placeIds.slice(450);
      const eventId = await announcedEvent(collectionId, orgA, first);
      const tx = await openAppTransaction(db.urls.krajozbior_app, curA.id);

      try {
        // Delete first: the guard of the last unmarked place refuses (announced, not started).
        expect(
          await failure(
            tx.query(`delete from public.collection_event_places where event_id = $1`, [eventId]),
          ),
        ).toMatchObject({ constraint: "collection_event_places_unmarked" });
      } finally {
        await rollbackAndClose(tx);
      }

      const tx2 = await openAppTransaction(db.urls.krajozbior_app, curA.id);

      try {
        // Insert first: 900 rows exceed the limit.
        expect(
          await failure(
            tx2.query(
              `insert into public.collection_event_places (event_id, place_id, organization_id)
               select $1, p, $2 from unnest($3::uuid[]) as p`,
              [eventId, orgA, next],
            ),
          ),
        ).toMatchObject({ constraint: "collection_event_places_limit" });
      } finally {
        await rollbackAndClose(tx2);
      }
      expect(await scopeCount(eventId)).toBe(450);
    });

    it("refuses to empty the scope of an announced event with one statement, and leaves it as it was", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 4);
      const eventId = await announcedEvent(collectionId, orgA, placeIds);

      expect(
        await failure(
          app$(curA, `delete from public.collection_event_places where event_id = $1`, [eventId]),
        ),
      ).toMatchObject({ code: "23514", constraint: "collection_event_places_unmarked" });
      expect(await scopeCount(eventId)).toBe(4);
    });

    it("stops a second writer at 499 rows: one of two parallel transactions wins, 500 rows remain", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 502);
      const eventId = await newEvent(collectionId, orgA);

      await addScope(eventId, orgA, placeIds.slice(0, 499));

      const t1 = await openAppTransaction(db.urls.krajozbior_app, curA.id);
      const t2 = await openAppTransaction(db.urls.krajozbior_app, curA.id);
      const insertOne = (tx: AppTransaction, placeId: string) =>
        tx.query(
          `insert into public.collection_event_places (event_id, place_id, organization_id)
           values ($1, $2, $3)`,
          [eventId, placeId, orgA],
        );

      try {
        await insertOne(t1, placeIds[499]!);

        const second = failure(insertOne(t2, placeIds[500]!));

        await new Promise((resolve) => setTimeout(resolve, 300));
        await commitAndClose(t1);

        expect(await second).toMatchObject({
          code: "23514",
          constraint: "collection_event_places_limit",
        });
      } finally {
        await rollbackAndClose(t2);
      }
      expect(await scopeCount(eventId)).toBe(500);
    });

    it("does not deadlock when the event is deleted between two parallel inserts at 499 rows", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 502);
      const eventId = await newEvent(collectionId, orgA);

      await addScope(eventId, orgA, placeIds.slice(0, 499));

      const t1 = await openAppTransaction(db.urls.krajozbior_app, curA.id);
      const t2 = await openAppTransaction(db.urls.krajozbior_app, curA.id);
      const t3 = await openAppTransaction(db.urls.krajozbior_app, curA.id);
      const insertOne = (tx: AppTransaction, placeId: string) =>
        tx.query(
          `insert into public.collection_event_places (event_id, place_id, organization_id)
           values ($1, $2, $3)`,
          [eventId, placeId, orgA],
        );
      const wait = () => new Promise((resolve) => setTimeout(resolve, 300));

      try {
        await insertOne(t1, placeIds[499]!);

        const second = failure(insertOne(t2, placeIds[500]!));

        await wait();

        const removal = t3.query(`delete from public.collection_events where id = $1`, [eventId]);

        await wait();
        await commitAndClose(t1);

        const error = await second;

        expect(error.code).toBe("23514");
        await rollbackAndClose(t2);
        await removal;
        await commitAndClose(t3);
      } catch (error) {
        await rollbackAndClose(t2);
        await rollbackAndClose(t3);
        throw error;
      }

      expect(await eventExists(eventId)).toBe(false);
      expect(await scopeCount(eventId)).toBe(0);
    });

    it("does not deadlock two parallel cascades that touch the same events (M1)", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 40);
      const events: string[] = [];

      for (let i = 0; i < 4; i += 1) {
        const eventId = await newEvent(collectionId, orgA, {
          starts: `${10 + i * 3} days`,
          ends: `${10 + i * 3} days 2 hours`,
        });

        await addScope(eventId, orgA, placeIds);
        events.push(eventId);
      }

      // Detach the places (a place in a collection cannot be deleted), then delete pairs of places
      // at the same time: every cascade touches the scope rows of all four events.
      await app$(curA, `delete from public.collection_places where collection_id = $1`, [
        collectionId,
      ]);

      for (let round = 0; round < 15; round += 1) {
        const pair = [placeIds[round * 2]!, placeIds[round * 2 + 1]!];
        const results = await Promise.allSettled(
          pair.map((placeId) =>
            app$(curA, `delete from public.places where id = $1 returning id`, [placeId]),
          ),
        );

        for (const result of results) {
          expect(result.status, JSON.stringify(result)).toBe("fulfilled");
        }
      }

      for (const eventId of events) {
        expect(await scopeCount(eventId)).toBe(40 - 30);
      }
    });
  });

  describe("cascades (D-E6-10)", () => {
    it("lets the removal of a place take its row from announced, running and ended events", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 6);
      const scope = placeIds.slice(0, 3);
      const upcoming = await announcedEvent(collectionId, orgA, scope);
      const running = await announcedEvent(collectionId, orgA, scope, {
        starts: "3 days",
        ends: "74 hours",
      });
      const ended = await announcedEvent(collectionId, orgA, scope, {
        starts: "6 days",
        ends: "7 days",
      });

      await moveWindow(running, "-2 hours", "-1 hour");
      await moveWindow(ended, "-5 days", "-4 days");

      // A catalog load that drops a place from the file: the link first, then the place (what the
      // loader does as `krajozbior_app` in the context of the curator).
      const placeId = placeIds[0]!;

      await app$(
        curA,
        `delete from public.collection_places where collection_id = $1 and place_id = $2`,
        [collectionId, placeId],
      );
      expect(
        await app$(curA, `delete from public.places where id = $1 returning id`, [placeId]),
      ).toHaveLength(1);

      for (const eventId of [upcoming, running, ended]) {
        expect(await scopeCount(eventId)).toBe(2);
      }
    });

    it("removes the scope rows of an event when the event goes, and of every event when a draft collection goes", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 3, false);
      const eventId = await newEvent(collectionId, orgA);

      await addScope(eventId, orgA, placeIds);
      expect(
        await app$(curA, `delete from public.collection_events where id = $1 returning id`, [
          eventId,
        ]),
      ).toHaveLength(1);
      expect(await scopeCount(eventId)).toBe(0);

      const again = await newEvent(collectionId, orgA);
      const asAnnounced = await seedCollection(orgA, 2);
      const keeper = await announcedEvent(asAnnounced.collectionId, orgA, asAnnounced.placeIds);

      await addScope(again, orgA, placeIds);
      await app$(curA, `delete from public.collection_places where collection_id = $1`, [
        collectionId,
      ]);
      expect(
        await app$(curA, `delete from public.collections where id = $1 returning id`, [
          collectionId,
        ]),
      ).toHaveLength(1);
      expect(await eventExists(again)).toBe(false);
      expect(await scopeCount(again)).toBe(0);
      // Another collection is not touched.
      expect(await eventExists(keeper)).toBe(true);
      expect(await scopeCount(keeper)).toBe(2);
    });

    it("sees the row of the event in a cascade that leaves the event in place (M3)", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 3);
      const eventId = await announcedEvent(collectionId, orgA, placeIds);

      await app$(
        curA,
        `delete from public.collection_places where collection_id = $1 and place_id = $2`,
        [collectionId, placeIds[0]],
      );

      // A place is deleted and its scope row goes with it, in a transaction that stays open. The
      // statement trigger of the cascade must have found and locked the row of the event as the
      // role of the statement: another session cannot lock that row (a blind trigger would not
      // have locked it).
      const tx = await openAppTransaction(db.urls.krajozbior_app, curA.id);

      try {
        expect(
          await tx.query(`delete from public.places where id = $1 returning id`, [placeIds[0]]),
        ).toHaveLength(1);

        await expect(
          withClient(db.adminUrl, (client) =>
            client.query(
              `select 1 from public.collection_events where id = $1 for no key update nowait`,
              [eventId],
            ),
          ),
        ).rejects.toMatchObject({ code: "55P03" });
      } finally {
        await rollbackAndClose(tx);
      }
      expect(await scopeCount(eventId)).toBe(3);
    });
  });

  describe("an event that cannot be seen by the writer", () => {
    it("refuses an insert when the user changes in the same statement (L1)", async () => {
      const { collectionId, placeIds } = await seedCollection(orgA, 2);
      const eventId = await newEvent(collectionId, orgA);

      // One row, so that the policy and the row triggers see the writer and only the trigger at
      // the end of the statement sees the other user.
      expect(
        await failure(
          app$(
            curA,
            `with ins as (
               insert into public.collection_event_places (event_id, place_id, organization_id)
               select $1, p, $2 from unnest($3::uuid[]) as p returning event_id
             )
             select set_config('app.user_id', $4, true) from ins`,
            [eventId, orgA, placeIds.slice(0, 1), curB.id],
          ),
        ),
      ).toMatchObject({ code: "42501", constraint: "collection_event_places_scope_hidden" });
      expect(await scopeCount(eventId)).toBe(0);
    });

    it("lets the trick pass on a delete only when the event is hidden from the new user, and refuses it otherwise", async () => {
      // One row of scope: the statement deletes it, and the user changes after it was returned.
      const { collectionId, placeIds } = await seedCollection(orgA, 1);
      const eventId = await announcedEvent(collectionId, orgA, placeIds);
      const emptyAndSwitch = (user: string) =>
        app$(
          curA,
          `with d as (delete from public.collection_event_places where event_id = $1 returning 1)
           select set_config('app.user_id', $2, true) from d`,
          [eventId, user],
        );

      // The event is public (announced, published collection): the other user sees it but may not
      // lock it, so the guard refuses instead of skipping it (M2).
      expect(await sqlState(emptyAndSwitch(curB.id))).toBe("42501");
      expect(await scopeCount(eventId)).toBe(1);

      // Hidden from the other user (the collection is withdrawn): the trick passes. D-E6-12 pkt 1
      // accepts it knowingly (the guard protects from a mistake, it is not a security boundary);
      // this test fixes the behaviour so that a change is a decision, not an accident.
      await app$(curA, `update public.collections set status = 'draft' where id = $1`, [
        collectionId,
      ]);
      expect(await emptyAndSwitch(curB.id)).toHaveLength(1);
      expect(await scopeCount(eventId)).toBe(0);
    });
  });

  // The last test: it takes the tables away and brings them back.
  describe("migration", () => {
    it("reverts and applies again, and the rules work after the round trip", async () => {
      const owner = await MikroORM.init(createOrmConfig(db.urls.krajozbior_owner));
      const tables = async () =>
        (
          await admin$<{ n: number }>(
            `select count(*)::int as n from pg_class
              where relname in ('collection_events', 'collection_event_places')`,
          )
        )[0]!.n;
      const column = async () =>
        (
          await admin$<{ n: number }>(
            `select count(*)::int as n from information_schema.columns
              where table_name = 'places' and column_name = 'event_exclusion'`,
          )
        )[0]!.n;

      try {
        // Back to the migration just before the events (not a fixed name: a newer migration
        // lands after this one and the name below never goes stale).
        await owner.migrator.down({ to: migrationBeforeEvents() });
        expect(await tables()).toBe(0);
        expect(await column()).toBe(0);

        await owner.migrator.up();
        expect(await tables()).toBe(2);
        expect(await column()).toBe(1);

        // The triggers came back: 501 rows are refused again.
        const { collectionId, placeIds } = await seedCollection(orgA, 501);
        const eventId = await newEvent(collectionId, orgA);

        expect(await failure(addScope(eventId, orgA, placeIds))).toMatchObject({
          constraint: "collection_event_places_limit",
        });
      } finally {
        await owner.close(true);
      }
    });
  });
});
