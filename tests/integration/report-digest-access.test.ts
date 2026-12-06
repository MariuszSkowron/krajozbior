import { MikroORM } from "@mikro-orm/postgresql";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runReportDigest } from "@/features/reports/application/report-digest";
import {
  postgresDigestAddresses,
  postgresReportDigestRepository,
} from "@/features/reports/infrastructure/postgres-report-digest-repository";
import { createOrmConfig } from "@/lib/db/config";
import { MemoryEmailSender } from "@/lib/email/memory-email-sender";
import { albumFixtures, newUser, rejectedByPolicy } from "../support/album-fixtures";
import {
  closePool,
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";
import { findApplicationRoleGaps, findRowLevelSecurityGaps } from "../support/rls-guard";

// The daily e-mail about new reports on the real database: the log of digests, the personal
// switches and the three functions that only the sign-in role runs. Access is checked through
// LOGIN connections of the roles. The clock of the database is replaced in this scratch database
// (`report_digest_now`) to test explicit moments, so the test does not depend on the hour it runs.
let db: ScratchDatabase;
let app: MikroORM;

const explorer = { ...newUser("dg-explorer"), role: "user" as const };
const explorer2 = { ...newUser("dg-explorer-2"), role: "user" as const };
const stranger = { ...newUser("dg-stranger"), role: "user" as const };
const curA1 = { ...newUser("dg-cur-a1"), role: "user" as const };
const curA2 = { ...newUser("dg-cur-a2"), role: "user" as const };
const curB = { ...newUser("dg-cur-b"), role: "user" as const };
const curS = { ...newUser("dg-cur-s"), role: "user" as const };

let orgA = "";
let orgB = "";
let orgS = "";
let placeA1 = "";
let placeA2 = "";
let placeB = "";
let placeS = "";

const f = albumFixtures({ db: () => db, app: () => app });

// 2026-11-20 09:00 in Warsaw (winter time).
const NOW = new Date("2026-11-20T08:00:00Z");
const DAY = 24 * 60 * 60 * 1000;

const setNow = (instant: Date) =>
  f.admin$(
    `create or replace function public.report_digest_now() returns timestamptz
       language sql stable set search_path = ''
       as $$ select '${instant.toISOString()}'::timestamptz $$`,
  );

const asAuth = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
  withClient(
    db.urls.krajozbior_auth,
    async (client) => (await client.query(sql, params)).rows as T[],
  );

type ClaimRow = {
  digest_id: string | null;
  organization_id: string | null;
  organization_name: string | null;
  new_count: number | null;
  open_count: number | null;
  skipped: number | null;
  max_org_recipients: number | null;
};

const claim = (max = 40) =>
  asAuth<ClaimRow>(`select * from public.auth_report_digest_claim($1::integer)`, [max]);
const claimed = async (max = 40) => (await claim(max)).filter((row) => row.digest_id !== null);
const recipients = async (digestId: string) =>
  (
    await asAuth<{ user_id: string }>(
      `select user_id from public.auth_report_digest_recipients($1::uuid)`,
      [digestId],
    )
  ).map((row) => row.user_id);
const finish = async (digestId: string, total: number, delivered: number, failed: number) =>
  (
    await asAuth<{ done: boolean }>(
      `select public.auth_report_digest_finish($1::uuid, $2::integer, $3::integer, $4::integer) as done`,
      [digestId, total, delivered, failed],
    )
  )[0]!.done;
const digests = () =>
  f.admin$<{
    organization_id: string;
    digest_date: string;
    status: string;
    new_count: number;
    open_count: number;
    recipients: number;
    delivered: number | null;
    failed: number | null;
    cutoff_at: Date;
  }>(
    `select organization_id, to_char(digest_date, 'YYYY-MM-DD') as digest_date, status, new_count,
            open_count, recipients, delivered, failed, cutoff_at
       from public.report_digests order by created_at, digest_date`,
  );

let categoryCounter = 0;
const CATEGORIES = ["missing", "closed", "wrong_location", "private_or_unsafe"];

// A report written by the superuser with a chosen time; the trigger of the table still sets the
// organization from the place. Distinct (author, place, category) keeps the open-report index happy.
async function addReport(
  placeId: string,
  author: { id: string },
  createdAt: Date,
  options: { decided?: "accepted" } = {},
): Promise<string> {
  // The category rotates, so a few reports of one author about one place stay distinct.
  const category = CATEGORIES[categoryCounter % CATEGORIES.length];

  categoryCounter += 1;

  const [row] = await f.admin$<{ id: string }>(
    `insert into public.place_reports (place_id, author_id, category, message, created_at)
     values ($1, $2, $3, 'SEKRET-TRESC-ZGLOSZENIA', $4) returning id`,
    [placeId, author.id, category, createdAt],
  );

  if (options.decided !== undefined) {
    await f.admin$(
      `update public.place_reports set status = 'accepted', decided_at = $2 where id = $1`,
      [row!.id, createdAt],
    );
  }

  return row!.id;
}

const ago = (ms: number) => new Date(NOW.getTime() - ms);
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

function sqlState(error: unknown): string | undefined {
  const { code, cause } = (error ?? {}) as { code?: unknown; cause?: unknown };

  if (typeof code === "string") {
    return code;
  }

  return cause === undefined ? undefined : sqlState(cause);
}

async function stateOf(work: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await work();
  } catch (error) {
    return sqlState(error);
  }

  return undefined;
}

