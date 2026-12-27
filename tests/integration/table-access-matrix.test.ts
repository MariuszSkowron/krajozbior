import { randomUUID } from "node:crypto";

import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// Every table of the product, its rows, and who may read, change and delete them. The access tests
// of each feature say more about their own tables; this one says that no table is left out: a new
// table without an entry below fails, and so does a policy that starts to let somebody else in.
// Everything runs with the privileges of krajozbior_app, the role of the application.
//
// Not checked here: INSERT, which columns those who may change a row may set, and what the
// `security definer` functions let through. A new table still needs the tests of section 7 of
// docs/data-isolation.md. Views are watched by rls-coverage.test.ts.

/** Who tries. "formerCurator" was a member of the organization of the rows and is not any more. */
const ACTORS = [
  "guest",
  "explorer",
  "otherExplorer",
  "curator",
  "otherCurator",
  "formerCurator",
  "suspendedCurator",
  "administrator",
] as const;

type Actor = (typeof ACTORS)[number];

const users = Object.fromEntries(
  ACTORS.filter((actor) => actor !== "guest").map((actor) => [actor, randomUUID()]),
) as Record<Exclude<Actor, "guest">, string>;

const organization = { approved: randomUUID(), other: randomUUID(), suspended: randomUUID() };

// A collection with a place, a photo and an event. Many policies ask whether it is published, so
// there is a draft and a published one, and one that is published by a suspended organization.
const contentIds = () => ({
  collection: randomUUID(),
  place: randomUUID(),
  photo: randomUUID(),
  event: randomUUID(),
});
const content = { draft: contentIds(), published: contentIds(), suspended: contentIds() };

const id = {
  loosePlace: randomUUID(),
  newsDraft: randomUUID(),
  newsPublished: randomUUID(),
  audit: randomUUID(),
  application: randomUUID(),
  report: randomUUID(),
  digest: randomUUID(),
  visit: randomUUID(),
  card: randomUUID(),
  ownCollection: randomUUID(),
  ownItem: randomUUID(),
};

const everyone: readonly Actor[] = ACTORS;
const nobody: readonly Actor[] = [];
const owner: readonly Actor[] = ["explorer"];
const team: readonly Actor[] = ["curator"];

type Row = Readonly<{
  /** The columns that name the row. */
  key: Readonly<Record<string, string>>;
  /** Who reads the row with a plain query; everybody else gets no row. */
  readers: readonly Actor[];
}>;

type Entry = Readonly<{
  rows: readonly Row[];
  /** Who may change some row of the table, in some column. */
  updaters: readonly Actor[];
  /** Who may delete some row of the table. */
  deleters: readonly Actor[];
  /** The application has no privilege on the table or on any of its columns. */
  closed?: true;
}>;

/** The rows of a draft, of what is published, and of a suspended organization. */
const contentRows = (
  key: (ids: ReturnType<typeof contentIds>) => Row["key"],
  readersOfPublished = everyone,
): readonly Row[] => [
  { key: key(content.draft), readers: team },
  { key: key(content.published), readers: readersOfPublished },
  { key: key(content.suspended), readers: nobody },
];

