import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";

import { MikroORM } from "@mikro-orm/postgresql";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { runOpsRevokeCards } from "@/features/events/application/ops-revoke-cards-command";
import { connectRevokeCards } from "@/features/events/infrastructure/postgres-ops-revoke-cards";
import { createOrmConfig } from "@/lib/db/config";
import { writeAuditEntry } from "@/lib/db/operations-audit";
import { inAppTransaction } from "../support/app-client";
import { cardFixtures } from "../support/card-fixtures";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E6-3c: taking legendary cards back (spec E6, D-E6-9; docs/data-isolation.md sections 2, 3, 5).
// `ops_event_cards_summary()` and `revoke_event_cards()` work for `krajozbior_ops` only; the
// deletion needs an entry `revoke_event_cards` of the same transaction in the operations audit.
// The superuser connection prepares rows, reads the catalog and runs the one test that needs
// `session authorization` (N-1); every claim about access goes through a LOGIN connection.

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

const f = cardFixtures({ db: () => db });
const { admin$ } = f;

const people = ["a", "b", "c", "d", "e"].map((name) => f.newUser(`revoke-${name}`));
const curator = f.newUser("revoke-curator");
// Has no card of the event or of the cancelled one in `seedCards`, so the tests can add one.
const outsider = f.newUser("revoke-outsider");

let orgId = "";
let eventId = "";
let cancelledEventId = "";
let draftEventId = "";

// A fixed window in the past, to the millisecond. Cards are placed at chosen offsets from it.
const BASE = new Date(Math.floor(Date.now() / 1000) * 1000 - 2 * 24 * 60 * 60 * 1000 + 123);
const at = (minutes: number) => new Date(BASE.getTime() + minutes * 60_000);
const FROM = at(0);
const TO = at(180);

async function sqlState(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
  } catch (error) {
    return (error as { code?: string }).code;
  }

  throw new Error("expected the statement to fail");
}

// A card of `user` for `event`, granted at `grantedAt` (the superuser skips the policies).
async function card(user: { id: string }, event: string | null, grantedAt: Date): Promise<string> {
  const [{ id }] = await admin$<{ id: string }>(
    `insert into public.legendary_cards
       (user_id, event_id, event_name, collection_title, place_name, card_category,
        event_starts_at, event_ends_at, granted_at)
     values ($1, $2, 'Noc Muzeów', 'Kolekcja', 'Miejsce', 'culture_night',
             $3::timestamptz - interval '6 hours', $3::timestamptz + interval '6 hours', $3)
     returning id`,
    [user.id, event, grantedAt],
  );

  return id;
}

const countCards = async (event: string | null = eventId) =>
  Number(
    (
      await admin$<{ n: string }>(
        `select count(*) as n from public.legendary_cards where event_id is not distinct from $1`,
        [event],
      )
    )[0]!.n,
  );

const revokeEntries = () =>
  admin$<{
    id: string;
    operator_label: string;
    subject_user_id: string | null;
    organization_id: string | null;
    outcome: string;
    error_code: string | null;
    recorded_by: string;
    reason: string;
    before_state: unknown;
    after_state: Record<string, unknown> | null;
  }>(
    `select id, operator_label, subject_user_id, organization_id, outcome, error_code, recorded_by,
            reason, before_state, after_state
       from public.operations_audit where operation = 'revoke_event_cards' order by occurred_at, id`,
  );

// One connection as `krajozbior_ops`, in one transaction that is rolled back unless `commit`.
async function asOps<T>(work: (client: Client) => Promise<T>, commit = false): Promise<T> {
  return withClient(db.urls.krajozbior_ops, async (client) => {
    await client.query("begin");
    try {
      const result = await work(client);

      await client.query(commit ? "commit" : "rollback");

      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    }
  });
}

