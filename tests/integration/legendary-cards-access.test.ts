import { MikroORM } from "@mikro-orm/postgresql";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createOrmConfig } from "@/lib/db/config";
import { runInGuestContext, runInUserContext } from "@/lib/db/user-context";
import { inAppTransaction } from "../support/app-client";
import { cardFixtures, type VisitRow } from "../support/card-fixtures";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";
import { findApplicationRoleGaps, findRowLevelSecurityGaps } from "../support/rls-guard";

// E6-3a: legendary cards are PRIV data (spec E6, 5.2, 6; docs/data-isolation.md sections 2 and 5).
// Every claim about access goes through a LOGIN connection of `krajozbior_app`; the superuser
// connection prepares rows and reads the catalog. The HTTP case (a guest and `GET /api/me/cards`)
// is in legendary-cards-routes.test.ts (E6-4, audit W5): here the refusal is tested at the database.
let db: ScratchDatabase;
let orm: MikroORM;

const f = cardFixtures({ db: () => db });
const { admin$ } = f;

const explorerA = f.newUser("explorer-a-cards");
const explorerB = f.newUser("explorer-b-cards");
const curatorA = f.newUser("curator-a-cards");
const curatorB = f.newUser("curator-b-cards");

let orgA = "";
let collectionId = "";
let placeId = "";
let eventId = "";
let cardOfA = "";

const app$ = <T = Record<string, unknown>>(
  actor: { id: string } | null,
  sql: string,
  params: unknown[] = [],
) => inAppTransaction(db.urls.krajozbior_app, actor?.id ?? null, (tx) => tx.query<T>(sql, params));

async function sqlState(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
  } catch (error) {
    return (error as { code?: string }).code;
  }

  throw new Error("expected the statement to fail");
}

const normalized = (sql: string | null) => (sql ?? "").replace(/\s+/g, " ").trim();