// A new table gets its rows in `seed` and an entry here, with the class of its data in
// docs/data-isolation.md. A longer list of people is a security decision.
const MATRIX: Readonly<Record<string, Entry>> = {
  // Private: only the person the row belongs to.
  account_settings: {
    rows: [{ key: { user_id: users.explorer }, readers: owner }],
    updaters: owner,
    deleters: nobody,
  },
  curator_applications: {
    rows: [{ key: { id: id.application }, readers: owner }],
    updaters: nobody,
    deleters: owner,
  },
  legendary_cards: {
    rows: [{ key: { id: id.card }, readers: owner }],
    updaters: owner,
    deleters: nobody,
  },
  profiles: {
    rows: [{ key: { user_id: users.explorer }, readers: owner }],
    updaters: owner,
    deleters: nobody,
  },
  saved_collections: {
    rows: [{ key: { user_id: users.explorer }, readers: owner }],
    updaters: nobody,
    deleters: owner,
  },
  terms_acceptance: {
    rows: [{ key: { user_id: users.explorer }, readers: owner }],
    updaters: nobody,
    deleters: nobody,
  },
  user_collection_items: {
    rows: [{ key: { id: id.ownItem }, readers: owner }],
    updaters: nobody,
    deleters: owner,
  },
  user_collections: {
    rows: [{ key: { id: id.ownCollection }, readers: owner }],
    updaters: owner,
    deleters: owner,
  },
  visits: {
    rows: [{ key: { id: id.visit }, readers: owner }],
    updaters: nobody,
    deleters: owner,
  },
  want_to_see_places: {
    rows: [{ key: { user_id: users.explorer }, readers: owner }],
    updaters: nobody,
    deleters: owner,
  },
  // The curator reads and decides reports only through functions, which hide the author's account.
  place_reports: {
    rows: [{ key: { id: id.report }, readers: owner }],
    updaters: nobody,
    deleters: nobody,
  },

  // Of an organization: public once published, unless the organization is suspended.
  collections: {
    rows: contentRows((ids) => ({ id: ids.collection })),
    updaters: team,
    deleters: team,
  },
  places: {
    // The last one is in no collection: the only kind of place that may be deleted.
    rows: [
      ...contentRows((ids) => ({ id: ids.place })),
      { key: { id: id.loosePlace }, readers: team },
    ],
    updaters: team,
    deleters: team,
  },
  collection_places: {
    rows: contentRows((ids) => ({ collection_id: ids.collection, place_id: ids.place })),
    updaters: team,
    deleters: team,
  },
  place_sources: {
    rows: contentRows((ids) => ({ place_id: ids.place })),
    updaters: team,
    deleters: nobody,
  },
  place_photos: {
    rows: contentRows((ids) => ({ id: ids.photo })),
    updaters: team,
    deleters: team,
  },
  collection_events: {
    rows: contentRows((ids) => ({ id: ids.event })),
    updaters: team,
    deleters: team,
  },
  collection_event_places: {
    rows: contentRows((ids) => ({ event_id: ids.event, place_id: ids.place })),
    updaters: nobody,
    deleters: team,
  },
  // Which row came from which key of a file is nobody else's business, also after publication.
  catalog_import_keys: {
    rows: contentRows((ids) => ({ entity_id: ids.place }), team),
    updaters: team,
    deleters: team,
  },
  // A suspended organization is seen by its members only.
  organizations: {
    rows: [
      { key: { id: organization.approved }, readers: everyone },
      { key: { id: organization.suspended }, readers: ["suspendedCurator"] },
    ],
    updaters: nobody,
    deleters: nobody,
  },
  // A member sees the own membership only.
  organization_members: {
    rows: [
      { key: { user_id: users.curator }, readers: team },
      { key: { user_id: users.suspendedCurator }, readers: ["suspendedCurator"] },
    ],
    updaters: nobody,
    deleters: nobody,
  },
  report_digest_optouts: {
    rows: [{ key: { user_id: users.curator }, readers: team }],
    updaters: nobody,
    deleters: team,
  },

  // Written by an operator.
  news_posts: {
    rows: [
      { key: { id: id.newsDraft }, readers: nobody },
      { key: { id: id.newsPublished }, readers: everyone },
    ],
    updaters: nobody,
    deleters: nobody,
  },
  operations_audit: {
    rows: [{ key: { id: id.audit }, readers: nobody }],
    updaters: nobody,
    deleters: nobody,
    closed: true,
  },
  report_digests: {
    rows: [{ key: { id: id.digest }, readers: nobody }],
    updaters: nobody,
    deleters: nobody,
    closed: true,
  },
};

// Tables that hold no data of a person or an organization.
const WITHOUT_ENTRY: Readonly<Record<string, string>> = {
  mikro_orm_migrations: "bookkeeping of the migrations, no privileges for the application",
};

type Insert = (table: string, values: Readonly<Record<string, unknown>>) => Promise<void>;

const now = new Date();
const later = new Date(now.getTime() + 2 * 60 * 60 * 1000);

