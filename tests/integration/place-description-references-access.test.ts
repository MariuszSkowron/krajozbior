import { randomUUID } from "node:crypto";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { addPlace, updatePlace } from "@/features/catalog/application/curator-places";
import { getPublishedPlace } from "@/features/catalog/application/public-catalog";
import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";
import { findApplicationRoleGaps, findRowLevelSecurityGaps } from "../support/rls-guard";

// The sources of the description of a place (`places.description_references`, D-79) on the real
// database as krajozbior_app: who reads and writes them (docs/data-isolation.md, `places`), what
// the database refuses, and the migration both ways.

let db: ScratchDatabase;
let app: MikroORM;
let deps: CatalogDeps;

const user = (name: string) => ({
  id: randomUUID(),
  email: `${name}@example.com`,
  role: "user" as const,
});
const curA = user("cur-a");
const curB = user("cur-b");
const explorer = user("explorer");

let orgA = "";
let orgB = "";
let counter = 0;

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

const as = (actor: { id: string }, sql: string, params: unknown[] = []) =>
  runInUserContext(app.em, actor, ({ em }) => em.execute<Record<string, unknown>[]>(sql, params));
const asGuest = (sql: string, params: unknown[] = []) =>
  runInGuestContext(app.em, ({ em }) => em.execute<Record<string, unknown>[]>(sql, params));

const page = { text: "Strona gminy", url: "https://example.org/historia", lang: "de" as const };
const book = { text: "J. Kowalski, Dzieje Przykładowa, 1998, s. 45" };
const references = [page, book];

const stored = async (placeId: string) =>
  (
    await admin$<{ description_references: unknown }>(
      `select description_references from public.places where id = $1`,
      [placeId],
    )
  )[0]!.description_references;