describe("legendary cards: PRIV data", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_legendary_access");
    await db.migrate();
    await f.insertUsers([explorerA, explorerB, curatorA, curatorB]);
    orgA = await f.newOrganization("Gmina A", [curatorA]);
    await f.newOrganization("Gmina B", [curatorB]);

    const seeded = await f.seedCollection(orgA, [{ name: "Muzeum A" }], { title: "Kolekcja A" });

    collectionId = seeded.collectionId;
    placeId = seeded.placeIds[0]!;
    eventId = await f.runningEvent(collectionId, orgA, { name: "Noc Muzeów A" });
    cardOfA = (await f.visit(explorerA, placeId)).cards!.granted[0]!.card_id;
    orm = await MikroORM.init({
      ...createOrmConfig(db.urls.krajozbior_app),
      pool: { min: 1, max: 1 },
    });
  }, 60_000);

  afterAll(async () => {
    await orm?.close(true);
    await db?.drop();
  });

  describe("the table and the function", () => {
    it("has row security enabled, forced and policies, and a safe app role", async () => {
      const gaps = await withClient(db.adminUrl, async (client) => [
        ...(await findRowLevelSecurityGaps(client, ["public.legendary_cards"])),
        ...(await findApplicationRoleGaps(client)),
      ]);

      expect(gaps).toEqual([]);
    });

    it("gives krajozbior_app select and update of opened_at only, and no other role anything", async () => {
      const [p] = await admin$<Record<string, boolean>>(
        `select
           has_table_privilege('krajozbior_app', 'legendary_cards', 'select') as app_select,
           has_table_privilege('krajozbior_app', 'legendary_cards', 'insert, delete, truncate, references, trigger') as app_bad,
           has_any_column_privilege('krajozbior_auth', 'legendary_cards', 'select, insert, update, references') as auth_any,
           has_any_column_privilege('krajozbior_ops', 'legendary_cards', 'select, insert, update, references') as ops_any,
           has_any_column_privilege('krajozbior_app', 'legendary_cards', 'insert, references') as app_insert_column`,
      );
      const updatable = await admin$<{ column_name: string }>(
        `select column_name from information_schema.columns
          where table_schema = 'public' and table_name = 'legendary_cards'
            and has_column_privilege('krajozbior_app', 'public.legendary_cards', column_name, 'update')`,
      );

      expect(p).toEqual({
        app_select: true,
        app_bad: false,
        auth_any: false,
        ops_any: false,
        app_insert_column: false,
      });
      expect(updatable.map((row) => row.column_name)).toEqual(["opened_at"]);
    });

    it("has the policies of the person and the narrow policies of the owner of the visit function, with their exact text (D-E6-7, N2)", async () => {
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
          where (tablename = 'legendary_cards')
             or (tablename in ('collection_events', 'collection_event_places')
                 and 'krajozbior_owner' = any (roles))
          order by tablename, policyname`,
      );

      expect(
        policies.map((policy) => ({
          table: policy.tablename,
          name: policy.policyname,
          cmd: policy.cmd,
          roles: policy.roles,
        })),
      ).toEqual([
        {
          table: "collection_event_places",
          name: "collection_event_places_function_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
        {
          table: "collection_events",
          name: "collection_events_function_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
        // E6-3c (D-E6-9 point 2): the two narrow policies of the owner for the revoke functions
        // of the operator; their text is pinned in legendary-cards-revoke.test.ts.
        {
          table: "collection_events",
          name: "collection_events_ops_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
        {
          table: "legendary_cards",
          name: "legendary_cards_function_insert",
          cmd: "INSERT",
          roles: ["krajozbior_owner"],
        },
        {
          table: "legendary_cards",
          name: "legendary_cards_function_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
        {
          table: "legendary_cards",
          name: "legendary_cards_ops_delete",
          cmd: "DELETE",
          roles: ["krajozbior_owner"],
        },
        {
          table: "legendary_cards",
          name: "legendary_cards_ops_select",
          cmd: "SELECT",
          roles: ["krajozbior_owner"],
        },
        {
          table: "legendary_cards",
          name: "legendary_cards_owner_select",
          cmd: "SELECT",
          roles: ["krajozbior_app"],
        },
        {
          table: "legendary_cards",
          name: "legendary_cards_owner_update",
          cmd: "UPDATE",
          roles: ["krajozbior_app"],
        },
      ]);

      const byName = Object.fromEntries(policies.map((policy) => [policy.policyname, policy]));
      const mine = "(user_id = ( SELECT app_current_user_id() AS app_current_user_id))";

      expect(normalized(byName.legendary_cards_owner_select!.qual)).toBe(mine);
      expect(normalized(byName.legendary_cards_owner_update!.qual)).toBe(mine);
      expect(normalized(byName.legendary_cards_owner_update!.with_check)).toBe(
        "((user_id = ( SELECT app_current_user_id() AS app_current_user_id)) AND (opened_at IS NOT NULL))",
      );
      expect(normalized(byName.legendary_cards_function_select!.qual)).toBe(mine);
      expect(byName.legendary_cards_function_select!.with_check).toBeNull();
      expect(byName.legendary_cards_function_insert!.qual).toBeNull();
      expect(normalized(byName.legendary_cards_function_insert!.with_check)).toBe(mine);

      // An announced event of a public collection (published, approved organization): nothing more.
      const events = normalized(byName.collection_events_function_select!.qual);

      expect(events).toContain("status = 'announced'");
      expect(events).toContain("pc.status = 'published'");
      expect(events).toContain("po.status = 'approved'");
      expect(byName.collection_events_function_select!.with_check).toBeNull();

      const scope = normalized(byName.collection_event_places_function_select!.qual);

      expect(scope).toContain("e.status = 'announced'");
      expect(scope).toContain("pc.status = 'published'");
      expect(scope).toContain("po.status = 'approved'");
      expect(byName.collection_event_places_function_select!.with_check).toBeNull();
    });

    it("lets only krajozbior_app call the visit function and nobody call grant_event_cards(), and leaves app_warsaw_date() as it was (L3)", async () => {
      const executors = (signature: string) =>
        admin$<{ grantee: string }>(
          `select case when a.grantee = 0 then 'public' else a.grantee::regrole::text end as grantee
             from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            where p.oid = '${signature}'::regprocedure and a.privilege_type = 'EXECUTE'
            order by 1`,
        );

      expect(
        await executors(
          "public.record_on_site_visit(uuid, double precision, double precision, double precision, uuid)",
        ),
      ).toEqual([{ grantee: "krajozbior_app" }, { grantee: "krajozbior_owner" }]);
      expect(await executors("public.grant_event_cards(uuid, uuid, uuid, timestamptz)")).toEqual([
        { grantee: "krajozbior_owner" },
      ]);
      expect(await executors("public.app_warsaw_date(timestamptz)")).toEqual([
        { grantee: "krajozbior_app" },
        { grantee: "krajozbior_ops" },
        { grantee: "krajozbior_owner" },
      ]);

      // The roles of the application cannot call the internal function whatever they pass.
      for (const actor of [explorerA, null]) {
        expect(
          await sqlState(
            app$(actor, `select * from public.grant_event_cards($1::uuid, null, $2::uuid, now())`, [
              explorerA.id,
              placeId,
            ]),
          ),
        ).toBe("42501");
      }
    });
  });

  describe("explorer A and explorer B", () => {
    it("shows A the card and B nothing, and a guest nothing", async () => {
      const own = await app$<{ id: string; event_name: string }>(
        explorerA,
        `select id, event_name from public.legendary_cards`,
      );

      expect(own).toEqual([{ id: cardOfA, event_name: "Noc Muzeów A" }]);
      expect(await app$(explorerB, `select * from public.legendary_cards`)).toEqual([]);
      expect(await app$(null, `select * from public.legendary_cards`)).toEqual([]);
      expect(
        await app$(explorerB, `select * from public.legendary_cards where id = $1`, [cardOfA]),
      ).toEqual([]);
    });

    it("shows a curator of the organization of the event no card, nor one of another organization", async () => {
      for (const curator of [curatorA, curatorB]) {
        expect(await app$(curator, `select * from public.legendary_cards`)).toEqual([]);
        expect(
          await app$(curator, `update public.legendary_cards set opened_at = now() returning id`),
        ).toEqual([]);
      }
    });

    it("does not let B open, change or delete the card of A, also with raw SQL", async () => {
      expect(
        await app$(
          explorerB,
          `update public.legendary_cards set opened_at = now() where id = $1 returning id`,
          [cardOfA],
        ),
      ).toEqual([]);
      expect(
        await sqlState(
          app$(explorerB, `delete from public.legendary_cards where id = $1`, [cardOfA]),
        ),
      ).toBe("42501");
      expect(
        (await f.cardsOf(explorerA.id)).map((card) => ({ id: card.id, opened: card.opened_at })),
      ).toEqual([{ id: cardOfA, opened: null }]);
    });

    it("does not let anybody insert a card: no grant for krajozbior_app, whoever the owner of the row says it is", async () => {
      for (const owner of [explorerA, explorerB]) {
        expect(
          await sqlState(
            app$(
              explorerA,
              `insert into public.legendary_cards
                 (user_id, event_name, collection_title, place_name, card_category, event_starts_at,
                  event_ends_at, granted_at)
               values ($1, 'x', 'x', 'x', 'krajozbior', now(), now() + interval '1 hour', now())`,
              [owner.id],
            ),
          ),
        ).toBe("42501");
      }
    });

    it("does not let the owner of the tables read or write a card outside the function of the visit", async () => {
      const asOwner = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) =>
        withClient(
          db.urls.krajozbior_owner,
          async (client) => (await client.query(sql, params)).rows as T[],
        );

      expect(await asOwner(`select * from public.legendary_cards`)).toEqual([]);
      expect(
        await sqlState(
          asOwner(
            `insert into public.legendary_cards
               (user_id, event_name, collection_title, place_name, card_category, event_starts_at,
                event_ends_at, granted_at)
             values ($1, 'x', 'x', 'x', 'krajozbior', now(), now() + interval '1 hour', now())`,
            [explorerB.id],
          ),
        ),
      ).toBe("42501");
    });

    it("lets A mark the card as opened, not take it back, not change another column and not set it before it was granted", async () => {
      expect(
        await sqlState(
          app$(explorerA, `update public.legendary_cards set event_name = 'inna' where id = $1`, [
            cardOfA,
          ]),
        ),
      ).toBe("42501");
      expect(
        await sqlState(
          app$(explorerA, `update public.legendary_cards set user_id = $2 where id = $1`, [
            cardOfA,
            explorerB.id,
          ]),
        ),
      ).toBe("42501");
      expect(
        await sqlState(
          app$(
            explorerA,
            `update public.legendary_cards set opened_at = granted_at - interval '1 day' where id = $1`,
            [cardOfA],
          ),
        ),
      ).toBe("23514");

      const opened = await app$<{ id: string }>(
        explorerA,
        `update public.legendary_cards set opened_at = now() where id = $1 returning id`,
        [cardOfA],
      );

      expect(opened).toEqual([{ id: cardOfA }]);

      // Back to "not opened" is refused by the check of the policy.
      expect(
        await sqlState(
          app$(explorerA, `update public.legendary_cards set opened_at = null where id = $1`, [
            cardOfA,
          ]),
        ),
      ).toBe("42501");
      expect((await f.cardsOf(explorerA.id))[0]!.opened_at).not.toBeNull();
    });

    it("lets nobody delete a card through the application, not even the owner of it", async () => {
      expect(
        await sqlState(
          app$(explorerA, `delete from public.legendary_cards where id = $1`, [cardOfA]),
        ),
      ).toBe("42501");
    });

    it("shows nothing without a user context, and does not carry the context over to the next transaction on the same connection", async () => {
      const asA = () =>
        runInUserContext(orm.em, explorerA, ({ em }) =>
          em.execute<{ id: string }[]>(`select id from public.legendary_cards`),
        );

      expect(await asA()).toHaveLength(1);
      expect(
        await runInGuestContext(orm.em, ({ em }) =>
          em.execute<{ id: string }[]>(`select id from public.legendary_cards`),
        ),
      ).toEqual([]);
      expect(await asA()).toHaveLength(1);
    });
  });

  describe("an error in the cards does not take the visit (N4)", () => {
    it("records the visit and answers 'error' when the insert of the card fails, and leaves the database as it was", async () => {
      const user = f.newUser("explorer-error-cards");

      await f.insertUsers([user]);

      const seeded = await f.seedCollection(orgA, [{}]);

      await f.runningEvent(seeded.collectionId, orgA, { name: "Wydarzenie z błędem" });

      const outcome = await withClient(db.adminUrl, async (client) => {
        await client.query("begin");
        try {
          // The insert policy of the owner is gone: the insert of a card is refused, the way any
          // error of the cards would be. Then the visit runs as the application would run it.
          await client.query(
            `drop policy legendary_cards_function_insert on public.legendary_cards`,
          );
          await client.query(`set local session authorization krajozbior_app`);
          await client.query(`select set_config('app.user_id', $1, true)`, [user.id]);

          const { rows } = await client.query<VisitRow>(
            `select * from public.record_on_site_visit($1::uuid, 54.0::float8, 18.0::float8, 10::float8, gen_random_uuid())`,
            [seeded.placeIds[0]],
          );
          const visits = await client.query(`select id from public.visits`);

          return { row: rows[0]!, visits: visits.rows.length };
        } finally {
          await client.query("rollback");
        }
      });

      expect(outcome.row).toMatchObject({
        result: "recorded",
        cards: { granted: [], already_held: [] },
        cards_withheld: "error",
      });
      expect(outcome.visits).toBe(1);
      expect(await f.visitsOf(user.id)).toBe(0);
      expect(await f.cardsOf(user.id)).toEqual([]);
      // The policy came back with the rollback.
      expect(
        await admin$(
          `select 1 from pg_policies where policyname = 'legendary_cards_function_insert'`,
        ),
      ).toHaveLength(1);
    });
  });

  describe("what a card outlives (D-E6-3)", () => {
    async function cardInOwnWorld() {
      const user = f.newUser(`explorer-outlive-${Math.random().toString(36).slice(2, 8)}`);

      await f.insertUsers([user]);

      const seeded = await f.seedCollection(orgA, [{ name: "Miejsce do usunięcia" }], {
        title: "Kolekcja do usunięcia",
      });
      const event = await f.runningEvent(seeded.collectionId, orgA, {
        name: "Wydarzenie do usunięcia",
      });

      await f.visit(user, seeded.placeIds[0]!);

      const [card] = await f.cardsOf(user.id);

      expect(card!.event_id).toBe(event);

      return { user, seeded, event, card: card! };
    }

    it("stays, with its copies, when the event is deleted", async () => {
      const { user, event } = await cardInOwnWorld();

      // The time trigger stops deleting a started event in the application; the owner of the data
      // removes it with that one trigger off.
      await admin$(`alter table public.collection_events disable trigger collection_events_a_time`);
      try {
        await admin$(`delete from public.collection_events where id = $1`, [event]);
      } finally {
        await admin$(
          `alter table public.collection_events enable trigger collection_events_a_time`,
        );
      }

      expect(await f.cardsOf(user.id)).toMatchObject([
        {
          event_id: null,
          event_name: "Wydarzenie do usunięcia",
          place_name: "Miejsce do usunięcia",
        },
      ]);
    });

    it("stays when the visit is deleted, and when the place is deleted after it", async () => {
      const { user, seeded } = await cardInOwnWorld();

      await admin$(`delete from public.visits where user_id = $1`, [user.id]);
      expect((await f.cardsOf(user.id))[0]).toMatchObject({ visit_id: null });

      // A place that is in a collection is not deleted: it leaves the collection first.
      await admin$(`delete from public.collection_places where place_id = $1`, [
        seeded.placeIds[0],
      ]);
      await admin$(`delete from public.places where id = $1`, [seeded.placeIds[0]]);
      expect(await f.cardsOf(user.id)).toMatchObject([
        {
          place_id: null,
          place_name: "Miejsce do usunięcia",
          collection_title: "Kolekcja do usunięcia",
        },
      ]);
    });

    it("stays, with the copy of the title, when the collection is deleted", async () => {
      const { user, seeded, event } = await cardInOwnWorld();

      // A collection that was published cannot be deleted by the application (D-15); the owner of
      // the data deletes it here (the foreign keys act as they would), after the running event, which
      // the time trigger would not let go with it.
      await admin$(`alter table public.collection_events disable trigger collection_events_a_time`);
      try {
        await admin$(`delete from public.collection_events where id = $1`, [event]);
      } finally {
        await admin$(
          `alter table public.collection_events enable trigger collection_events_a_time`,
        );
      }
      await admin$(`delete from public.collections where id = $1`, [seeded.collectionId]);

      expect((await f.cardsOf(user.id))[0]).toMatchObject({
        collection_id: null,
        collection_title: "Kolekcja do usunięcia",
      });
    });

    it("goes with the account, and only the cards of that account", async () => {
      const { user, card } = await cardInOwnWorld();
      const other = await cardInOwnWorld();

      await admin$(`delete from auth.users where id = $1`, [user.id]);

      expect(await admin$(`select 1 from public.legendary_cards where id = $1`, [card.id])).toEqual(
        [],
      );
      expect(await f.cardsOf(user.id)).toEqual([]);
      expect(await f.cardsOf(other.user.id)).toHaveLength(1);
    });
  });

  describe("the event of a card", () => {
    it("is read by the visitor as the owner of the card only: the event row is not opened by the card", async () => {
      // B sees the announced event on the public strip (the event is public), and still no card.
      expect(
        await app$<{ id: string }>(
          explorerB,
          `select id from public.collection_events where id = $1`,
          [eventId],
        ),
      ).toEqual([{ id: eventId }]);
      expect(await app$(explorerB, `select * from public.legendary_cards`)).toEqual([]);
    });
  });
});