async function seedContent(
  insert: Insert,
  name: string,
  ids: ReturnType<typeof contentIds>,
  organizationId: string,
  published: boolean,
) {
  const of = { organization_id: organizationId };

  await insert("collections", {
    id: ids.collection,
    ...of,
    slug: name,
    title: name,
    region: "pomorskie",
    ...(published ? { status: "published", first_published_at: now, published_at: now } : {}),
  });
  await insert("places", { id: ids.place, ...of, name, latitude: 54, longitude: 18 });
  await insert("collection_places", {
    collection_id: ids.collection,
    place_id: ids.place,
    ...of,
    position: 1,
  });
  await insert("place_sources", {
    place_id: ids.place,
    ...of,
    description_method: "curator",
    attribution: "Redakcja",
    retrieved_at: now,
  });
  await insert("place_photos", {
    id: ids.photo,
    place_id: ids.place,
    ...of,
    position: 1,
    file_state: "ready",
    storage_key: randomUUID(),
    width: 1200,
    height: 800,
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
    ...of,
    entity_kind: "place",
    import_key: `proba:${name}`,
    entity_id: ids.place,
    batch_id: "proba",
    imported_version: 1,
  });
  await insert("collection_events", {
    id: ids.event,
    collection_id: ids.collection,
    ...of,
    name: "Noc Muzeów",
    starts_at: now,
    ends_at: later,
    scope: "selected_places",
    ...(published ? { status: "announced", expected_attendance: "up_to_100" } : {}),
  });
  await insert("collection_event_places", { event_id: ids.event, place_id: ids.place, ...of });
}

