import { randomInt, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  executeCatalogImport,
  type ValidImportFile,
} from "@/features/catalog/application/catalog-import";
import type { CatalogImportDeps } from "@/features/catalog/application/catalog-import-types";
import type { CatalogDeps } from "@/features/catalog/application/catalog-types";
import { updatePlace } from "@/features/catalog/application/curator-places";
import { getPublishedPlace } from "@/features/catalog/application/public-catalog";
import { parseImportFile } from "@/features/catalog/domain/import-file";
import { maxUnavailableUntil } from "@/features/catalog/domain/place-availability";
import { postgresCatalogImportRepository } from "@/features/catalog/infrastructure/postgres-catalog-import-repository";
import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";
import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import { warsawToday } from "@/lib/time/warsaw-today";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// A place marked as temporarily closed (a last day, a reason and a message), on a real database
// as krajozbior_app. The closure is public data of the curator, so the rule is the one of the
// other columns of `places`: only a member of the organization with full edit writes it; a guest,
// an explorer and a curator of another organization write nothing. The moment it was set is
// written by the trigger alone. The day in Poland is decided by the database and by the domain
// the same way.
const fixture = readFileSync("tests/fixtures/curation/minimal.ndjson", "utf8");
const rejectedByPolicy = /row-level security/;
const MESSAGE = "Trwa remont dachu wieży.";

let db: ScratchDatabase;
let app: MikroORM;

const user = (name: string) => ({
  id: randomUUID(),
  role: "user" as const,
  email: `${name}@example.com`,
});
const curA = user("cur-a");
const curB = user("cur-b");
const explorer = user("explorer");
const curL = user("cur-l");
const actors = [curA, curB, explorer, curL];

let orgA = "";

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);
const as = (actor: { id: string }, sql: string, params: unknown[] = []) =>
  runInUserContext(app.em, actor, ({ em }) => em.execute<Record<string, unknown>[]>(sql, params));
const asGuest = (sql: string, params: unknown[] = []) =>
  runInGuestContext(app.em, ({ em }) => em.execute<Record<string, unknown>[]>(sql, params));

const deps: CatalogDeps = {
  withUserContext: (actor, work) => runInUserContext(app.em, actor, work),
  withGuestContext: (work) => runInGuestContext(app.em, work),
  limiter: { reserve: async () => ({ allowed: true }) },
  repository: postgresCatalogRepository,
  random: (max) => randomInt(max),
};
const importDeps: CatalogImportDeps = { catalog: deps, imports: postgresCatalogImportRepository };

type Closure = {
  until: string | null;
  reason: string | null;
  message: string | null;
  setAt: string | null;
  version: number;
};

const closureOf = async (placeId: string): Promise<Closure> =>
  (
    await admin$<Closure>(
      `select to_char(unavailable_until, 'YYYY-MM-DD') as until, unavailable_reason as reason,
              unavailable_message as message, unavailable_set_at::text as "setAt", version
         from public.places where id = $1`,
      [placeId],
    )
  )[0]!;

// "Today" and a day offset in Poland, as the database counts them.
const dayInPoland = async (offsetDays = 0) =>
  (
    await admin$<{ day: string }>(`select (public.app_warsaw_date(now()) + $1::int)::text as day`, [
      offsetDays,
    ])
  )[0]!.day;

