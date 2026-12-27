import { randomUUID } from "node:crypto";

import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// Every table of the product, one row that is not public, and who may read it. The access tests of
// each feature say more about their own tables; this one says that no table is left out: a new
// table without an entry below fails, and so does a policy that starts to show or change the row
// for anybody else. Everything runs as krajozbior_app, the role of the application.
//
// Not checked here: INSERT (a private table fills in the owner itself, so an insert is legal and
// makes a row of one's own) and what the `security definer` functions let through. The tests of the
// features do that.

/** Who tries. "formerCurator" was a member of the organization of the rows and is not any more. */
const ACTORS = [
  "guest",
  "explorer",
  "otherExplorer",
  "curator",
  "otherCurator",
  "formerCurator",
  "administrator",
] as const;

type Actor = (typeof ACTORS)[number];

const users = Object.fromEntries(
  ACTORS.filter((actor) => actor !== "guest").map((actor) => [actor, randomUUID()]),
) as Record<Exclude<Actor, "guest">, string>;

const id = {
  organization: randomUUID(),
  otherOrganization: randomUUID(),
  suspended: randomUUID(),
  collection: randomUUID(),
  place: randomUUID(),
  event: randomUUID(),
  photo: randomUUID(),
  news: randomUUID(),
  audit: randomUUID(),
  application: randomUUID(),
  report: randomUUID(),
  digest: randomUUID(),
  visit: randomUUID(),
  card: randomUUID(),
  ownCollection: randomUUID(),
  ownItem: randomUUID(),
};

type Entry = Readonly<{
  /** The columns that name the row. */
  row: Readonly<Record<string, string>>;
  /** Who reads the row with a plain query; everybody else gets no row. */
  readers: readonly Actor[];
  /** The application has no privilege on the table at all: a query ends with an error. */
  closed?: true;
}>;

const own: readonly Actor[] = ["explorer"];
const team: readonly Actor[] = ["curator"];

// A new table gets a row in `seed` and an entry here, with the class of its data in
// docs/data-isolation.md. A wider list of readers is a security decision.
const MATRIX: Readonly<Record<string, Entry>> = {
  // Private: only the person the row belongs to.
  account_settings: { row: { user_id: users.explorer }, readers: own },
  curator_applications: { row: { id: id.application }, readers: own },
  legendary_cards: { row: { id: id.card }, readers: own },
  profiles: { row: { user_id: users.explorer }, readers: own },
  saved_collections: {
    row: { user_id: users.explorer, collection_id: id.collection },
    readers: own,
  },
  terms_acceptance: { row: { user_id: users.explorer }, readers: own },
  user_collection_items: { row: { id: id.ownItem }, readers: own },
  user_collections: { row: { id: id.ownCollection }, readers: own },
  visits: { row: { id: id.visit }, readers: own },
  want_to_see_places: { row: { user_id: users.explorer, place_id: id.place }, readers: own },
  // The curator reads reports only through functions, which hide the author's account.
  place_reports: { row: { id: id.report }, readers: own },

  // Of an organization: a draft that was never published, and what belongs to it.
  catalog_import_keys: {
    row: { organization_id: id.organization, entity_id: id.place },
    readers: team,
  },
  collection_event_places: { row: { event_id: id.event, place_id: id.place }, readers: team },
  collection_events: { row: { id: id.event }, readers: team },
  collection_places: { row: { collection_id: id.collection, place_id: id.place }, readers: team },
  collections: { row: { id: id.collection }, readers: team },
  place_photos: { row: { id: id.photo }, readers: team },
  place_sources: { row: { place_id: id.place }, readers: team },
  places: { row: { id: id.place }, readers: team },
  // An approved organization is public; a suspended one is seen by its members.
  organizations: { row: { id: id.suspended }, readers: team },
  // A member sees the own membership only.
  organization_members: {
    row: { organization_id: id.organization, user_id: users.curator },
    readers: team,
  },
  report_digest_optouts: {
    row: { organization_id: id.organization, user_id: users.curator },
    readers: team,
  },

  // Written by an operator: nobody reads a draft of the news through the application.
  news_posts: { row: { id: id.news }, readers: [] },
  operations_audit: { row: { id: id.audit }, readers: [], closed: true },
  report_digests: { row: { id: id.digest }, readers: [], closed: true },
};

