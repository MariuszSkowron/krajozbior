import { randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createOrmConfig } from "@/lib/db/config";
import { runInUserContext } from "@/lib/db/user-context";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";
import { findRowLevelSecurityGaps } from "../support/rls-guard";

// `places.description_added_at` (docs#129): the day a place got its first description with sources.
// The migration fills it for the places described before, and a trigger keeps it afterwards. The
// application role reads it and never writes it (docs/data-isolation.md, `places`).

const BEFORE = "Migration20261223120000_place_description_references";
const EARLIER = "2026-12-01 10:00:00+00";
const SOURCES = JSON.stringify([{ text: "Strona gminy", url: "https://example.org/historia" }]);

let db: ScratchDatabase;
let app: MikroORM;

const curator = { id: randomUUID(), email: "cur@example.com" };
let org = "";

// Places written before the migration. `described` and `closedOnce` are in no collection, so the
// SELECT policy of krajozbior_owner, who runs the migration, does not show them; nor `inDraft`.
const old = { described: "", inDraft: "", published: "", plain: "", closedOnce: "" };

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

const as = (sql: string, params: unknown[] = []) =>
  runInUserContext(app.em, curator, ({ em }) => em.execute<Record<string, unknown>[]>(sql, params));

type State = { addedAt: string | null; updatedAt: string; version: number };

const stateOf = async (placeId: string) =>
  (
    await admin$<State>(
      `select description_added_at::text as "addedAt", updated_at::text as "updatedAt", version
         from public.places where id = $1`,
      [placeId],
    )
  )[0]!;

const insertPlace = async (sources: string) =>
  (
    await admin$<{ id: string }>(
      `insert into public.places
         (organization_id, name, latitude, longitude, description_references, updated_at)
       values ($1, 'Zamek', 54.1, 18.7, $2::jsonb, $3) returning id`,
      [org, sources, EARLIER],
    )
  )[0]!.id;

const setSources = (placeId: string, sources: string) =>
  admin$(`update public.places set description_references = $2::jsonb where id = $1`, [
    placeId,
    sources,
  ]);

const putInCollection = async (placeId: string, status: "draft" | "published") => {
  const [{ id }] = await admin$<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, region)
     values ($1, $2, 'Kolekcja', 'pomorskie') returning id`,
    [`kolekcja-${status}`, org],
  );

  await admin$(
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     values ($1, $2, $3, 1)`,
    [id, placeId, org],
  );
  await admin$(`update public.collections set status = $2 where id = $1`, [id, status]);
};

// Everything that decides who reads and writes `places`, and what a migration could leave behind.
const accessOfPlaces = async () => ({
  policies: await admin$(
    `select policyname, permissive, roles::text, cmd, qual, with_check
       from pg_policies where schemaname = 'public' and tablename = 'places' order by policyname`,
  ),
  rowSecurity: await admin$(
    `select relrowsecurity as enabled, relforcerowsecurity as forced
       from pg_class where oid = 'public.places'::regclass`,
  ),
});

let accessBefore: Awaited<ReturnType<typeof accessOfPlaces>>;

const withOwner = async (work: (owner: MikroORM) => Promise<void>) => {
  const owner = await MikroORM.init(createOrmConfig(db.urls.krajozbior_owner));

  try {
    await work(owner);
  } finally {
    await owner.close(true);
  }
};