describe("the daily e-mail about new reports: access and logic on the database", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_report_digest");
    await db.migrate();
    await f.insertUsers([explorer, explorer2, stranger, curA1, curA2, curB, curS]);
    orgA = await f.newOrganization("Gmina A", "dg-gmina-a", [curA1, curA2]);
    orgB = await f.newOrganization("Gmina B", "dg-gmina-b", [curB]);
    orgS = await f.newOrganization("Gmina S", "dg-gmina-s", [curS]);
    app = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });

    const publishedA = await f.publishedCollection(curA1, orgA, 2);

    placeA1 = publishedA.placeIds[0]!;
    placeA2 = publishedA.placeIds[1]!;
    placeB = (await f.publishedCollection(curB, orgB, 1)).placeIds[0]!;
    placeS = (await f.publishedCollection(curS, orgS, 1)).placeIds[0]!;
  }, 90_000);

  afterAll(async () => {
    await app?.close(true);
    await db?.drop();
  });

  beforeEach(async () => {
    await setNow(NOW);
    await f.admin$(`delete from public.report_digests`);
    await f.admin$(`delete from public.report_digest_optouts`);
    await f.admin$(`delete from public.place_reports`);
    await f.admin$(`update public.organizations set status = 'approved'`);
    categoryCounter = 0;
  });

  describe("access", () => {
    it("has row security enabled and forced on both tables, and the application role cannot skip it", async () => {
      await withClient(db.adminUrl, async (client) => {
        expect(
          await findRowLevelSecurityGaps(client, [
            "public.report_digests",
            "public.report_digest_optouts",
          ]),
        ).toEqual([]);
        expect(await findApplicationRoleGaps(client)).toEqual([]);
      });
    });

    it("gives exactly the privileges meant: the log to nobody, the switches to the application role only", async () => {
      const [row] = await f.admin$<Record<string, boolean>>(
        `select
           has_any_column_privilege('krajozbior_app', 'public.report_digests', 'select, insert, update, references') as app_log,
           has_any_column_privilege('krajozbior_auth', 'public.report_digests', 'select, insert, update, references') as auth_log,
           has_any_column_privilege('krajozbior_ops', 'public.report_digests', 'select, insert, update, references') as ops_log,
           has_table_privilege('krajozbior_app', 'public.report_digest_optouts', 'select') as app_select,
           has_table_privilege('krajozbior_app', 'public.report_digest_optouts', 'delete') as app_delete,
           has_column_privilege('krajozbior_app', 'public.report_digest_optouts', 'organization_id', 'insert') as app_insert_org,
           has_column_privilege('krajozbior_app', 'public.report_digest_optouts', 'user_id', 'insert') as app_insert_user,
           has_column_privilege('krajozbior_app', 'public.report_digest_optouts', 'created_at', 'insert') as app_insert_created,
           has_any_column_privilege('krajozbior_app', 'public.report_digest_optouts', 'update') as app_update,
           has_table_privilege('krajozbior_app', 'public.report_digest_optouts', 'truncate') as app_truncate,
           has_table_privilege('krajozbior_app', 'public.report_digest_optouts', 'references') as app_references,
           has_table_privilege('krajozbior_app', 'public.report_digest_optouts', 'trigger') as app_trigger,
           has_any_column_privilege('krajozbior_auth', 'public.report_digest_optouts', 'select, insert, update, references') as auth_optouts,
           has_any_column_privilege('krajozbior_ops', 'public.report_digest_optouts', 'select, insert, update, references') as ops_optouts`,
      );

      expect(row).toEqual({
        app_log: false,
        auth_log: false,
        ops_log: false,
        app_select: true,
        app_delete: true,
        app_insert_org: true,
        app_insert_user: false,
        app_insert_created: false,
        app_update: false,
        app_truncate: false,
        app_references: false,
        app_trigger: false,
        auth_optouts: false,
        ops_optouts: false,
      });
    });

    it("lets only krajozbior_auth execute the three functions; they are security definer of the owner with an empty search path", async () => {
      const rows = await f.admin$<{
        name: string;
        app: boolean;
        auth: boolean;
        ops: boolean;
        public: number;
        definer: boolean;
        owner: string;
        config: string[];
      }>(
        `select p.proname as name,
                has_function_privilege('krajozbior_app', p.oid, 'execute') as app,
                has_function_privilege('krajozbior_auth', p.oid, 'execute') as auth,
                has_function_privilege('krajozbior_ops', p.oid, 'execute') as ops,
                (select count(*)::int from aclexplode(p.proacl) a where a.grantee = 0) as public,
                p.prosecdef as definer, pg_get_userbyid(p.proowner) as owner, p.proconfig as config
           from pg_proc p
          where p.pronamespace = 'public'::regnamespace
            and p.proname in ('auth_report_digest_claim', 'auth_report_digest_recipients',
                              'auth_report_digest_finish')
          order by 1`,
      );

      expect(rows.map((r) => r.name)).toEqual([
        "auth_report_digest_claim",
        "auth_report_digest_finish",
        "auth_report_digest_recipients",
      ]);
      for (const r of rows) {
        expect(r, r.name).toMatchObject({
          app: false,
          auth: true,
          ops: false,
          public: 0,
          definer: true,
          owner: "krajozbior_owner",
        });
        expect(r.config, r.name).toEqual(['search_path=""']);
      }
    });

    it("keeps the clock and the day rule away from every login role", async () => {
      for (const name of ["report_digest_now", "report_digest_day"]) {
        const [row] = await f.admin$<{ app: boolean; auth: boolean; ops: boolean }>(
          `select has_function_privilege('krajozbior_app', p.oid, 'execute') as app,
                  has_function_privilege('krajozbior_auth', p.oid, 'execute') as auth,
                  has_function_privilege('krajozbior_ops', p.oid, 'execute') as ops
             from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`,
          [name],
        );

        expect(row, name).toEqual({ app: false, auth: false, ops: false });
      }
    });

    it("refuses the functions to the application role, the operator role and a guest, and the log to everybody but them", async () => {
      const sqlClaim = `select * from public.auth_report_digest_claim(40)`;
      const sqlRecipients = `select * from public.auth_report_digest_recipients(gen_random_uuid())`;
      const sqlFinish = `select public.auth_report_digest_finish(gen_random_uuid(), 1, 1, 0)`;

      for (const sql of [sqlClaim, sqlRecipients, sqlFinish]) {
        expect(await stateOf(() => f.as(curA1, sql)), `app: ${sql}`).toBe("42501");
        expect(await stateOf(() => f.as(explorer, sql)), `explorer: ${sql}`).toBe("42501");
        expect(await stateOf(() => f.asGuest(sql)), `guest: ${sql}`).toBe("42501");
        expect(
          await stateOf(() => withClient(db.urls.krajozbior_ops, (c) => c.query(sql))),
          `ops: ${sql}`,
        ).toBe("42501");
      }

      for (const table of ["report_digests", "report_digest_optouts"]) {
        const sql = `select * from public.${table}`;

        expect(await stateOf(() => f.as(curA1, sql)), `app ${table}`).toBe(
          table === "report_digests" ? "42501" : undefined,
        );
        expect(await stateOf(() => f.asGuest(sql)), `guest ${table}`).toBe(
          table === "report_digests" ? "42501" : undefined,
        );
        expect(
          await stateOf(() => withClient(db.urls.krajozbior_ops, (c) => c.query(sql))),
          `ops ${table}`,
        ).toBe("42501");
        expect(
          await stateOf(() => withClient(db.urls.krajozbior_auth, (c) => c.query(sql))),
          `auth ${table}`,
        ).toBe("42501");
      }
    });

    it("refuses the functions when the session role is not krajozbior_auth, even for the owner who may execute them", async () => {
      for (const sql of [
        `select * from public.auth_report_digest_claim(40)`,
        `select * from public.auth_report_digest_recipients(gen_random_uuid())`,
        `select public.auth_report_digest_finish(gen_random_uuid(), 1, 1, 0)`,
      ]) {
        await expect(withClient(db.urls.krajozbior_owner, (c) => c.query(sql))).rejects.toThrow(
          /forbidden/,
        );
        await expect(withClient(db.adminUrl, (c) => c.query(sql))).rejects.toThrow(/forbidden/);
      }
    });

    it("shows the owner nothing of the new tables outside the functions, even when the marker is set by hand", async () => {
      await f.as(curA1, `insert into public.report_digest_optouts (organization_id) values (?)`, [
        orgA,
      ]);
      await f.admin$(
        `insert into public.report_digests (organization_id, digest_date, cutoff_at, new_count, open_count, recipients)
         values ($1, '2026-11-20', now(), 1, 1, 1)`,
        [orgA],
      );

      await withClient(db.urls.krajozbior_owner, async (client) => {
        await client.query(`select set_config('krajozbior.report_digest', 'on', false)`);

        for (const table of ["report_digests", "report_digest_optouts"]) {
          const { rows } = await client.query(`select * from public.${table}`);

          expect(rows, table).toEqual([]);
        }

        await expect(
          client.query(
            `insert into public.report_digests (organization_id, digest_date, cutoff_at, new_count, open_count, recipients)
             values ($1, '2026-11-21', now(), 1, 1, 1)`,
            [orgA],
          ),
        ).rejects.toThrow(rejectedByPolicy);
      });

      // The marker set by the application role (or any other) opens nothing: it has no grant.
      expect(
        await stateOf(() =>
          withClient(db.urls.krajozbior_app, async (client) => {
            await client.query(`select set_config('krajozbior.report_digest', 'on', false)`);
            await client.query(`select * from public.report_digests`);
          }),
        ),
      ).toBe("42501");
      expect(
        await stateOf(() =>
          withClient(db.urls.krajozbior_auth, async (client) => {
            await client.query(`select set_config('krajozbior.report_digest', 'on', false)`);
            await client.query(`select * from public.report_digests`);
          }),
        ),
      ).toBe("42501");
    });

    it("returns no address and no name: the columns of the results are checked in the catalog", async () => {
      const rows = await f.admin$<{ name: string; result: string }>(
        `select p.proname as name, pg_get_function_result(p.oid) as result
           from pg_proc p
          where p.pronamespace = 'public'::regnamespace
            and p.proname in ('auth_report_digest_claim', 'auth_report_digest_recipients',
                              'auth_report_digest_finish')
          order by 1`,
      );
      const result = Object.fromEntries(rows.map((r) => [r.name, r.result]));

      expect(result.auth_report_digest_recipients).toBe("TABLE(user_id uuid)");
      expect(result.auth_report_digest_finish).toBe("boolean");
      expect(result.auth_report_digest_claim).toBe(
        "TABLE(digest_id uuid, organization_id uuid, organization_name text, new_count integer, open_count integer, skipped integer, max_org_recipients integer)",
      );

      for (const [name, text] of Object.entries(result)) {
        // `organization_name` is the public name of an organization.
        const withoutOrganizationName = text.replaceAll("organization_name", "");

        expect(withoutOrganizationName, name).not.toMatch(/mail|name|display|first_|family_/i);
      }
    });

    it("lets an organization member switch the message off and on for themselves only", async () => {
      await f.as(curA1, `insert into public.report_digest_optouts (organization_id) values (?)`, [
        orgA,
      ]);

      // Own rows only: a colleague, a member of another organization, an explorer and a guest see none.
      expect(
        await f.as(curA1, `select organization_id, user_id from public.report_digest_optouts`),
      ).toEqual([{ organization_id: orgA, user_id: curA1.id }]);
      for (const other of [curA2, curB, explorer]) {
        expect(await f.as(other, `select * from public.report_digest_optouts`)).toEqual([]);
      }
      expect(await f.asGuest(`select * from public.report_digest_optouts`)).toEqual([]);

      // The same switch twice is not an error (the page may be sent twice).
      await f.as(
        curA1,
        `insert into public.report_digest_optouts (organization_id) values (?) on conflict do nothing`,
        [orgA],
      );
      await f.as(curA2, `insert into public.report_digest_optouts (organization_id) values (?)`, [
        orgA,
      ]);

      // A removal reaches only the actor's own row.
      await f.as(curA1, `delete from public.report_digest_optouts`);
      expect(
        (
          await f.admin$<{ user_id: string }>(`select user_id from public.report_digest_optouts`)
        ).map((r) => r.user_id),
      ).toEqual([curA2.id]);

      // Nobody changes a row (no UPDATE at all), and a colleague's row cannot be removed.
      expect(
        await stateOf(() =>
          f.as(curA1, `update public.report_digest_optouts set created_at = now()`),
        ),
      ).toBe("42501");
      await f.as(curA1, `delete from public.report_digest_optouts where user_id = ?`, [curA2.id]);
      expect(await f.admin$(`select 1 from public.report_digest_optouts`)).toHaveLength(1);
    });

    it("refuses a switch for somebody else, for a foreign organization and for a guest, also by a raw insert", async () => {
      // A foreign `user_id` is a privilege error (no grant on the column).
      await expect(
        f.as(
          curA1,
          `insert into public.report_digest_optouts (organization_id, user_id) values (?, ?)`,
          [orgA, curA2.id],
        ),
      ).rejects.toThrow(/permission denied/);

      // The foreign key to the membership skips row security, so the policy decides first:
      // a non-member gets the policy refusal, not a foreign key error that tells who is a member.
      for (const [who, organization] of [
        [explorer, orgA],
        [curA1, orgB],
        [curB, orgA],
        [stranger, orgS],
      ] as const) {
        expect(
          await stateOf(() =>
            f.as(who, `insert into public.report_digest_optouts (organization_id) values (?)`, [
              organization,
            ]),
          ),
          who.email,
        ).toBe("42501");
      }
      await expect(
        f.as(explorer, `insert into public.report_digest_optouts (organization_id) values (?)`, [
          orgA,
        ]),
      ).rejects.toThrow(rejectedByPolicy);
      // A guest reads in a read-only transaction: any write is refused there (25006).
      expect(
        await stateOf(() =>
          f.asGuest(`insert into public.report_digest_optouts (organization_id) values (?)`, [
            orgA,
          ]),
        ),
      ).toBe("25006");
      expect(await f.admin$(`select 1 from public.report_digest_optouts`)).toEqual([]);

      // A member of a suspended organization has no right to the switch either.
      await f.suspendOrganization(orgS);
      expect(
        await stateOf(() =>
          f.as(curS, `insert into public.report_digest_optouts (organization_id) values (?)`, [
            orgS,
          ]),
        ),
      ).toBe("42501");
    });

    it("removes the switch together with the membership and with the account", async () => {
      await f.as(curB, `insert into public.report_digest_optouts (organization_id) values (?)`, [
        orgB,
      ]);
      await f.as(curA1, `insert into public.report_digest_optouts (organization_id) values (?)`, [
        orgA,
      ]);
      await f.admin$(
        `delete from public.organization_members where organization_id = $1 and user_id = $2`,
        [orgB, curB.id],
      );
      expect(
        await f.admin$<{ user_id: string }>(`select user_id from public.report_digest_optouts`),
      ).toEqual([{ user_id: curA1.id }]);

      await f.admin$(`delete from public.organization_members where user_id = $1`, [curA1.id]);
      expect(await f.admin$(`select 1 from public.report_digest_optouts`)).toEqual([]);

      // The account: a member who deletes the account (a colleague stays) takes the switch along.
      const leaver = { ...newUser("dg-leaver"), role: "user" as const };

      await f.insertUsers([leaver]);
      await f.admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [orgA, leaver.id],
      );
      await f.as(leaver, `insert into public.report_digest_optouts (organization_id) values (?)`, [
        orgA,
      ]);
      expect(await f.admin$(`select 1 from public.report_digest_optouts`)).toHaveLength(1);
      await f.admin$(`delete from auth.users where id = $1`, [leaver.id]);
      expect(await f.admin$(`select 1 from public.report_digest_optouts`)).toEqual([]);

      // restore the memberships for the next tests
      await f.admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [orgB, curB.id],
      );
      await f.admin$(
        `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
        [orgA, curA1.id],
      );
    });
  });

  describe("the day and the hour (report_digest_day)", () => {
    const day = async (instant: string) =>
      (
        await f.admin$<{ day: string | null }>(
          `select to_char(public.report_digest_day($1::timestamptz), 'YYYY-MM-DD') as day`,
          [instant],
        )
      )[0]!.day;

    it.each([
      // winter: Warsaw is UTC+1
      ["2026-01-15T05:59:59Z", null],
      ["2026-01-15T06:00:00Z", "2026-01-15"],
      // summer: UTC+2
      ["2026-07-15T04:59:59Z", null],
      ["2026-07-15T05:00:00Z", "2026-07-15"],
      // the day the clocks go forward (29.03.2026, 02:00 -> 03:00 at 01:00 UTC)
      ["2026-03-29T04:59:59Z", null],
      ["2026-03-29T05:00:00Z", "2026-03-29"],
      ["2026-03-29T05:30:00Z", "2026-03-29"],
      // the day before it is still winter time
      ["2026-03-28T05:59:59Z", null],
      ["2026-03-28T06:00:00Z", "2026-03-28"],
      // the day the clocks go back (25.10.2026, 03:00 -> 02:00 at 01:00 UTC)
      ["2026-10-25T05:30:00Z", null],
      ["2026-10-25T05:59:59Z", null],
      ["2026-10-25T06:00:00Z", "2026-10-25"],
      // the day before it is still summer time
      ["2026-10-24T04:59:59Z", null],
      ["2026-10-24T05:00:00Z", "2026-10-24"],
      // after midnight Polish time the date is already the next one, and still before 7:00
      ["2026-11-20T23:30:00Z", null],
      ["2026-11-21T06:00:00Z", "2026-11-21"],
    ])("%s -> %s", async (instant, expected) => {
      expect(await day(instant)).toBe(expected);
    });

    it("lets claim do nothing before 7:00 Polish time and take the day at 7:00", async () => {
      await addReport(placeA1, explorer, ago(3 * HOUR));

      await setNow(new Date("2026-11-20T05:59:00Z"));
      expect(await claim()).toEqual([]);
      expect(await digests()).toEqual([]);

      await setNow(new Date("2026-11-20T06:00:00Z"));
      expect(await claimed()).toHaveLength(1);
    });

    it("takes the day on the day of the change of time as well, by the Polish hour", async () => {
      await addReport(placeA1, explorer, new Date("2026-03-28T20:00:00Z"));

      await setNow(new Date("2026-03-29T04:30:00Z"));
      expect(await claim()).toEqual([]);

      await setNow(new Date("2026-03-29T05:30:00Z"));
      const rows = await claimed();

      expect(rows).toHaveLength(1);
      expect((await digests())[0]!.digest_date).toBe("2026-03-29");
    });
  });

  describe("what is new and who is taken", () => {
    it("counts the open reports older than five minutes, all open ones as `open_count`", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));
      await addReport(placeA2, explorer, ago(30 * MINUTE));
      await addReport(placeA1, explorer, ago(4 * MINUTE)); // too fresh: the next digest
      await addReport(placeA2, explorer, ago(3 * HOUR), { decided: "accepted" }); // decided

      const [row] = await claimed();

      expect(row).toMatchObject({
        organization_id: orgA,
        organization_name: "Gmina A",
        new_count: 2,
        open_count: 3,
        skipped: 0,
      });
      expect((await digests())[0]).toMatchObject({
        status: "sending",
        recipients: 2,
        new_count: 2,
        open_count: 3,
      });
      expect((await digests())[0]!.cutoff_at.toISOString()).toBe(ago(5 * MINUTE).toISOString());
    });

    it("takes nothing when there is nothing new, and ignores another organization's reports", async () => {
      expect(await claim()).toEqual([]);

      await addReport(placeB, explorer, ago(2 * HOUR));

      const rows = await claimed();

      expect(rows.map((r) => r.organization_id)).toEqual([orgB]);
      expect(rows[0]!.new_count).toBe(1);
    });

    it("does not take a suspended organization, and gives its recipients nothing after the suspension", async () => {
      await addReport(placeS, explorer, ago(2 * HOUR));
      await addReport(placeA1, explorer, ago(2 * HOUR));
      await f.suspendOrganization(orgS);

      expect((await claimed()).map((r) => r.organization_id)).toEqual([orgA]);

      // Taken while approved, suspended before the recipients are read: nobody to write to.
      await f.admin$(`delete from public.report_digests`);
      await f.approveOrganization(orgS);
      const rows = await claimed();
      const taken = rows.find((r) => r.organization_id === orgS)!;

      expect(await recipients(taken.digest_id!)).toEqual([curS.id]);
      await f.suspendOrganization(orgS);
      expect(await recipients(taken.digest_id!)).toEqual([]);
    });

    it("returns the members who did not switch the message off, and only while the digest is `sending`", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));
      await f.as(curA2, `insert into public.report_digest_optouts (organization_id) values (?)`, [
        orgA,
      ]);

      const [row] = await claimed();

      expect(row!.new_count).toBe(1);
      expect(await recipients(row!.digest_id!)).toEqual([curA1.id]);
      expect((await digests())[0]!.recipients).toBe(1);
      expect(await recipients("00000000-0000-4000-8000-000000000000")).toEqual([]);

      expect(await finish(row!.digest_id!, 1, 1, 0)).toBe(true);
      expect(await recipients(row!.digest_id!)).toEqual([]);
    });

    it("does not take an organization whose members all switched the message off, and writes nothing", async () => {
      await addReport(placeB, explorer, ago(2 * HOUR));
      await f.as(curB, `insert into public.report_digest_optouts (organization_id) values (?)`, [
        orgB,
      ]);

      expect(await claim()).toEqual([]);
      expect(await digests()).toEqual([]);

      // Once somebody switches it on again, the same reports are taken.
      await f.as(curB, `delete from public.report_digest_optouts`);
      expect((await claimed()).map((r) => r.organization_id)).toEqual([orgB]);
    });
  });

  describe("once a day, a repeated run and an interrupted one", () => {
    it("takes the day once: a second run after the first, finished or not, sends nothing", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));

      const [first] = await claimed();

      expect(await claim()).toEqual([]); // still `sending`: not retried
      expect(await finish(first!.digest_id!, 2, 2, 0)).toBe(true);
      expect(await claim()).toEqual([]); // `sent`
      expect(await digests()).toHaveLength(1);
    });

    it("does not retry a failed day on the same day", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));

      const [first] = await claimed();

      expect(await finish(first!.digest_id!, 2, 0, 2)).toBe(true);
      expect(await claim()).toEqual([]);
      expect((await digests())[0]).toMatchObject({ status: "failed", delivered: 0, failed: 2 });
    });

    it("gives the rows to one of two runs that start at the same time", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));
      await addReport(placeB, explorer, ago(2 * HOUR));

      const [one, two] = await Promise.all([claim(), claim()]);
      const all = [...one, ...two].filter((row) => row.digest_id !== null);

      expect(all.map((row) => row.organization_id).sort()).toEqual([orgA, orgB].sort());
      expect(await digests()).toHaveLength(2);
    });

    it("ends `sent` for a delivery to somebody and `failed` for nobody; only a `sending` row can be finished", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));
      await addReport(placeB, explorer, ago(2 * HOUR));

      const rows = await claimed();
      const a = rows.find((r) => r.organization_id === orgA)!;
      const b = rows.find((r) => r.organization_id === orgB)!;

      expect(await finish(a.digest_id!, 3, 2, 1)).toBe(true); // partly delivered
      expect(await finish(b.digest_id!, 0, 0, 0)).toBe(true); // nobody to write to
      expect(await finish(a.digest_id!, 3, 0, 3)).toBe(false); // already finished
      expect(await finish("00000000-0000-4000-8000-000000000000", 1, 1, 0)).toBe(false);

      const byOrganization = Object.fromEntries(
        (await digests()).map((d) => [d.organization_id, d]),
      );

      expect(byOrganization[orgA]).toMatchObject({
        status: "sent",
        recipients: 3,
        delivered: 2,
        failed: 1,
      });
      expect(byOrganization[orgB]).toMatchObject({ status: "failed", recipients: 0 });
    });

    it("refuses counts that do not add up and leaves the row as it was", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));

      const [row] = await claimed();

      const wrong: [number, number, number][] = [
        [1, 2, 0],
        [1, 1, 1],
        [-1, 0, 0],
        [2, -1, 0],
      ];

      for (const [total, delivered, failed] of wrong) {
        await expect(
          finish(row!.digest_id!, total, delivered, failed),
          `${total},${delivered},${failed}`,
        ).rejects.toThrow(/invalid_counts/);
      }
      expect((await digests())[0]!.status).toBe("sending");
    });

    it("moves the boundary of new reports only after a `sent` digest", async () => {
      const old1 = await addReport(placeA1, explorer, ago(2 * HOUR));

      const [first] = await claimed();

      await finish(first!.digest_id!, 2, 2, 0);

      // The next day: a new report, and the one from yesterday still waits (open, but not new).
      await setNow(new Date(NOW.getTime() + DAY));
      await addReport(placeA2, explorer, new Date(NOW.getTime() + DAY - HOUR));

      const [second] = await claimed();

      expect(second).toMatchObject({ new_count: 1, open_count: 2 });
      expect(old1).toBeTruthy();
    });

    it("keeps the boundary after a failed digest: its reports come back the next day", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));

      const [first] = await claimed();

      await finish(first!.digest_id!, 2, 0, 2);
      await setNow(new Date(NOW.getTime() + DAY));
      await addReport(placeA2, explorer, new Date(NOW.getTime() + DAY - HOUR));

      expect((await claimed())[0]).toMatchObject({ new_count: 2, open_count: 2 });
    });

    it("keeps the boundary after an interrupted digest, and closes it as failed the next day", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));
      await claimed(); // taken, never finished: the process died while sending

      await setNow(new Date(NOW.getTime() + DAY));

      const [second] = await claimed();

      expect(second).toMatchObject({ new_count: 1 });
      expect((await digests()).map((d) => [d.digest_date, d.status])).toEqual([
        ["2026-11-20", "failed"],
        ["2026-11-21", "sending"],
      ]);
    });
  });

  describe("the daily limit of messages", () => {
    beforeEach(async () => {
      await addReport(placeA1, explorer, ago(5 * HOUR)); // the oldest: Gmina A (2 recipients)
      await addReport(placeB, explorer, ago(2 * HOUR)); // Gmina B (1 recipient)
    });

    it("takes the organization with the oldest report first, and everybody when they fit", async () => {
      const rows = await claim(3);

      expect(rows.map((r) => r.organization_id)).toEqual([orgA, orgB]);
      expect(rows.every((r) => r.skipped === 0)).toBe(true);
    });

    it("leaves a whole organization for tomorrow when it does not fit, never part of its recipients", async () => {
      const rows = await claim(2);

      expect(rows.map((r) => r.organization_id)).toEqual([orgA, null]);
      expect(rows[1]).toMatchObject({ digest_id: null, skipped: 1, max_org_recipients: 1 });
      expect((await digests()).map((d) => [d.organization_id, d.recipients])).toEqual([[orgA, 2]]);
    });

    it("skips the older organization that is too big and takes the smaller one", async () => {
      const rows = await claim(1);

      expect(rows.map((r) => r.organization_id)).toEqual([orgB, null]);
      expect(rows[1]).toMatchObject({ skipped: 1, max_org_recipients: 2 });
    });

    it("takes nobody with a limit of zero, and reports everything skipped", async () => {
      const rows = await claim(0);

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ digest_id: null, skipped: 2, max_org_recipients: 2 });
      expect(await digests()).toEqual([]);
    });

    it("counts what the earlier runs of the day took", async () => {
      expect((await claimed(2)).map((r) => r.organization_id)).toEqual([orgA]);

      // The limit of the whole day is 3: two are taken, one is left for Gmina B.
      expect((await claimed(3)).map((r) => r.organization_id)).toEqual([orgB]);
    });

    it("keeps the limit of the whole day when two runs start at the same time", async () => {
      // Deterministic overlap: run A takes the lock and stays open, run B must wait for it.
      const [one, two] = await withClient(db.urls.krajozbior_auth, async (client) => {
        await client.query("begin");
        let pending: ReturnType<typeof claim> | null = null;

        try {
          const first = (
            await client.query<ClaimRow>(`select * from public.auth_report_digest_claim(2)`)
          ).rows;

          pending = claim(2);
          pending.catch(() => undefined);

          let waiting = 0;

          for (let attempt = 0; attempt < 100 && waiting === 0; attempt += 1) {
            const rows = await f.admin$<{ n: string }>(
              `select count(*)::text as n from pg_locks where locktype = 'advisory' and not granted`,
            );

            waiting = Number(rows[0]?.n ?? 0);

            if (waiting === 0) {
              await new Promise((resolve) => setTimeout(resolve, 50));
            }
          }

          expect(waiting, "the second run waits for the lock of the first").toBeGreaterThan(0);
          await client.query("commit");

          return [first, await pending] as const;
        } finally {
          await client.query("rollback").catch(() => undefined);
          await pending?.catch(() => undefined);
        }
      });
      const taken = [...one, ...two].filter((row) => row.digest_id !== null);

      expect(taken).toHaveLength(1);
      expect((await digests()).reduce((sum, d) => sum + d.recipients, 0)).toBeLessThanOrEqual(2);
    });

    it("refuses a missing or negative limit", async () => {
      await expect(asAuth(`select * from public.auth_report_digest_claim(-1)`)).rejects.toThrow(
        /invalid_limit/,
      );
      await expect(
        asAuth(`select * from public.auth_report_digest_claim(null::integer)`),
      ).rejects.toThrow(/invalid_limit/);
    });
  });

  describe("the log is kept 90 days", () => {
    it("removes old rows, but keeps the last `sent` row of an organization: it is the boundary of the new reports", async () => {
      // A report from before the last successful digest still waits (nobody decided it). The
      // digest that moved the boundary past it is over 90 days old.
      await addReport(placeA1, explorer, new Date(NOW.getTime() - 101 * DAY));
      await f.admin$(
        `insert into public.report_digests
           (organization_id, digest_date, cutoff_at, new_count, open_count, recipients, status, delivered, failed)
         values
           ($1, '2026-08-10', $2, 1, 1, 2, 'sent', 2, 0),
           ($1, '2026-08-01', $3, 1, 1, 2, 'sent', 2, 0),
           ($1, '2026-07-01', $4, 1, 1, 2, 'failed', 0, 2),
           ($1, '2026-11-10', $5, 1, 1, 2, 'failed', 0, 2)`,
        [
          orgA,
          new Date(NOW.getTime() - 100 * DAY),
          new Date(NOW.getTime() - 109 * DAY),
          new Date(NOW.getTime() - 142 * DAY),
          new Date(NOW.getTime() - 10 * DAY),
        ],
      );

      // The old report is not new again, so the organization is not taken.
      expect(await claim()).toEqual([]);

      expect((await digests()).map((d) => [d.digest_date, d.status])).toEqual([
        ["2026-08-10", "sent"], // the last `sent` of the organization stays although it is old
        ["2026-11-10", "failed"], // recent: stays
      ]);
    });

    it("counts only the reports after that boundary as new, however old the digest is", async () => {
      await f.admin$(
        `insert into public.report_digests
           (organization_id, digest_date, cutoff_at, new_count, open_count, recipients, status, delivered, failed)
         values ($1, '2026-08-10', $2, 1, 1, 2, 'sent', 2, 0)`,
        [orgA, new Date(NOW.getTime() - 100 * DAY)],
      );
      await addReport(placeA1, explorer, new Date(NOW.getTime() - 120 * DAY)); // before the boundary
      await addReport(placeA2, explorer, new Date(NOW.getTime() - 2 * HOUR)); // after it

      expect(await claimed()).toMatchObject([{ new_count: 1, open_count: 2 }]);
    });
  });

  describe("through the real adapters, as the command does", () => {
    it("writes one message per verified member without the text of a report, and nothing on a second run", async () => {
      await addReport(placeA1, explorer, ago(2 * HOUR));
      await addReport(placeB, explorer, ago(3 * HOUR));
      // Verified addresses: curA1 and curB; curA2 has not confirmed the address; stranger is nobody's member.
      await f.admin$(`update auth.users set email_verified = true where id = any($1::uuid[])`, [
        [curA1.id, curB.id, stranger.id],
      ]);

      const pool = new Pool({ connectionString: db.urls.krajozbior_auth, max: 2 });
      const sender = new MemoryEmailSender();
      const logs: [string, unknown][] = [];
      const deps = {
        repository: postgresReportDigestRepository(pool),
        addresses: postgresDigestAddresses(pool),
        emailSender: sender,
        siteUrl: "https://krajozbior.example",
        dailyMax: 40,
        log: (event: string, fields?: unknown) => logs.push([event, fields]),
      };

      try {
        expect(await runReportDigest(deps)).toEqual({
          organizations: 2,
          messages: 2,
          failed: 0,
          skipped: 0,
        });
        expect(
          sender
            .all()
            .map((m) => m.to)
            .sort(),
        ).toEqual([curA1.email, curB.email].sort());

        for (const message of sender.all()) {
          const all = `${message.subject}\n${message.text}\n${message.html}`;

          expect(message.tag).toBe("report_digest");
          expect(all).not.toContain("SEKRET-TRESC-ZGLOSZENIA");
          expect(all).not.toContain(explorer.email);
          expect(all).not.toContain(curA2.email);
        }
        expect((await digests()).map((d) => [d.status, d.recipients, d.delivered])).toEqual(
          expect.arrayContaining([
            ["sent", 1, 1],
            ["sent", 1, 1],
          ]),
        );

        // Same day again: nothing more is sent.
        sender.clear();
        expect(await runReportDigest(deps)).toMatchObject({ organizations: 0, messages: 0 });
        expect(sender.all()).toEqual([]);
        expect(JSON.stringify(logs)).not.toContain("@");
      } finally {
        await closePool(pool);
      }
    });
  });
});