// Tables that hold no data of a person or an organization.
const WITHOUT_ENTRY: Readonly<Record<string, string>> = {
  mikro_orm_migrations: "bookkeeping of the migrations, no privileges for the application",
};

// One row of each table, put in by the superuser. The triggers are off: they guard how the
// application changes rows (tested elsewhere), and here only the policies matter. The checks of
// the columns stay on.
async function seed(client: Client) {
  const insert = async (table: string, values: Readonly<Record<string, unknown>>) => {
    const columns = Object.keys(values);

    await client.query(
      `insert into ${table} (${columns.join(", ")})
       values (${columns.map((_, index) => `$${index + 1}`).join(", ")})`,
      Object.values(values),
    );
  };
  const now = new Date();
  const later = new Date(now.getTime() + 2 * 60 * 60 * 1000);

  await client.query("begin");
  await client.query("set local session_replication_role = replica");

  for (const [name, user] of Object.entries(users)) {
    await insert("auth.users", {
      id: user,
      name,
      email: `${name}@example.com`,
      role: name === "administrator" ? "admin" : "user",
    });
  }

  for (const [organization, slug, status] of [
    [id.organization, "gmina", "approved"],
    [id.otherOrganization, "inna-gmina", "approved"],
    [id.suspended, "zawieszona", "suspended"],
  ]) {
    await insert("organizations", {
      id: organization,
      name: slug,
      slug,
      kind: "municipality",
      status,
    });
  }
  for (const [organization, member] of [
    [id.organization, users.curator],
    [id.suspended, users.curator],
    [id.otherOrganization, users.otherCurator],
    [id.organization, users.formerCurator],
  ]) {
    await insert("organization_members", { organization_id: organization, user_id: member });
  }

  const ofOrganization = { organization_id: id.organization };

  await insert("collections", {
    id: id.collection,
    ...ofOrganization,
    slug: "szkic",
    title: "Szkic",
    region: "pomorskie",
  });
  await insert("places", {
    id: id.place,
    ...ofOrganization,
    name: "Miejsce",
    latitude: 54,
    longitude: 18,
  });
  await insert("collection_places", {
    collection_id: id.collection,
    place_id: id.place,
    ...ofOrganization,
    position: 1,
  });
  await insert("place_sources", {
    place_id: id.place,
    ...ofOrganization,
    description_method: "curator",
    attribution: "Redakcja",
    retrieved_at: now,
  });
  await insert("place_photos", {
    id: id.photo,
    place_id: id.place,
    ...ofOrganization,
    position: 1,
    file_state: "pending_fetch",
    alt_text: "Most",
    source_kind: "commons_import",
    author_text: "Autor",
    source_url: "https://commons.wikimedia.org/wiki/File:Most.jpg",
    commons_file: "Most.jpg",
    license_code: "cc0-1.0",
    license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
    license_label: "CC0 1.0",
    rights_statement: "commons",
    created_by: null,
  });
  await insert("catalog_import_keys", {
    ...ofOrganization,
    entity_kind: "place",
    import_key: "proba:1",
    entity_id: id.place,
    batch_id: "proba",
    imported_version: 1,
  });
  await insert("collection_events", {
    id: id.event,
    collection_id: id.collection,
    ...ofOrganization,
    name: "Noc Muzeów",
    starts_at: now,
    ends_at: later,
    scope: "selected_places",
  });
  await insert("collection_event_places", {
    event_id: id.event,
    place_id: id.place,
    ...ofOrganization,
  });
  await insert("news_posts", {
    id: id.news,
    ...ofOrganization,
    slug: "szkic",
    kind: "guide",
    title: "Szkic aktualności",
    lead: "Wstęp",
  });
  await insert("report_digests", {
    id: id.digest,
    ...ofOrganization,
    digest_date: "2026-12-01",
    cutoff_at: now,
    new_count: 1,
    open_count: 1,
    recipients: 1,
  });
  await insert("report_digest_optouts", { ...ofOrganization, user_id: users.curator });
  await insert("operations_audit", {
    id: id.audit,
    operation: "grant_curator",
    operator_label: "operator",
    outcome: "applied",
    reason: "test",
    recorded_by: "krajozbior_ops",
    transaction_id: "1",
  });

  const ofExplorer = { user_id: users.explorer };

  await insert("account_settings", { ...ofExplorer, theme: "dark" });
  await insert("profiles", { ...ofExplorer, first_name: "Anna" });
  await insert("terms_acceptance", { ...ofExplorer, terms_version: "1.2" });
  await insert("saved_collections", { ...ofExplorer, collection_id: id.collection });
  await insert("want_to_see_places", { ...ofExplorer, place_id: id.place });
  await insert("visits", {
    id: id.visit,
    ...ofExplorer,
    place_id: id.place,
    kind: "past",
    date_precision: "unknown",
  });
  await insert("legendary_cards", {
    id: id.card,
    ...ofExplorer,
    event_name: "Noc Muzeów",
    collection_title: "Kolekcja",
    place_name: "Miejsce",
    card_category: "krajozbior",
    event_starts_at: now,
    event_ends_at: later,
    granted_at: now,
  });
  await insert("user_collections", {
    id: id.ownCollection,
    owner_user_id: users.explorer,
    title: "Moja kolekcja",
    region: "pomorskie",
  });
  await insert("user_collection_items", {
    id: id.ownItem,
    user_collection_id: id.ownCollection,
    place_id: id.place,
    place_name_snapshot: "Miejsce",
    position: 1,
  });
  await insert("curator_applications", {
    id: id.application,
    applicant_user_id: users.explorer,
    organization_name: "Gmina",
    organization_kind: "municipality",
    applicant_role: "Pracownik",
    contact: "kontakt@example.com",
  });
  await insert("place_reports", {
    id: id.report,
    ...ofOrganization,
    place_id: id.place,
    place_name_snapshot: "Miejsce",
    author_id: users.explorer,
    category: "closed",
  });

  // Taken away the way an operator does it, with everything else left as it was.
  await client.query("delete from organization_members where user_id = $1", [users.formerCurator]);
  await client.query("commit");
}

