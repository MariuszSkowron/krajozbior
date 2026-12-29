import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { inAppTransaction } from "../support/app-client";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// E6-1a, first step (D-E6-12 pkt 5): the project rests on the way PostgreSQL runs statement-level
// triggers with transition tables. The scope check of an event (limit of 500 places, guard of the
// last unmarked place) is one such trigger pair, so this test repeats the trial of 2026-12-05 on
// the project's own roles, with FORCE row security, so that a PostgreSQL update cannot change
// the foundation silently:
//   (a) a statement with two data-modifying CTE parts runs every statement-level trigger exactly
//       once, after both parts, and the trigger sees the final state;
//   (b) the same for `merge ... when not matched by source then delete`;
//   (c) a cascade runs the statement-level trigger once, at the end of the statement that caused
//       it, as the role of that statement (`krajozbior_app`), and (M3) the trigger SEES the row of
//       the parent when the parent stays (so `select … for no key update` works under FORCE RLS);
//       a row-level `before delete` trigger in the same cascade runs as the table owner;
//   (d) (L2) the catalog shows exactly two statement-level `after` triggers with transition tables.
// If (b) or (c) fail the phase stops and goes back to review (no patching); if only (a) fails the
// fallback is the `merge` of (b).
//
// The model is a copy of the real shape in tables named `char_*` (created in this scratch database
// only): grand = collection, parent = event, child = scope row, place = place.

let db: ScratchDatabase;

const user = randomUUID();
const otherUser = randomUUID();

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

type LogRow = {
  trigger_name: string;
  cur_user: string;
  sess_user: string;
  transition_rows: number;
  parent_id: string | null;
  final_rows: number | null;
  parent_visible: boolean | null;
};

const logOf = (name: string) =>
  admin$<LogRow>(`select * from public.char_log where trigger_name = $1 order by n`, [name]);