// Rows the application itself could have made, put in by the superuser: what an explorer saved
// points at what is published, as the policies of INSERT demand. The triggers are off, because
// they guard how a row changes; the checks of the columns stay on.
async function seed(client: Client) {
  const insert: Insert = async (table, values) => {
    const columns = Object.keys(values);

    await client.query(
      `insert into ${table} (${columns.join(", ")})
       values (${columns.map((_, index) => `$${index + 1}`).join(", ")})`,
      Object.values(values),
    );
  };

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
  for (const [slug, organizationId] of Object.entries(organization)) {
    await insert("organizations", {
      id: organizationId,
      name: slug,
      slug,
      kind: "municipality",
      status: slug === "suspended" ? "suspended" : "approved",
    });
  }
  for (const [organizationId, member] of [
    [organization.approved, users.curator],
    [organization.approved, users.formerCurator],
    [organization.other, users.otherCurator],
    [organization.suspended, users.suspendedCurator],
  ]) {
    await insert("organization_members", { organization_id: organizationId, user_id: member });
  }

  await seedContent(insert, "draft", content.draft, organization.approved, false);
  await seedContent(insert, "published", content.published, organization.approved, true);
  await seedContent(insert, "suspended", content.suspended, organization.suspended, true);

  const ofOrganization = { organization_id: organization.approved };

  await insert("places", {
    id: id.loosePlace,
    ...ofOrganization,
    name: "Poza kolekcją",
    latitude: 54,
    longitude: 18,
  });
  await insert("news_posts", {
    id: id.newsDraft,
    ...ofOrganization,
    slug: "szkic",
    kind: "guide",
    title: "Szkic aktualności",
    lead: "Wstęp",
  });
  await insert("news_posts", {
    id: id.newsPublished,
    ...ofOrganization,
    slug: "aktualnosc",
    kind: "guide",
    title: "Aktualność",
    lead: "Wstęp",
    status: "published",
    first_published_at: now,
    published_at: now,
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
  const { collection, place, event } = content.published;

  await insert("account_settings", { ...ofExplorer, theme: "dark" });
  await insert("profiles", { ...ofExplorer, first_name: "Anna" });
  await insert("terms_acceptance", { ...ofExplorer, terms_version: "1.2" });
  await insert("saved_collections", { ...ofExplorer, collection_id: collection });
  await insert("want_to_see_places", { ...ofExplorer, place_id: place });
  await insert("visits", {
    id: id.visit,
    ...ofExplorer,
    place_id: place,
    kind: "past",
    date_precision: "unknown",
  });
  await insert("legendary_cards", {
    id: id.card,
    ...ofExplorer,
    event_id: event,
    place_id: place,
    collection_id: collection,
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
    place_id: place,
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
    place_id: place,
    place_name_snapshot: "Miejsce",
    author_id: users.explorer,
    category: "closed",
  });

  // Taken away the way an operator does it, with everything else left as it was.
  await client.query("delete from organization_members where user_id = $1", [users.formerCurator]);
  await client.query("commit");
}

/**
 * "refused": no privilege. "reached": the policies let a row through, and only its new value was
 * refused (a constraint, a trigger, WITH CHECK), so another value may pass.
 */
type Outcome = "nothing" | "refused" | "reached" | number;

// One statement as the actor, undone at once. The caller has opened a transaction.
async function attempt(
  client: Client,
  actor: Actor,
  sql: string,
  params: readonly unknown[] = [],
): Promise<Outcome> {
  await client.query("savepoint attempt");
  try {
    await client.query("select set_config('app.user_id', $1, true)", [
      actor === "guest" ? "" : users[actor],
    ]);

    const { rowCount } = await client.query(sql, [...params]);

    return rowCount === null || rowCount === 0 ? "nothing" : rowCount;
  } catch (error) {
    const {
      code = "",
      routine,
      where,
    } = error as { code?: string; routine?: string; where?: string };

    // 42501 is also the code of WITH CHECK, and of a trigger (its own refusal or a function it may
    // not call, then with the place in `where`): those come after a row was found.
    if (code === "42501") {
      return routine === "aclcheck_error" && where === undefined ? "refused" : "reached";
    }
    // The rest of class 42 is a mistake of this file; a lost connection has no such code.
    if (!/^[0-9A-Z]{5}$/.test(code) || code.startsWith("42")) throw error;

    return "reached";
  } finally {
    await client.query("rollback to savepoint attempt");
  }
}

const passes = (outcome: Outcome) => outcome !== "nothing" && outcome !== "refused";

const condition = (key: Row["key"]) =>
  Object.keys(key)
    .map((column, index) => `"${column}" = $${index + 1}`)
    .join(" and ");

// The columns that can be set: a generated one refuses every UPDATE, so it proves nothing.
const columnsOf = async (client: Client, table: string) =>
  (
    await client.query<{ name: string }>(
      `select attname as name from pg_attribute
        where attrelid = to_regclass($1) and attnum > 0 and not attisdropped and attgenerated = ''`,
      [`public.${table}`],
    )
  ).rows.map(({ name }) => name);

/** Where the table differs from its entry, in words; an empty list is what we want. */
async function differences(client: Client, table: string): Promise<string[]> {
  const { rows, updaters, deleters, closed } = MATRIX[table]!;
  const found: string[] = [];
  const columns = await columnsOf(client, table);

  if (columns.length === 0) found.push(`${table}: no columns found`);

  // TRUNCATE asks no policy at all; the other two let a role build on the table.
  const { rows: privileges } = await client.query<{ more: boolean; any: boolean }>(
    `select has_table_privilege('krajozbior_app', $1, 'truncate, references, trigger') as more,
            has_table_privilege('krajozbior_app', $1, 'select, insert, update, delete')
              or has_any_column_privilege('krajozbior_app', $1, 'select, insert, update') as any`,
    [`public.${table}`],
  );

  if (privileges[0]!.more) found.push(`${table}: the application may TRUNCATE or more`);
  if (closed && privileges[0]!.any) found.push(`${table}: the application has a privilege`);

  for (const actor of ACTORS) {
    for (const { key, readers } of rows) {
      const read = await attempt(
        client,
        actor,
        `select 1 from "${table}" where ${condition(key)}`,
        Object.values(key),
      );
      const expected: Outcome = readers.includes(actor) ? 1 : closed ? "refused" : "nothing";

      if (read !== expected) {
        found.push(
          `${table}: ${actor} reads ${read}, expected ${expected} (${JSON.stringify(key)})`,
        );
      }
    }

    // Without a condition and without reading a column: PostgreSQL then asks only the policies of
    // the change, so a policy that is too wide shows even when the row itself cannot be read.
    // Column by column: the application may change some columns only, and one of them is enough.
    const changed: string[] = [];

    for (const column of columns) {
      if (passes(await attempt(client, actor, `update "${table}" set "${column}" = default`))) {
        changed.push(column);
      }
    }
    if (changed.length > 0 !== updaters.includes(actor)) {
      found.push(`${table}: ${actor} changes ${changed.join(", ") || "nothing"}`);
    }

    const deletes = passes(await attempt(client, actor, `delete from "${table}"`));

    if (deletes !== deleters.includes(actor)) {
      found.push(`${table}: ${actor} ${deletes ? "deletes" : "does not delete"}`);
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

// Mistakes in the database, each with what the check of the table must then say. A mistake lives
// in a transaction that is rolled back.
const IN_PUBLISHED = `exists (
  select from public.collection_places cp join public.collections c on c.id = cp.collection_id
   where cp.place_id = %.place_id and c.status = 'published')`;

const MISTAKES: readonly (readonly [name: string, table: string, sql: string, says: string])[] = [
  [
    "everybody reads the visits in published places",
    "visits",
    `create policy mistake on visits for select to krajozbior_app
       using (${IN_PUBLISHED.replace("%", "visits")})`,
    "guest reads 1, expected nothing",
  ],
  [
    "everybody uncovers a card",
    "legendary_cards",
    `create policy mistake on legendary_cards for update to krajozbior_app
       using (true) with check (opened_at is not null)`,
    "otherExplorer changes opened_at",
  ],
  [
    "everybody takes over a visit",
    "visits",
    `grant update (user_id) on visits to krajozbior_app;
     create policy mistake on visits for update to krajozbior_app
       using (true) with check (user_id = (select app_current_user_id()))`,
    "otherExplorer changes user_id",
  ],
  [
    "everybody changes a published collection",
    "collections",
    `create policy mistake on collections for update to krajozbior_app
       using (status = 'published') with check (true)`,
    "otherCurator changes ",
  ],
  [
    "everybody deletes from a list",
    "want_to_see_places",
    `create policy mistake on want_to_see_places for delete to krajozbior_app using (true)`,
    "guest deletes",
  ],
  [
    "a member of a suspended organization keeps the rights",
    "places",
    `create policy mistake on places to krajozbior_app using (exists (
       select from organization_members m where m.organization_id = places.organization_id
         and m.user_id = (select app_current_user_id())))`,
    "suspendedCurator changes ",
  ],
  [
    "an applicant decides the own application",
    "curator_applications",
    `grant update (status) on curator_applications to krajozbior_app;
     create policy mistake on curator_applications for update to krajozbior_app
       using (applicant_user_id = (select app_current_user_id()))`,
    "explorer changes status",
  ],
  [
    "a column of a closed table is readable",
    "operations_audit",
    `grant select (reason) on operations_audit to krajozbior_app`,
    "the application has a privilege",
  ],
  [
    "the application may empty a table",
    "saved_collections",
    `grant truncate on saved_collections to krajozbior_app`,
    "the application may TRUNCATE or more",
  ],
  [
    "a new column that everybody may change",
    "news_posts",
    `alter table news_posts add column views integer not null default 0;
     grant update (views) on news_posts to krajozbior_app;
     create policy mistake on news_posts for update to krajozbior_app using (true)`,
    "guest changes views",
  ],
  [
    "a policy hides the row from its owner",
    "profiles",
    `create policy mistake on profiles as restrictive for select to krajozbior_app using (false)`,
    "explorer reads nothing, expected 1",
  ],
];

let db: ScratchDatabase;

// One transaction, never committed, with the privileges of the application.
async function asApplication<T>(
  before: string | null,
  work: (client: Client) => Promise<T>,
): Promise<T> {
  // A mistake needs the owner of the tables first, so the superuser makes it and steps down.
  return withClient(before === null ? db.urls.krajozbior_app : db.adminUrl, async (client) => {
    await client.query("begin");
    if (before !== null) {
      await client.query(before);
      await client.query("set local role krajozbior_app");
    }

    const result = await work(client);

    await client.query("rollback");

    return result;
  });
}

describe("who reads, changes and deletes the rows of every table", () => {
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
      for (const [table, { rows }] of Object.entries(MATRIX)) {
        for (const { key } of rows) {
          const { rowCount } = await client.query(
            `select 1 from "${table}" where ${condition(key)}`,
            Object.values(key),
          );

          expect(rowCount, `${table} ${JSON.stringify(key)}`).toBe(1);
        }
      }

      for (const table of Object.keys(WITHOUT_ENTRY)) {
        const { rows } = await client.query<{ any: boolean }>(
          `select has_table_privilege('krajozbior_app', $1,
                    'select, insert, update, delete, truncate, references, trigger')
                  or has_any_column_privilege('krajozbior_app', $1, 'select, insert, update') as any`,
          [`public.${table}`],
        );

        expect(rows[0]!.any, table).toBe(false);
      }
    });
  });

  it.each(Object.keys(MATRIX))("%s: as in its entry", async (table) => {
    expect(await asApplication(null, (client) => differences(client, table))).toEqual([]);
  });

  it("notices a table without an entry", async () => {
    await withClient(db.adminUrl, async (client) => {
      await client.query("begin");
      await client.query("create table public.integration_new_table (id int)");
      expect(await withoutEntry(client)).toEqual(["integration_new_table"]);
      await client.query("rollback");
    });
  });

  it.each(MISTAKES)("notices that %s", async (_name, table, sql, says) => {
    const found = await asApplication(sql, (client) => differences(client, table));

    expect(found.join("\n")).toContain(`${table}: ${says}`);
  });
});