/** "reached": a row was found and only a rule of its values stopped the statement. */
type Outcome = "nothing" | "refused" | "reached" | number;

// One statement as the actor, undone at once.
async function attempt(
  client: Client,
  actor: Actor,
  sql: string,
  params: readonly unknown[],
): Promise<Outcome> {
  await client.query("begin");
  try {
    await client.query("select set_config('app.user_id', $1, true)", [
      actor === "guest" ? "" : users[actor],
    ]);

    const { rowCount } = await client.query(sql, [...params]);

    return rowCount === null || rowCount === 0 ? "nothing" : rowCount;
  } catch (error) {
    const { code = "" } = error as { code?: string };

    // insufficient_privilege: no grant, or the row would leave the policy.
    if (code === "42501") return "refused";
    // A broken constraint (class 23) or an exception of a trigger: the policies let the row through.
    if (/^23|^P0001$/.test(code)) return "reached";
    throw error;
  } finally {
    await client.query("rollback");
  }
}

const condition = (row: Entry["row"]) =>
  Object.keys(row)
    .map((column, index) => `"${column}" = $${index + 1}`)
    .join(" and ");

/** What the table lets through against its entry, in words; an empty list is what we want. */
async function leaks(
  client: Client,
  table: string,
  { row, readers, closed }: Entry,
  columns: readonly string[],
): Promise<string[]> {
  const found: string[] = [];
  const where = condition(row);
  const params = Object.values(row);

  for (const actor of ACTORS) {
    const read = await attempt(client, actor, `select 1 from "${table}" where ${where}`, params);
    const expected: Outcome = readers.includes(actor) ? 1 : closed ? "refused" : "nothing";

    if (read !== expected) {
      found.push(`${table}: ${actor} reads ${read}, expected ${expected}`);
    }

    if (readers.includes(actor)) continue;

    const passes = (outcome: Outcome) => outcome !== "nothing" && outcome !== "refused";

    // Without a condition and without reading a column: PostgreSQL then asks only the policies of
    // the change, so a policy that is too wide shows even when the row itself cannot be read. The
    // seed gives these actors no row of their own that they may change. Column by column: the
    // application may change some columns only, and one of them is enough.
    for (const column of columns) {
      if (passes(await attempt(client, actor, `update "${table}" set "${column}" = default`, []))) {
        found.push(`${table}: ${actor} changes ${column}`);
      }
    }

    if (passes(await attempt(client, actor, `delete from "${table}"`, []))) {
      found.push(`${table}: ${actor} deletes the row`);
    }
  }

  return found;
}