describe("the date of the first description with sources", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_description_added_at");
    await db.migrate();
    await withOwner(async (owner) => {
      await owner.migrator.down({ to: BEFORE });
    });

    await admin$(`insert into auth.users (id, name, email) values ($1, 'cur', $2)`, [
      curator.id,
      curator.email,
    ]);
    [{ id: org }] = await admin$<{ id: string }>(
      `insert into public.organizations (name, slug, kind)
       values ('Gmina A', 'gmina-a', 'municipality') returning id`,
    );
    await admin$(
      `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
      [org, curator.id],
    );

    accessBefore = await accessOfPlaces();
    old.described = await insertPlace(SOURCES);
    old.inDraft = await insertPlace(SOURCES);
    await putInCollection(old.inDraft, "draft");
    old.published = await insertPlace(SOURCES);
    await putInCollection(old.published, "published");
    old.plain = await insertPlace("[]");
    old.closedOnce = await insertPlace(SOURCES);
    // A closure that has already ended: an update of such a row must still pass.
    await admin$(`alter table public.places disable trigger places_unavailability`);
    await admin$(
      `update public.places
          set unavailable_until = current_date - 30, unavailable_reason = 'works',
              unavailable_message = 'Trwa remont dachu wieży.'
        where id = $1`,
      [old.closedOnce],
    );
    await admin$(`alter table public.places enable trigger places_unavailability`);

    await db.migrate();
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("fills the date of the places described before with their last change", async () => {
    for (const placeId of [old.described, old.inDraft, old.published, old.closedOnce]) {
      const state = await stateOf(placeId);

      expect(state.addedAt).toBe(state.updatedAt);
    }
    expect((await stateOf(old.plain)).addedAt).toBeNull();
  });

  it("changes neither the version nor the time of the last change while filling", async () => {
    const [{ earlier }] = await admin$<{ earlier: string }>(
      `select $1::timestamptz::text as earlier`,
      [EARLIER],
    );

    for (const placeId of Object.values(old)) {
      expect(await stateOf(placeId)).toMatchObject({ updatedAt: earlier, version: 1 });
    }
  });

  it("leaves row security of the table enabled and forced", async () => {
    expect(
      await withClient(db.adminUrl, (client) =>
        findRowLevelSecurityGaps(client, ["public.places"]),
      ),
    ).toEqual([]);
  });

  it("leaves the policies as they were and nothing of the filling behind", async () => {
    expect(accessBefore.policies.length).toBeGreaterThan(0);
    expect(accessBefore.rowSecurity).toEqual([{ enabled: true, forced: true }]);
    expect(await accessOfPlaces()).toEqual(accessBefore);
    expect(
      await admin$(
        `select tgname as name from pg_trigger where tgname like '%backfill%'
         union all
         select proname from pg_proc where proname like '%backfill%'`,
      ),
    ).toEqual([]);
  });

  it("leaves the owner of the tables unable to change a place", async () => {
    const { rowCount } = await withClient(db.urls.krajozbior_owner, (client) =>
      client.query(`update public.places set description_references = '[]'::jsonb`),
    );

    expect(rowCount).toBe(0);
  });

  it("dates a new place only when it has sources", async () => {
    expect((await stateOf(await insertPlace(SOURCES))).addedAt).not.toBeNull();
    expect((await stateOf(await insertPlace("[]"))).addedAt).toBeNull();
  });

  it("dates a place at its first sources and keeps the date for good", async () => {
    const placeId = await insertPlace("[]");

    await admin$(`update public.places set description = 'Opis.' where id = $1`, [placeId]);
    expect((await stateOf(placeId)).addedAt).toBeNull();

    await setSources(placeId, SOURCES);
    const { addedAt } = await stateOf(placeId);

    expect(addedAt).not.toBeNull();

    await admin$(
      `update public.places set address = 'Rynek 1', description = 'Inny opis.' where id = $1`,
      [placeId],
    );
    await setSources(placeId, JSON.stringify([{ text: "Inne źródło" }]));
    await setSources(placeId, "[]");
    expect((await stateOf(placeId)).addedAt).toBe(addedAt);

    await setSources(placeId, SOURCES);
    expect((await stateOf(placeId)).addedAt).toBe(addedAt);
  });

  it("ignores a date written by hand, also by the superuser", async () => {
    const dated = await insertPlace(SOURCES);
    const undated = await insertPlace("[]");
    const { addedAt } = await stateOf(dated);

    await admin$(
      `update public.places set description_added_at = '2000-01-01' where id = any($1::uuid[])`,
      [[dated, undated]],
    );

    expect((await stateOf(dated)).addedAt).toBe(addedAt);
    expect((await stateOf(undated)).addedAt).toBeNull();
  });

  it("refuses the application, operations and sign-in roles a write of the date", async () => {
    const placeId = await insertPlace("[]");
    const privileges = await admin$(
      `select role,
              has_column_privilege(role, 'places', 'description_added_at', 'select') as "select",
              has_column_privilege(role, 'places', 'description_added_at', 'insert') as "insert",
              has_column_privilege(role, 'places', 'description_added_at', 'update') as "update"
         from unnest(array['krajozbior_app', 'krajozbior_ops', 'krajozbior_auth']) as role
        order by role`,
    );
    const none = { select: false, insert: false, update: false };

    expect(privileges).toEqual([
      { role: "krajozbior_app", ...none, select: true },
      { role: "krajozbior_auth", ...none },
      { role: "krajozbior_ops", ...none },
    ]);
    await expect(
      as(`update public.places set description_added_at = now() where id = ?`, [placeId]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      as(
        `insert into public.places (organization_id, name, latitude, longitude, description_added_at)
         values (?, 'Zamek', 54.1, 18.7, now())`,
        [org],
      ),
    ).rejects.toThrow(/permission denied/);

    // The curator still writes the sources, and the trigger dates the place for them.
    await as(`update public.places set description_references = ?::jsonb where id = ?`, [
      SOURCES,
      placeId,
    ]);
    expect((await stateOf(placeId)).addedAt).not.toBeNull();
  });

  // Last: it takes the column away and puts it back.
  it("reverts the migration and applies it again", async () => {
    const objects = async () =>
      (
        await admin$<{ columns: number; fn: string | null; triggers: number }>(
          `select (select count(*)::int from information_schema.columns
                    where table_schema = 'public' and table_name = 'places'
                      and column_name = 'description_added_at') as columns,
                  to_regprocedure('public.places_description_added_at()')::text as fn,
                  (select count(*)::int from pg_trigger
                    where tgrelid = 'public.places'::regclass
                      and tgname = 'places_description_added_at') as triggers`,
        )
      )[0]!;
    const applied = { columns: 1, fn: "places_description_added_at()", triggers: 1 };

    await withOwner(async (owner) => {
      expect(await objects()).toEqual(applied);

      await owner.migrator.down({ to: BEFORE });
      expect(await objects()).toEqual({ columns: 0, fn: null, triggers: 0 });

      await owner.migrator.up();
      expect(await objects()).toEqual(applied);
    });

    // Applied again, it dates the described places from their last change once more.
    const state = await stateOf(old.inDraft);

    expect(state.addedAt).toBe(state.updatedAt);
  });
});