describe("statement-level triggers with transition tables (D-E6-12 pkt 5)", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_events_semantics");
    await db.migrate();
    await withClient(db.urls.krajozbior_owner, async (client) => {
      await client.query(`
        create table public.char_grand (
          id uuid primary key default gen_random_uuid(), owner_id uuid not null);
        create table public.char_parent (
          id uuid primary key default gen_random_uuid(),
          grand_id uuid not null references public.char_grand (id) on delete cascade,
          owner_id uuid not null,
          status text not null default 'draft');
        create table public.char_place (id uuid primary key default gen_random_uuid());
        create table public.char_child (
          parent_id uuid not null references public.char_parent (id) on delete cascade,
          place_id uuid not null references public.char_place (id) on delete cascade,
          primary key (parent_id, place_id));
        create table public.char_log (
          n integer generated always as identity primary key,
          trigger_name text not null, cur_user text not null, sess_user text not null,
          transition_rows integer not null, parent_id uuid null,
          final_rows integer null, parent_visible boolean null);
        alter table public.char_grand enable row level security;
        alter table public.char_grand force row level security;
        alter table public.char_parent enable row level security;
        alter table public.char_parent force row level security;
        alter table public.char_place enable row level security;
        alter table public.char_place force row level security;
        alter table public.char_child enable row level security;
        alter table public.char_child force row level security;
        grant select, insert, update, delete on public.char_grand, public.char_parent,
          public.char_place, public.char_child to krajozbior_app;
        grant insert on public.char_log to krajozbior_app;
        create policy g_all on public.char_grand to krajozbior_app
          using (owner_id = app_current_user_id()) with check (owner_id = app_current_user_id());
        create policy p_all on public.char_parent to krajozbior_app
          using (owner_id = app_current_user_id()) with check (owner_id = app_current_user_id());
        create policy pl_all on public.char_place to krajozbior_app using (true) with check (true);
        create policy c_all on public.char_child to krajozbior_app
          using (exists (select from public.char_parent p where p.id = char_child.parent_id))
          with check (exists (select from public.char_parent p where p.id = char_child.parent_id));

        create function public.char_scope_check() returns trigger
        language plpgsql set search_path = '' as $$
        declare
          v_parent uuid;
          v_seen uuid;
          v_rows integer;
          v_final integer;
          v_parents uuid[];
        begin
          if tg_op = 'INSERT' then
            select count(*), array_agg(distinct parent_id order by parent_id)
              into v_rows, v_parents from inserted_rows;
          else
            select count(*), array_agg(distinct parent_id order by parent_id)
              into v_rows, v_parents from deleted_rows;
          end if;
          if v_rows = 0 then
            insert into public.char_log (trigger_name, cur_user, sess_user, transition_rows)
              values (tg_name, current_user, session_user, 0);
            return null;
          end if;
          foreach v_parent in array v_parents
          loop
            select id into v_seen from public.char_parent where id = v_parent for no key update;
            select count(*) into v_final from public.char_child where parent_id = v_parent;
            insert into public.char_log
              (trigger_name, cur_user, sess_user, transition_rows, parent_id, final_rows, parent_visible)
              values (tg_name, current_user, session_user, v_rows, v_parent, v_final, v_seen is not null);
          end loop;
          return null;
        end $$;
        create trigger char_scope_insert after insert on public.char_child
          referencing new table as inserted_rows for each statement
          execute function public.char_scope_check();
        create trigger char_scope_delete after delete on public.char_child
          referencing old table as deleted_rows for each statement
          execute function public.char_scope_check();

        create function public.char_row_guard() returns trigger
        language plpgsql set search_path = '' as $$
        begin
          insert into public.char_log
            (trigger_name, cur_user, sess_user, transition_rows, parent_id, parent_visible)
            values (tg_name, current_user, session_user, 1, old.parent_id,
                    exists (select from public.char_parent where id = old.parent_id));
          return old;
        end $$;
        create trigger char_row_guard before delete on public.char_child
          for each row execute function public.char_row_guard();
        grant insert on public.char_log to krajozbior_owner;
      `);
    });
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  // One grand (collection) with one parent (event) holding `count` child rows, as the superuser.
  async function seed(count: number) {
    await admin$(`truncate public.char_log, public.char_child, public.char_parent,
      public.char_grand, public.char_place restart identity cascade`);
    const [grand] = await admin$<{ id: string }>(
      `insert into public.char_grand (owner_id) values ($1) returning id`,
      [user],
    );
    const [parent] = await admin$<{ id: string }>(
      `insert into public.char_parent (grand_id, owner_id) values ($1, $2) returning id`,
      [grand!.id, user],
    );
    const places = await admin$<{ id: string }>(
      `insert into public.char_place select from generate_series(1, $1::int) returning id`,
      [count * 2],
    );
    const ids = places.map((p) => p.id);

    await admin$(
      `insert into public.char_child (parent_id, place_id) select $1, unnest($2::uuid[])`,
      [parent!.id, ids.slice(0, count)],
    );
    await admin$(`truncate public.char_log`);

    return {
      grandId: grand!.id,
      parentId: parent!.id,
      current: ids.slice(0, count),
      fresh: ids.slice(count),
    };
  }

  beforeEach(async () => {
    await admin$(`truncate public.char_log`);
  });

  it("(a) a statement with a delete part and an insert part runs each trigger once, on the final state", async () => {
    const s = await seed(5);

    await inAppTransaction(db.urls.krajozbior_app, user, (tx) =>
      tx.query(
        `with removed as (
           delete from public.char_child where parent_id = $1 and place_id = any($2::uuid[]) returning 1
         ), added as (
           insert into public.char_child (parent_id, place_id)
           select $1, unnest($3::uuid[]) returning 1
         )
         update public.char_parent set status = 'announced' where id = $1`,
        [s.parentId, s.current, s.fresh],
      ),
    );

    const ins = await logOf("char_scope_insert");
    const del = await logOf("char_scope_delete");

    // One firing per trigger: one log row per distinct parent, and there is one parent.
    expect(ins).toHaveLength(1);
    expect(del).toHaveLength(1);
    expect(ins[0]).toMatchObject({ transition_rows: 5, final_rows: 5, parent_visible: true });
    expect(del[0]).toMatchObject({ transition_rows: 5, final_rows: 5, parent_visible: true });
    expect(ins[0]!.cur_user).toBe("krajozbior_app");
    expect(ins[0]!.sess_user).toBe("krajozbior_app");

    const [{ count }] = await admin$<{ count: string }>(
      `select count(*) from public.char_child where parent_id = $1 and place_id = any($2::uuid[])`,
      [s.parentId, s.fresh],
    );

    expect(Number(count)).toBe(5);
  });

  it("(b) merge with `when not matched by source then delete` runs each trigger once, on the final state", async () => {
    const s = await seed(5);

    await inAppTransaction(db.urls.krajozbior_app, user, (tx) =>
      tx.query(
        `merge into public.char_child t
         using (select $1::uuid as parent_id, p as place_id from unnest($2::uuid[]) as p) s
            on t.parent_id = s.parent_id and t.place_id = s.place_id
         when not matched by target then insert (parent_id, place_id) values (s.parent_id, s.place_id)
         when not matched by source and t.parent_id = $1 then delete`,
        [s.parentId, s.fresh],
      ),
    );

    const ins = await logOf("char_scope_insert");
    const del = await logOf("char_scope_delete");

    expect(ins).toHaveLength(1);
    expect(del).toHaveLength(1);
    expect(ins[0]).toMatchObject({ transition_rows: 5, final_rows: 5, parent_visible: true });
    expect(del[0]).toMatchObject({ transition_rows: 5, final_rows: 5, parent_visible: true });
  });

  it("(c) deleting the parent cascades: the statement trigger runs once at the end as the app role, the parent is gone", async () => {
    const s = await seed(4);

    await inAppTransaction(db.urls.krajozbior_app, user, (tx) =>
      tx.query(`delete from public.char_parent where id = $1`, [s.parentId]),
    );

    const del = await logOf("char_scope_delete");
    const rowLevel = await logOf("char_row_guard");

    expect(del).toHaveLength(1);
    expect(del[0]).toMatchObject({
      transition_rows: 4,
      final_rows: 0,
      parent_visible: false,
      cur_user: "krajozbior_app",
      sess_user: "krajozbior_app",
    });
    // The row-level `before delete` trigger of the same cascade runs as the table owner, which
    // is why D-E6-10 pkt 5 can read the rows of a cascade despite FORCE row security.
    expect(rowLevel).toHaveLength(4);
    expect(new Set(rowLevel.map((r) => r.cur_user))).toEqual(new Set(["krajozbior_owner"]));
    expect(new Set(rowLevel.map((r) => r.sess_user))).toEqual(new Set(["krajozbior_app"]));
  });

  it("(c) deleting the grandparent (collection) cascades through two levels with one firing", async () => {
    const s = await seed(3);

    await inAppTransaction(db.urls.krajozbior_app, user, (tx) =>
      tx.query(`delete from public.char_grand where id = $1`, [s.grandId]),
    );

    const del = await logOf("char_scope_delete");

    expect(del).toHaveLength(1);
    expect(del[0]).toMatchObject({
      transition_rows: 3,
      final_rows: 0,
      parent_visible: false,
      cur_user: "krajozbior_app",
    });
  });

  it("(c, M3) a cascade that leaves the parent in place: the trigger sees the parent row and locks it", async () => {
    const s = await seed(4);

    // Removing a place cascades into the child rows that point at it; the parent stays.
    await inAppTransaction(db.urls.krajozbior_app, user, (tx) =>
      tx.query(`delete from public.char_place where id = any($1::uuid[])`, [s.current.slice(0, 2)]),
    );

    const del = await logOf("char_scope_delete");

    expect(del).toHaveLength(1);
    expect(del[0]).toMatchObject({
      transition_rows: 2,
      final_rows: 2,
      parent_visible: true,
      cur_user: "krajozbior_app",
      sess_user: "krajozbior_app",
    });
    expect(del[0]!.parent_id).toBe(s.parentId);
  });

  it("(c, M3) the visibility is the one of the statement: another user does not see the parent", async () => {
    const s = await seed(2);

    await withClient(db.adminUrl, (client) =>
      client.query(
        `insert into public.char_child (parent_id, place_id) select $1, id from public.char_place
          where id <> all($2::uuid[]) limit 1`,
        [s.parentId, s.current],
      ),
    );
    await admin$(`truncate public.char_log`);

    // The other user cannot delete the child row of a parent they do not see, so nothing runs.
    const rows = await inAppTransaction(db.urls.krajozbior_app, otherUser, (tx) =>
      tx.query(`delete from public.char_child where parent_id = $1 returning 1`, [s.parentId]),
    );

    expect(rows).toHaveLength(0);

    // The statement fires the trigger anyway (zero rows): the transition table is empty.
    const del = await logOf("char_scope_delete");

    expect(del).toHaveLength(1);
    expect(del[0]).toMatchObject({ transition_rows: 0, parent_id: null });
  });

  it("(d, L2) the catalog shows exactly two statement-level after triggers with transition tables", async () => {
    const rows = await admin$<{
      tgname: string;
      is_row: boolean;
      is_before: boolean;
      insert_event: boolean;
      delete_event: boolean;
      tgnewtable: string | null;
      tgoldtable: string | null;
    }>(
      `select tgname, (tgtype & 1) = 1 as is_row, (tgtype & 2) = 2 as is_before,
              (tgtype & 4) = 4 as insert_event, (tgtype & 8) = 8 as delete_event,
              tgnewtable, tgoldtable
         from pg_trigger
        where tgrelid = 'public.char_child'::regclass and not tgisinternal
          and (tgtype & 1) = 0
        order by tgname`,
    );

    expect(rows).toEqual([
      {
        tgname: "char_scope_delete",
        is_row: false,
        is_before: false,
        insert_event: false,
        delete_event: true,
        tgnewtable: null,
        tgoldtable: "deleted_rows",
      },
      {
        tgname: "char_scope_insert",
        is_row: false,
        is_before: false,
        insert_event: true,
        delete_event: false,
        tgnewtable: "inserted_rows",
        tgoldtable: null,
      },
    ]);
  });
});