// A place of organization A with the two sources, made the way the loader makes it, in a draft
// collection (published afterwards when asked).
async function newPlace(published: boolean): Promise<string> {
  const [{ id: collectionId }] = await admin$<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, region, status)
     values ($1, $2, 'Kolekcja', 'pomorskie', 'draft') returning id`,
    [`zrodla-${(counter += 1)}`, orgA],
  );
  const added = await addPlace(
    curA,
    collectionId,
    { name: "Zamek", description: "Opis.", latitude: 54.1, longitude: 18.7 },
    deps,
    { references },
  );

  if (added.status !== "ok") {
    throw new Error(`addPlace answered ${added.status}`);
  }

  if (published) {
    await admin$(`update public.collections set status = 'published' where id = $1`, [
      collectionId,
    ]);
  }

  return added.value.placeId;
}

describe("sources of the description of a place", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_description_references");
    await db.migrate();

    for (const { id, email } of [curA, curB, explorer]) {
      await admin$(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
        id,
        email.split("@")[0],
        email,
      ]);
    }

    const org = async (name: string, slugValue: string, member: { id: string }) => {
      const [{ id }] = await admin$<{ id: string }>(
        `insert into public.organizations (name, slug, kind) values ($1, $2, 'municipality') returning id`,
        [name, slugValue],
      );

      await admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [id, member.id],
      );

      return id;
    };

    orgA = await org("Gmina A", "gmina-a", curA);
    orgB = await org("Gmina B", "gmina-b", curB);

    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
    deps = {
      withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
      withGuestContext: (work) => runInGuestContext(app.em, work),
      limiter: { reserve: async () => ({ allowed: true }) },
      repository: postgresCatalogRepository,
      random: () => 0,
    };
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  it("keeps row security of the table and a safe app role", async () => {
    const gaps = await withClient(db.adminUrl, async (client) => [
      ...(await findRowLevelSecurityGaps(client, ["public.places"])),
      ...(await findApplicationRoleGaps(client)),
    ]);

    expect(gaps).toEqual([]);
  });

  it("gives only krajozbior_app insert and update of the column", async () => {
    const [privileges] = await admin$<Record<string, boolean>>(
      `select
         has_column_privilege('krajozbior_app', 'places', 'description_references', 'insert') as app_insert,
         has_column_privilege('krajozbior_app', 'places', 'description_references', 'update') as app_update,
         has_column_privilege('krajozbior_auth', 'places', 'description_references', 'select, insert, update') as auth_any,
         has_column_privilege('krajozbior_ops', 'places', 'description_references', 'select, insert, update') as ops_any`,
    );

    expect(privileges).toEqual({
      app_insert: true,
      app_update: true,
      auth_any: false,
      ops_any: false,
    });
  });

  it("stores the list of the loader in order and gives it to a guest of a public place", async () => {
    const placeId = await newPlace(true);

    expect(await stored(placeId)).toEqual(references);

    const published = await getPublishedPlace(placeId, deps);

    expect(published).toMatchObject({
      status: "ok",
      value: { descriptionReferences: references },
    });
  });

  it("shows the sources of a draft place to nobody outside the organization", async () => {
    const placeId = await newPlace(false);
    const read = `select description_references from public.places where id = ?`;

    expect(await asGuest(read, [placeId])).toEqual([]);
    expect(await as(explorer, read, [placeId])).toEqual([]);
    expect(await as(curB, read, [placeId])).toEqual([]);
    expect(await as(curA, read, [placeId])).toHaveLength(1);
    expect(await getPublishedPlace(placeId, deps)).toEqual({ status: "not_found" });
  });

  it("lets no guest, explorer or other organization change the sources", async () => {
    const placeId = await newPlace(true);
    const body = { version: 1, removedDescriptionReferences: [0] };
    const change = `update public.places set description_references = '[]'::jsonb where id = ? returning 1`;

    expect(await updatePlace(null, placeId, body, deps)).toEqual({ status: "unauthenticated" });
    expect(await updatePlace(explorer, placeId, body, deps)).toEqual({ status: "forbidden" });
    expect(await updatePlace(curB, placeId, body, deps)).toEqual({ status: "not_found" });
    // The same without the use case: the policy of the table alone.
    await expect(asGuest(change, [placeId])).rejects.toThrow(/read-only|permission denied/);
    expect(await as(explorer, change, [placeId])).toEqual([]);
    expect(await as(curB, change, [placeId])).toEqual([]);
    await expect(
      as(
        curB,
        `insert into public.places (organization_id, name, latitude, longitude, description_references)
         values (?, 'Obce', 54.1, 18.7, '[{"text":"x"}]'::jsonb)`,
        [orgA],
      ),
    ).rejects.toThrow(/row-level security/);
    expect(await stored(placeId)).toEqual(references);
    expect(orgB).not.toBe(orgA);
  });

  it("removes for a member only the positions of the version the curator saw", async () => {
    const placeId = await newPlace(true);

    expect(
      await updatePlace(curA, placeId, { version: 1, descriptionReferences: [] }, deps),
    ).toMatchObject({ status: "ok", value: { descriptionReferences: references } });
    expect(
      await updatePlace(curA, placeId, { version: 2, removedDescriptionReferences: [2] }, deps),
    ).toEqual({ status: "invalid", errors: ["removedDescriptionReferences"] });
    expect(
      await updatePlace(curA, placeId, { version: 1, removedDescriptionReferences: [0] }, deps),
    ).toEqual({ status: "conflict", reason: "stale_version" });
    expect(await stored(placeId)).toEqual(references);
    expect(
      await updatePlace(curA, placeId, { version: 2, removedDescriptionReferences: [0] }, deps),
    ).toMatchObject({ status: "ok", value: { descriptionReferences: [book] } });
    expect(await stored(placeId)).toEqual([book]);
  });

  it("refuses in the database what is not a list of at most 10 sources with https addresses", async () => {
    const placeId = await newPlace(false);
    const write = (value: string) =>
      as(curA, `update public.places set description_references = ?::jsonb where id = ?`, [
        value,
        placeId,
      ]);
    const many = (count: number) =>
      JSON.stringify(Array.from({ length: count }, (_, index) => ({ text: `Ź ${index}` })));

    for (const value of [
      '{"text":"x"}',
      '"x"',
      "null",
      "[1]",
      '[["x"]]',
      "[{}]",
      '[{"text":1}]',
      '[{"text":["x"]}]',
      '[{"text":"x","url":"http://example.org"}]',
      '[{"text":"x","url":"javascript:alert(1)"}]',
      '[{"text":"x","url":"HTTPS://example.org"}]',
      '[{"text":"x","url":" https://example.org"}]',
      '[{"text":"x","url":null}]',
      '[{"text":"x","url":["https://example.org"]}]',
      '[{"text":"dobre"},{"text":"x","url":"http://example.org"}]',
      many(11),
    ]) {
      await expect(write(value), value).rejects.toThrow(/description_references_check/);
    }

    await write(many(10));
    await write("[]");
    await write(JSON.stringify(references));
  });

  it("reverts the migration and applies it again", async () => {
    const owner = await MikroORM.init(createOrmConfig(db.urls.krajozbior_owner));
    const column = () =>
      admin$(
        `select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'places'
            and column_name = 'description_references'`,
      );

    try {
      await owner.migrator.down({ to: "Migration20261220160000_events_delete_only_draft" });
      expect(await column()).toEqual([]);

      await owner.migrator.up();
      expect(await column()).toHaveLength(1);
    } finally {
      await owner.close(true);
    }
  });
});