// A published collection holding the place, so that a guest can read the place.
async function publishedPlace(): Promise<string> {
  const placeId = (
    await as(
      curA,
      `insert into public.places (organization_id, name, latitude, longitude)
       values (?, 'Miejsce', 54.1, 18.7) returning id`,
      [orgA],
    )
  )[0]!.id as string;
  const collectionId = (
    await as(
      curA,
      `insert into public.collections (slug, organization_id, title, region)
       values (?, ?, 'Kolekcja', 'pomorskie') returning id`,
      [`kolekcja-${randomUUID().slice(0, 8)}`, orgA],
    )
  )[0]!.id as string;

  await as(
    curA,
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     values (?, ?, ?, 1)`,
    [collectionId, placeId, orgA],
  );
  await as(curA, `update public.collections set status = 'published' where id = ?`, [collectionId]);

  return placeId;
}

// A closure whose last day is already past: the trigger refuses such a date for everybody, so it
// is switched off for the one update (the state expired by itself in real life).
async function expiredClosure(placeId: string, lastDay: string): Promise<void> {
  await admin$(`alter table public.places disable trigger places_unavailability`);
  try {
    await admin$(
      `update public.places
          set unavailable_until = $2, unavailable_reason = 'works', unavailable_message = $3
        where id = $1`,
      [placeId, lastDay, MESSAGE],
    );
  } finally {
    await admin$(`alter table public.places enable trigger places_unavailability`);
  }
}

const versionOf = async (placeId: string) => (await closureOf(placeId)).version;

describe("temporary closure of a place", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_place_unavailability");
    await db.migrate();

    for (const { id, email } of actors) {
      await admin$(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
        id,
        email.split("@")[0],
        email,
      ]);
    }

    const org = async (slug: string, member: { id: string }) => {
      const [{ id }] = await admin$<{ id: string }>(
        `insert into public.organizations (name, slug, kind) values ($1, $1, 'municipality') returning id`,
        [slug],
      );

      await admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [id, member.id],
      );

      return id;
    };

    orgA = await org("gmina-a", curA);
    await org("gmina-b", curB);
    await org("gmina-l", curL);
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  describe("who may write it", () => {
    it("lets a curator with full edit set and take away the closure, and the version moves", async () => {
      const placeId = await publishedPlace();
      const until = await dayInPoland(10);
      const version = await versionOf(placeId);
      const set = await updatePlace(
        curA,
        placeId,
        {
          version,
          unavailableUntil: until,
          unavailableReason: "works",
          unavailableMessage: MESSAGE,
        },
        deps,
      );

      expect(set).toMatchObject({
        status: "ok",
        value: {
          version: version + 1,
          unavailableUntil: until,
          unavailableReason: "works",
          unavailableMessage: MESSAGE,
          unavailableSetOn: await dayInPoland(0),
        },
      });
      expect(await closureOf(placeId)).toMatchObject({ until, reason: "works", message: MESSAGE });

      const cleared = await updatePlace(
        curA,
        placeId,
        {
          version: version + 1,
          unavailableUntil: null,
          unavailableReason: null,
          unavailableMessage: null,
        },
        deps,
      );

      expect(cleared).toMatchObject({
        status: "ok",
        value: {
          version: version + 2,
          unavailableUntil: null,
          unavailableReason: null,
          unavailableMessage: null,
          unavailableSetOn: null,
        },
      });
      expect(await closureOf(placeId)).toMatchObject({
        until: null,
        reason: null,
        message: null,
        setAt: null,
      });
    });

    it("refuses an explorer and a curator of another organization, and a guest", async () => {
      const placeId = await publishedPlace();
      const until = await dayInPoland(5);
      const before = await closureOf(placeId);
      const write = `update public.places
                        set unavailable_until = ?, unavailable_reason = 'works',
                            unavailable_message = ?
                      where id = ? returning id`;

      // A guest transaction is read only.
      await expect(asGuest(write, [until, MESSAGE, placeId])).rejects.toThrow(/read-only/);

      // They see the place but change 0 rows.
      for (const actor of [explorer, curB]) {
        expect(await as(actor, write, [until, MESSAGE, placeId])).toHaveLength(0);
      }

      const version = before.version;
      const body = {
        version,
        unavailableUntil: until,
        unavailableReason: "works",
        unavailableMessage: MESSAGE,
      };

      expect(await updatePlace(curB, placeId, body, deps)).toEqual({ status: "not_found" });
      expect(await updatePlace(explorer, placeId, body, deps)).toEqual({ status: "forbidden" });
      expect(await updatePlace(null, placeId, body, deps)).toEqual({ status: "unauthenticated" });
      expect(await closureOf(placeId)).toEqual(before);
    });

    it("refuses an insert of a closure into the organization of somebody else", async () => {
      for (const actor of [explorer, curB]) {
        await expect(
          as(
            actor,
            `insert into public.places (organization_id, name, latitude, longitude,
                                       unavailable_until, unavailable_reason, unavailable_message)
             values (?, 'x', 1, 1, public.app_warsaw_date(now()) + 1, 'works', ?)`,
            [orgA, MESSAGE],
          ),
        ).rejects.toThrow(rejectedByPolicy);
      }
    });

    it("does not let krajozbior_app write the moment the closure was set", async () => {
      const placeId = await publishedPlace();

      await expect(
        as(curA, `update public.places set unavailable_set_at = now() where id = ?`, [placeId]),
      ).rejects.toThrow(/permission denied/);
      await expect(
        as(
          curA,
          `insert into public.places (organization_id, name, latitude, longitude, unavailable_set_at)
           values (?, 'x', 1, 1, now())`,
          [orgA],
        ),
      ).rejects.toThrow(/permission denied/);
    });

    it("gives the three columns to krajozbior_app only, the moment read only, and no write to the other roles", async () => {
      const grants = async (column: string, role: string) =>
        (
          await admin$<{ select: boolean; insert: boolean; update: boolean }>(
            `select has_column_privilege($1, 'public.places', $2, 'select') as select,
                    has_column_privilege($1, 'public.places', $2, 'insert') as insert,
                    has_column_privilege($1, 'public.places', $2, 'update') as update`,
            [role, column],
          )
        )[0]!;

      for (const column of ["unavailable_until", "unavailable_reason", "unavailable_message"]) {
        expect(await grants(column, "krajozbior_app")).toEqual({
          select: true,
          insert: true,
          update: true,
        });

        for (const role of ["krajozbior_auth", "krajozbior_ops"]) {
          expect(await grants(column, role)).toMatchObject({ insert: false, update: false });
        }
      }

      expect(await grants("unavailable_set_at", "krajozbior_app")).toEqual({
        select: true,
        insert: false,
        update: false,
      });
    });
  });

  describe("what the database keeps in order", () => {
    it("refuses a closure that is not complete, and a message of the wrong length (CHECK)", async () => {
      const placeId = await publishedPlace();
      const until = await dayInPoland(3);
      const write = (sql: string, params: unknown[] = []) =>
        admin$(`update public.places set ${sql} where id = $1`, [placeId, ...params]);

      await expect(write(`unavailable_until = $2`, [until])).rejects.toMatchObject({
        code: "23514",
      });
      await expect(
        write(`unavailable_until = $2, unavailable_reason = 'works'`, [until]),
      ).rejects.toMatchObject({ code: "23514" });
      await expect(
        write(`unavailable_reason = 'works', unavailable_message = $2`, [MESSAGE]),
      ).rejects.toMatchObject({ code: "23514" });
      await expect(
        write(
          `unavailable_until = $2, unavailable_reason = 'works', unavailable_message = 'za krótki'`,
          [until],
        ),
      ).rejects.toMatchObject({ code: "23514" });
      await expect(
        write(`unavailable_until = $2, unavailable_reason = 'works', unavailable_message = $3`, [
          until,
          "a".repeat(281),
        ]),
      ).rejects.toMatchObject({ code: "23514" });
      await expect(
        write(`unavailable_until = $2, unavailable_reason = 'closed', unavailable_message = $3`, [
          until,
          MESSAGE,
        ]),
      ).rejects.toMatchObject({ code: "23514" });

      // The boundaries of the length are accepted.
      for (const length of [10, 280]) {
        await write(
          `unavailable_until = $2, unavailable_reason = 'other', unavailable_message = $3`,
          [until, "a".repeat(length)],
        );
        expect((await closureOf(placeId)).message).toHaveLength(length);
      }

      expect((await closureOf(placeId)).reason).toBe("other");
    });

    it("refuses a day in the past and a day beyond a year, and accepts today and a year ahead", async () => {
      const placeId = await publishedPlace();
      const set = (day: string) =>
        admin$(
          `update public.places
              set unavailable_until = $2, unavailable_reason = 'works', unavailable_message = $3
            where id = $1`,
          [placeId, day, MESSAGE],
        );
      const [{ last }] = await admin$<{ last: string }>(
        `select (public.app_warsaw_date(now()) + interval '12 months')::date::text as last`,
      );

      await expect(set(await dayInPoland(-1))).rejects.toMatchObject({ code: "23514" });
      await expect(
        set((await admin$<{ day: string }>(`select ($1::date + 1)::text as day`, [last]))[0]!.day),
      ).rejects.toMatchObject({ code: "23514" });

      await set(await dayInPoland(0));
      expect((await closureOf(placeId)).until).toBe(await dayInPoland(0));
      await set(last);
      expect((await closureOf(placeId)).until).toBe(last);
    });

    it("answers with the field, not a server error, when the trigger refuses a day the application accepted", async () => {
      const placeId = await publishedPlace();
      const version = await versionOf(placeId);
      // The application clock is three days behind the clock of the database (the edge of a
      // new day), so the application accepts a day the trigger refuses.
      const behind = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      const result = await updatePlace(
        curA,
        placeId,
        {
          version,
          unavailableUntil: await dayInPoland(-2),
          unavailableReason: "works",
          unavailableMessage: MESSAGE,
        },
        deps,
        behind,
      );

      expect(result).toEqual({ status: "invalid", errors: ["unavailableUntil"] });
      expect(await closureOf(placeId)).toMatchObject({ until: null, version });
    });

    it("lets an expired closure stay while the description changes, and does not touch it", async () => {
      const placeId = await publishedPlace();

      await expiredClosure(placeId, await dayInPoland(-3));

      const expired = await closureOf(placeId);
      const version = expired.version;
      const edited = await updatePlace(curA, placeId, { version, description: "Nowy opis." }, deps);

      expect(edited).toMatchObject({
        status: "ok",
        value: { unavailableUntil: expired.until, unavailableMessage: MESSAGE },
      });
      expect(await closureOf(placeId)).toMatchObject({
        until: expired.until,
        reason: "works",
        message: MESSAGE,
        setAt: expired.setAt,
      });

      // Only the text may change while the stored day stays; a new day has to be today or later.
      const retexted = await updatePlace(
        curA,
        placeId,
        { version: version + 1, unavailableMessage: "Remont jednak się skończył." },
        deps,
      );

      expect(retexted).toMatchObject({ status: "ok" });
      expect(
        await updatePlace(
          curA,
          placeId,
          { version: version + 2, unavailableUntil: await dayInPoland(-1) },
          deps,
        ),
      ).toEqual({ status: "invalid", errors: ["unavailableUntil"] });
    });

    it("sets the moment on a new day, keeps it on a change of the text only and empties it with the day", async () => {
      const placeId = await publishedPlace();
      const set = (day: string, message = MESSAGE, reason = "works") =>
        admin$(
          `update public.places
              set unavailable_until = $2, unavailable_reason = $4, unavailable_message = $3
            where id = $1`,
          [placeId, day, message, reason],
        );
      const first = await dayInPoland(5);

      expect((await closureOf(placeId)).setAt).toBeNull();

      await set(first);

      const created = (await closureOf(placeId)).setAt;

      expect(created).not.toBeNull();

      // A new text or reason with the same day: the moment stays.
      await set(first, "Remont potrwa dłużej.", "other");
      expect((await closureOf(placeId)).setAt).toBe(created);

      // An edit of the place that has nothing to do with the closure: the moment stays.
      await admin$(`update public.places set description = 'Opis' where id = $1`, [placeId]);
      expect((await closureOf(placeId)).setAt).toBe(created);

      // An extended and a shortened day: a new moment each time.
      await set(await dayInPoland(20));

      const extended = (await closureOf(placeId)).setAt;

      expect(extended).not.toBe(created);
      await set(await dayInPoland(2));

      const shortened = (await closureOf(placeId)).setAt;

      expect(shortened).not.toBe(extended);

      // Taking the closure away empties the moment; setting it again, after an expired one, too.
      await admin$(
        `update public.places
            set unavailable_until = null, unavailable_reason = null, unavailable_message = null
          where id = $1`,
        [placeId],
      );
      expect((await closureOf(placeId)).setAt).toBeNull();

      await expiredClosure(placeId, await dayInPoland(-2));
      await set(await dayInPoland(4));
      expect((await closureOf(placeId)).setAt).not.toBeNull();
    });
  });

  describe("the day in Poland", () => {
    const instants = [
      "2026-12-10T22:59:59Z",
      "2026-12-10T23:00:00Z",
      "2026-12-10T23:30:00Z",
      "2026-07-10T21:59:59Z",
      "2026-07-10T22:00:00Z",
      "2026-07-10T00:59:00Z",
      // The nights of the change of time (last Sunday of March and of October).
      "2026-03-28T22:59:59Z",
      "2026-03-28T23:00:00Z",
      "2026-03-29T00:59:59Z",
      "2026-03-29T01:00:00Z",
      "2026-10-24T21:59:59Z",
      "2026-10-24T22:00:00Z",
      "2026-10-25T00:59:00Z",
      "2026-10-25T22:59:59Z",
      "2026-10-25T23:00:00Z",
    ];

    it("is the same day for the database function and for the domain, at every instant", async () => {
      const rows = await admin$<{ at: string; day: string }>(
        `select t as at, public.app_warsaw_date(t::timestamptz)::text as day
           from unnest($1::text[]) as t`,
        [instants],
      );

      expect(rows).toHaveLength(instants.length);

      for (const { at, day } of rows) {
        expect(day).toBe(warsawToday(new Date(at)));
      }
    });

    it("counts a late evening in UTC as the next day in Warsaw", async () => {
      const [{ day }] = await admin$<{ day: string }>(
        `select public.app_warsaw_date('2026-12-10T23:30:00Z'::timestamptz)::text as day`,
      );

      expect(day).toBe("2026-12-11");
      expect(warsawToday(new Date("2026-12-10T23:30:00Z"))).toBe("2026-12-11");
    });

    it("is the same last day a year ahead for the database and for the domain, also for 29 February", async () => {
      const days = ["2026-12-10", "2028-02-29", "2027-02-28", "2031-03-31", "2026-01-31"];
      const rows = await admin$<{ today: string; last: string }>(
        `select d as today, (d::date + interval '12 months')::date::text as last
           from unnest($1::text[]) as d`,
        [days],
      );

      for (const { today, last } of rows) {
        expect(maxUnavailableUntil(today)).toBe(last);
      }

      expect(rows.find(({ today }) => today === "2028-02-29")?.last).toBe("2029-02-28");
    });
  });

  describe("what stays as it was", () => {
    it("leaves the confirmed visits and the places of the collection alone", async () => {
      const placeId = await publishedPlace();

      await admin$(
        `insert into public.visits (user_id, place_id, kind, date_precision)
         values ($1, $2, 'past', 'unknown')`,
        [explorer.id, placeId],
      );
      await admin$(
        `insert into public.visits (user_id, place_id, kind, client_visit_id)
         values ($1, $2, 'on_site', $3)`,
        [curB.id, placeId, randomUUID()],
      );

      const state = async () =>
        admin$<{ visits: number; places: number }>(
          `select (select count(*)::int from public.visits where place_id = $1) as visits,
                  (select count(*)::int from public.collection_places where place_id = $1) as places`,
          [placeId],
        );
      const before = await state();
      const version = await versionOf(placeId);

      expect(before).toEqual([{ visits: 2, places: 1 }]);
      expect(
        (
          await updatePlace(
            curA,
            placeId,
            {
              version,
              unavailableUntil: await dayInPoland(30),
              unavailableReason: "seasonal",
              unavailableMessage: MESSAGE,
            },
            deps,
          )
        ).status,
      ).toBe("ok");
      expect(await state()).toEqual(before);

      // A guest still reads the place, with the closure, in the same collection.
      expect(await getPublishedPlace(placeId, deps)).toMatchObject({
        status: "ok",
        value: { unavailableReason: "seasonal", collections: [{ placeCount: 1 }] },
      });
    });
  });

  describe("loading a collection from a file", () => {
    const parse = (text: string): ValidImportFile => {
      const result = parseImportFile(text);

      if (!result.ok) {
        throw new Error(`fixture invalid: ${JSON.stringify(result.errors)}`);
      }

      return result;
    };
    const lines = () =>
      fixture
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
    const text = (items: Record<string, unknown>[]) =>
      items.map((l) => JSON.stringify(l)).join("\n");
    const load = (content: string) =>
      executeCatalogImport(
        { actor: curL, orgSlug: "gmina-l", file: parse(content), preview: false, publish: false },
        importDeps,
      );

    it("neither overwrites nor clears the closure when the file loads again", async () => {
      await load(text(lines()));

      const [{ id: placeId }] = await admin$<{ id: string }>(
        `select p.id from public.places p
           join public.organizations o on o.id = p.organization_id
          where o.slug = 'gmina-l' and p.name = 'Miejsce testowe pierwsze'`,
      );
      const until = await dayInPoland(15);

      await admin$(
        `update public.places
            set unavailable_until = $2, unavailable_reason = 'hazard', unavailable_message = $3
          where id = $1`,
        [placeId, until, MESSAGE],
      );

      const before = await closureOf(placeId);

      // A new version of the file changes this place (it becomes a ruin): it is updated.
      const next = lines();

      next.find((l) => l.import_key === "ext:TEST-0001")!.access = {
        note: "Teren ogólnodostępny.",
        restriction: "ruin",
      };

      const outcome = await load(text(next));

      expect(outcome.kind).toBe("done");

      const [{ restriction }] = await admin$<{ restriction: string }>(
        `select access_restriction as restriction from public.places where id = $1`,
        [placeId],
      );
      const after = await closureOf(placeId);

      expect(restriction).toBe("ruin");
      expect(after).toMatchObject({
        until,
        reason: "hazard",
        message: MESSAGE,
        setAt: before.setAt,
      });
    });
  });

  // Last: it takes the columns away and puts them back.
  describe("the migration", () => {
    it("reverts and applies again", async () => {
      const owner = await MikroORM.init(createOrmConfig(db.urls.krajozbior_owner));
      const objects = async () =>
        (
          await admin$<{ columns: number; fn: string | null; trigger: number }>(
            `select (select count(*)::int from information_schema.columns
                      where table_schema = 'public' and table_name = 'places'
                        and column_name like 'unavailable\\_%') as columns,
                    to_regprocedure('public.app_warsaw_date(timestamptz)')::text as fn,
                    (select count(*)::int from pg_trigger
                      where tgrelid = 'public.places'::regclass
                        and tgname = 'places_unavailability') as trigger`,
          )
        )[0]!;

      try {
        expect(await objects()).toEqual({
          columns: 4,
          fn: "app_warsaw_date(timestamp with time zone)",
          trigger: 1,
        });

        await owner.migrator.down({ to: "Migration20261129100000_visit_accuracy_by_radius" });
        expect(await objects()).toEqual({ columns: 0, fn: null, trigger: 0 });

        await owner.migrator.up();
        expect(await objects()).toEqual({
          columns: 4,
          fn: "app_warsaw_date(timestamp with time zone)",
          trigger: 1,
        });
      } finally {
        await owner.close(true);
      }
    });
  });
});