const productTables = async (client: Client) =>
  (
    await client.query<{ name: string }>(
      `select case when n.nspname = 'public' then c.relname else n.nspname || '.' || c.relname end as name
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace
        where c.relkind in ('r', 'p')
          and n.nspname not in ('pg_catalog', 'information_schema', 'auth')
          and n.nspname not like 'pg\\_%'
        order by 1`,
    )
  ).rows.map(({ name }) => name);

const withoutEntry = async (client: Client) =>
  (await productTables(client)).filter((name) => !(name in MATRIX) && !(name in WITHOUT_ENTRY));

// The columns that can be set: a generated one refuses every UPDATE, so it proves nothing.
const columnsOf = async (client: Client, table: string) =>
  (
    await client.query<{ name: string }>(
      `select attname as name from pg_attribute
        where attrelid = to_regclass($1) and attnum > 0 and not attisdropped and attgenerated = ''`,
      [`public.${table}`],
    )
  ).rows.map(({ name }) => name);

let db: ScratchDatabase;

describe("who reads and changes the rows of every table", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_table_access_matrix");
    await db.migrate();
    await withClient(db.adminUrl, seed);
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
  });

  it("has an entry for every table", async () => {
    await withClient(db.adminUrl, async (client) => {
      expect(await withoutEntry(client), "add the table to MATRIX and to `seed`").toEqual([]);

      const tables = await productTables(client);

      expect(
        [...Object.keys(MATRIX), ...Object.keys(WITHOUT_ENTRY)].filter(
          (name) => !tables.includes(name),
        ),
        "an entry of a table that is gone",
      ).toEqual([]);

      // Without its row a table would pass whatever its policies say.
      for (const [table, { row }] of Object.entries(MATRIX)) {
        const { rowCount } = await client.query(
          `select 1 from "${table}" where ${condition(row)}`,
          Object.values(row),
        );

        expect(rowCount, table).toBe(1);
      }
    });
  });

  it.each(Object.keys(MATRIX))("%s: only its readers", async (table) => {
    const columns = await withClient(db.adminUrl, (client) => columnsOf(client, table));

    expect(columns.length).toBeGreaterThan(0);
    expect(
      await withClient(db.urls.krajozbior_app, (client) =>
        leaks(client, table, MATRIX[table]!, columns),
      ),
    ).toEqual([]);
  });

  it("notices a table without an entry, a policy that is too wide and one that is too narrow", async () => {
    await withClient(db.urls.krajozbior_owner, (client) =>
      client.query(`
        create table public.integration_new_table (id int);
        create policy integration_wide_read on public.visits
          for select to krajozbior_app using (true);
        create policy integration_wide_change on public.collections
          for update to krajozbior_app using (true) with check (true);
        create policy integration_wide_delete on public.want_to_see_places
          for delete to krajozbior_app using (true);
        create policy integration_narrow on public.profiles
          as restrictive for select to krajozbior_app using (false);
      `),
    );

    try {
      const check = (table: string, columns: readonly string[]) =>
        withClient(db.urls.krajozbior_app, (client) =>
          leaks(client, table, MATRIX[table]!, columns),
        );

      expect(await withClient(db.adminUrl, withoutEntry)).toEqual(["integration_new_table"]);
      expect(await check("visits", ["id"])).toContain("visits: guest reads 1, expected nothing");
      // Neither of the two shows the row: only a change without a condition finds them.
      expect(await check("collections", ["title"])).toContain(
        "collections: otherCurator changes title",
      );
      expect(await check("want_to_see_places", ["user_id"])).toContain(
        "want_to_see_places: guest deletes the row",
      );
      expect(await check("profiles", ["user_id"])).toEqual([
        "profiles: explorer reads nothing, expected 1",
      ]);
    } finally {
      await withClient(db.urls.krajozbior_owner, (client) =>
        client.query(`
          drop table public.integration_new_table;
          drop policy integration_wide_read on public.visits;
          drop policy integration_wide_change on public.collections;
          drop policy integration_wide_delete on public.want_to_see_places;
          drop policy integration_narrow on public.profiles;
        `),
      );
    }
  });
});