const entry = (
  client: Client,
  event: string,
  from: Date,
  to: Date,
  count: number,
  overrides: Partial<Parameters<typeof writeAuditEntry>[1]> = {},
) =>
  writeAuditEntry(client, {
    operation: "revoke_event_cards",
    operator: "test",
    reason: "Test cofania",
    subjectUserId: null,
    organizationId: orgId,
    before: null,
    after: {
      event_id: event,
      from: from.toISOString(),
      to: to.toISOString(),
      revoked_count: count,
    },
    outcome: "applied",
    code: null,
    ...overrides,
  });

const revokeSql = `select public.revoke_event_cards($1::uuid, $2::timestamptz, $3::timestamptz) as n`;
const summarySql = `select organization_id, card_count from public.ops_event_cards_summary($1::uuid, $2::timestamptz, $3::timestamptz)`;

// Puts the three kinds of cards of the tests back: in the window, at its edges and outside it.
async function seedCards() {
  await admin$(`delete from public.legendary_cards`);
  // In the window: the first at `from` (counted), two inside.
  await card(people[0]!, eventId, FROM);
  await card(people[1]!, eventId, at(60));
  await card(people[2]!, eventId, at(179));
  // Outside: exactly at `to` (not counted), after it, and before `from`.
  await card(people[3]!, eventId, TO);
  await card(people[4]!, eventId, at(240));
  await card(curator, eventId, at(-1));
  // Another event, and a card whose event is gone.
  await card(people[0]!, cancelledEventId, at(90));
  await card(people[1]!, null, at(90));
}

describe("taking legendary cards back", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_legendary_revoke");
    await db.migrate();
    await f.insertUsers([...people, curator, outsider]);
    orgId = await f.newOrganization("Gmina Cofania", [curator]);

    const { collectionId } = await f.seedCollection(orgId, [{}]);
    const second = await f.seedCollection(orgId, [{}]);
    const third = await f.seedCollection(orgId, [{}]);

    eventId = await f.runningEvent(collectionId, orgId, { name: "Noc Muzeów" });
    cancelledEventId = await f.runningEvent(second.collectionId, orgId, {
      name: "Odwołane",
      status: "cancelled",
    });
    draftEventId = await f.runningEvent(third.collectionId, orgId, {
      name: "Szkic",
      status: "draft",
    });
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  describe("the functions and the policies", () => {
    it("lets only krajozbior_ops execute the two functions, and pins the owner, the definer and the search path", async () => {
      const rows = await admin$<{
        name: string;
        owner: string;
        definer: boolean;
        pinned: boolean;
        ops: boolean;
        app: boolean;
        auth: boolean;
        public_exec: boolean;
      }>(
        `select p.proname as name, p.proowner::regrole::text as owner, p.prosecdef as definer,
                coalesce(exists (select from unnest(p.proconfig) as setting
                                  where setting like 'search_path=%'), false) as pinned,
                has_function_privilege('krajozbior_ops', p.oid, 'execute') as ops,
                has_function_privilege('krajozbior_app', p.oid, 'execute') as app,
                has_function_privilege('krajozbior_auth', p.oid, 'execute') as auth,
                exists (select from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                         where a.grantee = 0 and a.privilege_type = 'EXECUTE') as public_exec
           from pg_proc p
          where p.proname in ('ops_event_cards_summary', 'revoke_event_cards')
          order by p.proname`,
      );

      expect(rows).toEqual([
        {
          name: "ops_event_cards_summary",
          owner: "krajozbior_owner",
          definer: true,
          pinned: true,
          ops: true,
          app: false,
          auth: false,
          public_exec: false,
        },
        {
          name: "revoke_event_cards",
          owner: "krajozbior_owner",
          definer: true,
          pinned: true,
          ops: true,
          app: false,
          auth: false,
          public_exec: false,
        },
      ]);
    });

    it("has exactly the three narrow policies of the owner, with their text, and forced row security", async () => {
      const policies = await admin$<{
        tablename: string;
        policyname: string;
        cmd: string;
        roles: string[];
        qual: string | null;
        with_check: string | null;
      }>(
        `select tablename, policyname, cmd, roles::text[] as roles, qual, with_check
           from pg_policies
          where policyname like '%\\_ops\\_%'
            and tablename in ('legendary_cards', 'collection_events')
          order by tablename, policyname`,
      );

      expect(
        policies.map(({ tablename, policyname, cmd, roles }) => ({
          tablename,
          policyname,
          cmd,
          roles,
        })),
      ).toEqual([
        {
          tablename: "collection_events",
          policyname: "collection_events_ops_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
        {
          tablename: "legendary_cards",
          policyname: "legendary_cards_ops_delete",
          cmd: "DELETE",
          roles: ["krajozbior_owner"],
        },
        {
          tablename: "legendary_cards",
          policyname: "legendary_cards_ops_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
      ]);

      const text = (name: string) =>
        (policies.find((policy) => policy.policyname === name)!.qual ?? "")
          .replace(/\s+/g, " ")
          .toLowerCase();

      for (const name of [
        "collection_events_ops_select",
        "legendary_cards_ops_delete",
        "legendary_cards_ops_select",
      ]) {
        expect(text(name)).toContain("session_user = 'krajozbior_ops'");
        expect(text(name)).toContain("current_setting('krajozbior.cards_revoke'");
        expect(text(name)).toContain("= 'on'");
        expect(policies.find((policy) => policy.policyname === name)!.with_check).toBeNull();
      }
      expect(text("legendary_cards_ops_select")).toContain("event_id is not null");
      expect(text("legendary_cards_ops_delete")).toContain("event_id is not null");
      expect(text("collection_events_ops_select")).toContain("status <> 'draft'");

      const forced = await admin$<{ relname: string; relforcerowsecurity: boolean }>(
        `select relname, relforcerowsecurity from pg_class
          where relname in ('legendary_cards', 'collection_events') order by relname`,
      );

      expect(forced).toEqual([
        { relname: "collection_events", relforcerowsecurity: true },
        { relname: "legendary_cards", relforcerowsecurity: true },
      ]);
    });

    it("adds no policy that lets the owner write the audit: the list of insert policies is the old one and none passes revoke_event_cards (K1)", async () => {
      const inserts = await admin$<{ policyname: string; roles: string[] }>(
        `select policyname, roles::text[] as roles from pg_policies
          where tablename = 'operations_audit' and cmd = 'INSERT' order by policyname`,
      );

      expect(inserts).toEqual([
        { policyname: "operations_audit_account_deletion_insert", roles: ["krajozbior_owner"] },
        { policyname: "operations_audit_ops_insert", roles: ["krajozbior_ops"] },
        { policyname: "operations_audit_panel_insert", roles: ["krajozbior_owner"] },
      ]);

      // The owner of the tables, with the switch of the curator panel as well, is refused.
      const insertAsOwner = (withSwitch: boolean) =>
        withClient(db.urls.krajozbior_owner, async (client) => {
          await client.query("begin");
          try {
            if (withSwitch) {
              await client.query(`select set_config('krajozbior.curator_panel_write', 'on', true)`);
              await client.query(`select set_config('krajozbior.cards_revoke', 'on', true)`);
            }
            await client.query(
              `insert into public.operations_audit
                 (operation, operator_label, outcome, after_state, reason)
               values ('revoke_event_cards', 'x', 'applied', '{}'::jsonb, 'x')`,
            );
          } finally {
            await client.query("rollback");
          }
        });

      expect(await sqlState(insertAsOwner(false))).toBe("42501");
      expect(await sqlState(insertAsOwner(true))).toBe("42501");
      expect(await revokeEntries()).toEqual([]);
    });

    it("lets the audit constraints take the new operation and code, and no other new value", async () => {
      await asOps(async (client) => {
        await entry(client, eventId, FROM, TO, 0, { outcome: "applied" });
        await writeAuditEntry(client, {
          operation: "revoke_event_cards",
          operator: "test",
          reason: "Nieznane wydarzenie",
          subjectUserId: null,
          organizationId: null,
          before: null,
          after: { event_id: randomUUID() },
          outcome: "rejected",
          code: "event_not_found",
        });
      });
      expect(
        await sqlState(
          asOps((client) =>
            client.query(
              `insert into public.operations_audit
                 (operation, operator_label, outcome, reason)
               values ('revoke_something_else', 'x', 'applied', 'x')`,
            ),
          ),
        ),
      ).toBe("23514");
    });
  });

  describe("ops_event_cards_summary", () => {
    beforeAll(seedCards);

    it("gives the organization and the true number of cards in [from, to) for an announced and for a cancelled event, and nothing else", async () => {
      const announced = await asOps((client) => client.query(summarySql, [eventId, FROM, TO]));

      expect(announced.rows).toEqual([{ organization_id: orgId, card_count: 3 }]);
      // The edge at `from` counts, the edge at `to` does not.
      expect(
        (await asOps((client) => client.query(summarySql, [eventId, at(1), TO]))).rows,
      ).toEqual([{ organization_id: orgId, card_count: 2 }]);
      expect(
        (await asOps((client) => client.query(summarySql, [eventId, FROM, at(179)]))).rows,
      ).toEqual([{ organization_id: orgId, card_count: 2 }]);
      // The cancelled event is found (the owner policy of E6-3a would not show it).
      expect(
        (await asOps((client) => client.query(summarySql, [cancelledEventId, FROM, TO]))).rows,
      ).toEqual([{ organization_id: orgId, card_count: 1 }]);
      // Only a number: two columns, no person and no card.
      expect(Object.keys(announced.rows[0]!)).toEqual(["organization_id", "card_count"]);
    });

    it("returns no row for an unknown event and for a draft, which never gave a card", async () => {
      for (const id of [randomUUID(), draftEventId]) {
        expect((await asOps((client) => client.query(summarySql, [id, FROM, TO]))).rows).toEqual(
          [],
        );
      }
    });

    it("refuses an empty, reversed or future window and a null (22023)", async () => {
      const call = (...params: unknown[]) =>
        asOps((client) => client.query(summarySql, params as unknown[]));

      expect(await sqlState(call(eventId, FROM, FROM))).toBe("22023");
      expect(await sqlState(call(eventId, TO, FROM))).toBe("22023");
      expect(await sqlState(call(eventId, FROM, new Date(Date.now() + 60_000)))).toBe("22023");
      expect(await sqlState(call(eventId, null, TO))).toBe("22023");
      expect(await sqlState(call(null, FROM, TO))).toBe("22023");
    });

    it("turns the switch off again before it returns", async () => {
      const state = await asOps(async (client) => {
        await client.query(summarySql, [eventId, FROM, TO]);

        return (
          await client.query(`select current_setting('krajozbior.cards_revoke', true) as value`)
        ).rows[0]!.value;
      });

      expect(state).toBe("off");
    });

    it("needs the policy: with it the number is true, without it 0, in one connection and one transaction (N-1)", async () => {
      // One superuser connection and one transaction: `set session authorization` changes
      // `session_user`, which is what the policy checks; `drop policy` is undone by the rollback.
      const result = await withClient(db.adminUrl, async (client) => {
        const ask = async () =>
          (await client.query(summarySql, [eventId, FROM, TO])).rows[0]?.card_count as
            number | undefined;

        await client.query("begin");
        try {
          await client.query("set local session authorization krajozbior_ops");

          const user = (await client.query("select session_user as u")).rows[0]!.u;
          const withPolicy = await ask();

          await client.query("reset session authorization");
          await client.query(`drop policy legendary_cards_ops_select on public.legendary_cards`);
          await client.query("set local session authorization krajozbior_ops");

          const withoutPolicy = await ask();

          return { user, withPolicy, withoutPolicy };
        } finally {
          await client.query("rollback");
        }
      });

      expect(result).toEqual({ user: "krajozbior_ops", withPolicy: 3, withoutPolicy: 0 });
      expect(
        await admin$(`select 1 from pg_policies where policyname = 'legendary_cards_ops_select'`),
      ).toHaveLength(1);
    });
  });

  describe("revoke_event_cards: the audit entry is the key", () => {
    beforeAll(seedCards);

    it("refuses without an entry, with a foreign-transaction entry and with another window or event (55000), cards stay", async () => {
      expect(await sqlState(asOps((client) => client.query(revokeSql, [eventId, FROM, TO])))).toBe(
        "55000",
      );

      // An entry of ANOTHER transaction does not open the deletion.
      await asOps((client) => entry(client, eventId, FROM, TO, 3), true);
      expect(await sqlState(asOps((client) => client.query(revokeSql, [eventId, FROM, TO])))).toBe(
        "55000",
      );

      for (const [event, from, to] of [
        [cancelledEventId, FROM, TO],
        [eventId, at(1), TO],
        [eventId, FROM, at(179)],
      ] as const) {
        expect(
          await sqlState(
            asOps(async (client) => {
              await entry(client, eventId, FROM, TO, 3);

              return client.query(revokeSql, [event, from, to]);
            }),
          ),
        ).toBe("55000");
      }
      expect(await countCards()).toBe(6);
    });

    it("refuses an entry that is not applied, has a subject, or was written by another account (55000)", async () => {
      const refusals = [
        { outcome: "rejected" as const, code: "event_not_found" as const },
        { subjectUserId: people[0]!.id },
      ];

      for (const overrides of refusals) {
        expect(
          await sqlState(
            asOps(async (client) => {
              await entry(client, eventId, FROM, TO, 3, overrides);

              return client.query(revokeSql, [eventId, FROM, TO]);
            }),
          ),
        ).toBe("55000");
      }
      expect(await countCards()).toBe(6);

      // An entry of the curator panel has `recorded_by = 'krajozbior_app'` and cannot be written
      // for this operation at all (K1): the owner is refused by the policy (see above).
    });

    it("refuses a number that differs from the entry and undoes the entry with it (55000)", async () => {
      const before = (await revokeEntries()).length;

      expect(
        await sqlState(
          asOps(async (client) => {
            await entry(client, eventId, FROM, TO, 2);

            return client.query(revokeSql, [eventId, FROM, TO]);
          }, true),
        ),
      ).toBe("55000");
      expect(await countCards()).toBe(6);
      expect((await revokeEntries()).length).toBe(before);
    });

    it("refuses when a card is granted between the summary and the deletion, and the entry goes with it (55000)", async () => {
      const before = (await revokeEntries()).length;

      expect(
        await sqlState(
          asOps(async (client) => {
            const summary = await client.query(summarySql, [eventId, FROM, TO]);

            expect(summary.rows[0]!.card_count).toBe(3);
            await entry(client, eventId, FROM, TO, 3);
            // Another person gets a card in the window while the operator is working.
            await card(outsider, eventId, at(100));

            return client.query(revokeSql, [eventId, FROM, TO]);
          }, true),
        ),
      ).toBe("55000");
      expect((await revokeEntries()).length).toBe(before);
      await admin$(`delete from public.legendary_cards where granted_at = $1`, [at(100)]);
      expect(await countCards()).toBe(6);
    });

    it("turns the switch off after a normal exit and leaves it for the rollback after an error", async () => {
      const value = await asOps(async (client) => {
        await entry(client, eventId, FROM, TO, 3);
        await client.query(revokeSql, [eventId, FROM, TO]);

        return (
          await client.query(`select current_setting('krajozbior.cards_revoke', true) as value`)
        ).rows[0]!.value;
      });

      expect(value).toBe("off");
      // Rolled back: the cards are still there.
      expect(await countCards()).toBe(6);
    });
  });

  describe("nobody else can do it", () => {
    beforeAll(seedCards);

    it("refuses krajozbior_app, a curator and krajozbior_auth on both functions (42501)", async () => {
      for (const sql of [summarySql, revokeSql]) {
        for (const user of [people[0]!, curator]) {
          expect(
            await sqlState(
              inAppTransaction(db.urls.krajozbior_app, user.id, (tx) =>
                tx.query(sql, [eventId, FROM, TO]),
              ),
            ),
          ).toBe("42501");
        }
        expect(
          await sqlState(
            withClient(db.urls.krajozbior_auth, (client) => client.query(sql, [eventId, FROM, TO])),
          ),
        ).toBe("42501");
      }
    });

    it("lets no role but the owner touch the table directly: delete gives 42501 to all three; select gives 42501 to ops and auth and no row to app (own cards only), even with the switch on", async () => {
      const direct = (url: string, sql: string, withSwitch: boolean) =>
        withClient(url, async (client) => {
          await client.query("begin");
          try {
            if (withSwitch) {
              await client.query(`select set_config('krajozbior.cards_revoke', 'on', true)`);
            }
            await client.query(sql);
          } finally {
            await client.query("rollback");
          }
        });

      for (const url of [db.urls.krajozbior_ops, db.urls.krajozbior_app, db.urls.krajozbior_auth]) {
        for (const withSwitch of [false, true]) {
          expect(
            await sqlState(direct(url, `delete from public.legendary_cards`, withSwitch)),
          ).toBe("42501");
          if (url === db.urls.krajozbior_app) {
            // `krajozbior_app` may select (E6-3a), but the policy shows it only its own cards:
            // without a user in the session it gets no row, and the switch changes nothing.
            const rows = await withClient(url, async (client) => {
              await client.query("begin");
              try {
                if (withSwitch) {
                  await client.query(`select set_config('krajozbior.cards_revoke', 'on', true)`);
                }

                return (await client.query(`select count(*)::int as n from public.legendary_cards`))
                  .rows;
              } finally {
                await client.query("rollback");
              }
            });

            expect(rows).toEqual([{ n: 0 }]);
          } else {
            expect(
              await sqlState(
                direct(url, `select count(*) from public.legendary_cards`, withSwitch),
              ),
            ).toBe("42501");
          }
        }
      }
      expect(await countCards()).toBe(6);
    });

    it("shows the owner of the tables no card and lets it delete none, with the switch set by hand and another session user", async () => {
      const result = await withClient(db.urls.krajozbior_owner, async (client) => {
        await client.query("begin");
        try {
          await client.query(`select set_config('krajozbior.cards_revoke', 'on', true)`);

          const seen = await client.query(`select count(*)::int as n from public.legendary_cards`);
          const events = await client.query(
            `select count(*)::int as n from public.collection_events where id = $1`,
            [cancelledEventId],
          );
          const deleted = await client.query(`delete from public.legendary_cards`);

          return { seen: seen.rows[0]!.n, events: events.rows[0]!.n, deleted: deleted.rowCount };
        } finally {
          await client.query("rollback");
        }
      });

      // The cancelled event is invisible to the owner without the policy for `ops` (it only shows
      // an announced one of a public collection).
      expect(result).toEqual({ seen: 0, events: 0, deleted: 0 });
      expect(await countCards()).toBe(6);
    });

    it("shows the application only the cards of the person in the session, not those of somebody else", async () => {
      // The visit function runs as the owner in the session of `krajozbior_app`: the policy for
      // `ops` needs another session user, so the cards of others stay out of reach.
      const rows = await inAppTransaction(db.urls.krajozbior_app, people[0]!.id, (tx) =>
        tx.query(`select id from public.legendary_cards`),
      );

      expect(rows.map((row) => (row as { id: string }).id)).toHaveLength(2);
    });
  });

  describe("the command ops:revoke-cards", () => {
    const run = (args: string[]) =>
      runOpsRevokeCards(args, {
        getConnectionString: () => db.urls.krajozbior_ops,
        connect: connectRevokeCards,
        defaultOperator: "test-operator",
        now: () => new Date(),
      });
    const args = (event: string, from: Date, to: Date) => [
      "--event-id",
      event,
      "--from",
      from.toISOString(),
      "--to",
      to.toISOString(),
      "--reason",
      "Zla strefa czasowa wydarzenia",
    ];

    beforeAll(seedCards);

    it("--dry-run counts the cards of the window and writes nothing: no card removed, no entry", async () => {
      const cardsBefore = await countCards();
      const entriesBefore = (await revokeEntries()).length;
      const output = await run([...args(eventId, FROM, TO), "--dry-run"]);

      expect(output.exitCode).toBe(0);
      expect(JSON.parse(output.stdout[0]!)).toEqual({
        outcome: "preview",
        eventId,
        from: FROM.toISOString(),
        to: TO.toISOString(),
        cardCount: 3,
      });
      expect(await countCards()).toBe(cardsBefore);
      expect((await revokeEntries()).length).toBe(entriesBefore);

      const unknown = await run([...args(randomUUID(), FROM, TO), "--dry-run"]);

      expect(unknown.exitCode).toBe(3);
      expect((await revokeEntries()).length).toBe(entriesBefore);
    });

    it("takes back only the cards of the window, writes one entry without a person, and prints the number", async () => {
      const entriesBefore = (await revokeEntries()).length;
      const output = await run(args(eventId, FROM, TO));

      expect(output.exitCode).toBe(0);

      const printed = JSON.parse(output.stdout[0]!);

      expect(printed).toMatchObject({
        outcome: "applied",
        eventId,
        from: FROM.toISOString(),
        to: TO.toISOString(),
        revokedCount: 3,
      });
      // Left: the card exactly at `to`, after it, before `from`, the other event, the orphan.
      expect(await countCards()).toBe(3);
      expect(await countCards(cancelledEventId)).toBe(1);
      expect(await countCards(null)).toBe(1);

      const entries = await revokeEntries();
      const written = entries[entries.length - 1]!;

      expect(entries.length).toBe(entriesBefore + 1);
      expect(written).toMatchObject({
        operator_label: "test-operator",
        subject_user_id: null,
        organization_id: orgId,
        outcome: "applied",
        error_code: null,
        recorded_by: "krajozbior_ops",
        reason: "Zla strefa czasowa wydarzenia",
        before_state: null,
        after_state: {
          event_id: eventId,
          from: FROM.toISOString(),
          to: TO.toISOString(),
          revoked_count: 3,
        },
      });
      // The window of the log is the window that was used, to the millisecond.
      expect(FROM.toISOString()).toMatch(/\.123Z$/);
      // No identifier of a person anywhere in the entry.
      const serialized = JSON.stringify(written);

      for (const person of [...people, curator]) {
        expect(serialized).not.toContain(person.id);
      }
    });

    it("does nothing and leaves no entry when the window holds no card, and refuses an unknown event with a rejected entry", async () => {
      const before = (await revokeEntries()).length;
      const empty = await run(args(eventId, at(-600), at(-300)));

      expect(empty.exitCode).toBe(0);
      expect(JSON.parse(empty.stdout[0]!)).toMatchObject({ outcome: "noop", revokedCount: 0 });
      expect((await revokeEntries()).length).toBe(before);

      const unknown = await run(args(randomUUID(), FROM, TO));

      expect(unknown.exitCode).toBe(3);

      const entries = await revokeEntries();
      const written = entries[entries.length - 1]!;

      expect(written).toMatchObject({
        outcome: "rejected",
        error_code: "event_not_found",
        subject_user_id: null,
        organization_id: null,
      });
      expect(entries.length).toBe(before + 1);
    });

    it("takes the cards of a cancelled event back, and still finds nothing for a draft", async () => {
      const cancelled = await run(args(cancelledEventId, FROM, TO));

      expect(cancelled.exitCode).toBe(0);
      expect(JSON.parse(cancelled.stdout[0]!)).toMatchObject({ revokedCount: 1 });
      expect(await countCards(cancelledEventId)).toBe(0);
      expect((await run(args(draftEventId, FROM, TO))).exitCode).toBe(3);
    });

    it("counts the card at `from` and not the one at `to`, to the millisecond; microseconds are refused before any entry (S-4)", async () => {
      await seedCards();

      // One card exactly at `from`, one a millisecond before it, one exactly at `to`.
      await card(outsider, eventId, new Date(FROM.getTime() - 1));

      const before = (await revokeEntries()).length;
      const exact = await run(args(eventId, FROM, TO));

      expect(JSON.parse(exact.stdout[0]!)).toMatchObject({ revokedCount: 3 });
      // The ones a millisecond before `from` and exactly at `to` stay.
      const left = await admin$<{ granted_at: Date }>(
        `select granted_at from public.legendary_cards where event_id = $1`,
        [eventId],
      );

      expect(left.map((row) => row.granted_at.getTime()).sort((a, b) => a - b)).toEqual(
        [at(-1).getTime(), FROM.getTime() - 1, TO.getTime(), at(240).getTime()].sort(
          (a, b) => a - b,
        ),
      );

      const micro = await run([
        "--event-id",
        eventId,
        "--from",
        "2026-05-16T17:00:00.123456Z",
        "--to",
        "2026-05-16T19:00:00Z",
        "--reason",
        "Mikrosekundy",
      ]);

      expect(micro.exitCode).toBe(2);
      expect((await revokeEntries()).length).toBe(before + 1);
    });

    it("keeps the cards of the same window for another event", async () => {
      await seedCards();
      await card(people[2]!, cancelledEventId, at(30));

      await run(args(eventId, FROM, TO));
      expect(await countCards(cancelledEventId)).toBe(2);
    });
  });

  describe("migration", () => {
    it("reverts and applies again, and the functions and the policies work after the round trip", async () => {
      const owner = await MikroORM.init(createOrmConfig(db.urls.krajozbior_owner));
      const present = async () =>
        (
          await admin$<{ n: number }>(
            `select (select count(*) from pg_proc
                      where proname in ('ops_event_cards_summary', 'revoke_event_cards'))::int
                    + (select count(*) from pg_policies
                        where policyname in ('legendary_cards_ops_select',
                                             'legendary_cards_ops_delete',
                                             'collection_events_ops_select'))::int as n`,
          )
        )[0]!.n;

      try {
        // Back to the migration just before the cards (the cards migration goes down too), then
        // up again. The entries of the audit stay (append-only), the constraints come back.
        await owner.migrator.down({ to: migrationBeforeCards() });
        expect(await present()).toBe(0);
        expect(
          await admin$(
            `select pg_get_constraintdef(oid) as def from pg_constraint
              where conname = 'operations_audit_operation_check'`,
          ).then((rows) => (rows[0] as { def: string }).def),
        ).not.toContain("revoke_event_cards");

        await owner.migrator.up();
        expect(await present()).toBe(5);
        expect(
          await admin$(
            `select pg_get_constraintdef(oid) as def from pg_constraint
              where conname = 'operations_audit_operation_check'`,
          ).then((rows) => (rows[0] as { def: string }).def),
        ).toContain("revoke_event_cards");

        // The new window works after the round trip.
        await seedCards();
        expect(
          (await asOps((client) => client.query(summarySql, [eventId, FROM, TO]))).rows,
        ).toEqual([{ organization_id: orgId, card_count: 3 }]);
      } finally {
        await owner.close(true);
      }
    });
  });
});
