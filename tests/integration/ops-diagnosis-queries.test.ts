import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// K3 (review A, M1): the survey of sensitive places in `-Diagnoza` (queries A-D of remote.sh) runs on
// a migrated database. The text of the queries is read from the script itself (the same text that
// runs on the server), so a wrong condition cannot give a silent "zero places to mark" there.
// The queries run as the superuser in a read-only transaction, like the server does.
const REMOTE = join(process.cwd(), "scripts", "ops", "server", "remote.sh");

function readQuery(name: string): string {
  const text = readFileSync(REMOTE, "utf8").replaceAll("\r\n", "\n");
  const heredoc = new RegExp(
    `^${name}="\\$\\(\\n\\s*cat <<'SQL'\\n([\\s\\S]*?)\\nSQL\\n\\)"$`,
    "m",
  );
  const plain = new RegExp(`^${name}="([^"\\n]*)"$`, "m");
  const sql = heredoc.exec(text)?.[1] ?? plain.exec(text)?.[1];

  if (!sql) {
    throw new Error(`query ${name} not found in remote.sh`);
  }

  return sql;
}

let db: ScratchDatabase;

const runReadOnly = (sql: string) =>
  withClient(db.adminUrl, async (client) => {
    await client.query("begin read only");
    try {
      return (await client.query({ text: sql, rowMode: "array" })).rows as unknown[][];
    } finally {
      await client.query("rollback");
    }
  });

const admin$ = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

async function seedOrg(slug: string, kind: string, status = "approved", withMember = true) {
  const [{ id }] = await admin$<{ id: string }>(
    `insert into public.organizations (name, slug, kind, status) values ($1, $1, $2, $3) returning id`,
    [slug, kind, status],
  );

  if (withMember) {
    const userId = randomUUID();

    await admin$(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
      userId,
      slug,
      `${slug}@example.com`,
    ]);
    await admin$(
      `insert into public.organization_members (organization_id, user_id) values ($1, $2)`,
      [id, userId],
    );
  }

  return id;
}

async function seedCollection(orgId: string, slug: string, status: "published" | "draft") {
  const [{ id }] = await admin$<{ id: string }>(
    `insert into public.collections (slug, organization_id, title, region, status, published_at, first_published_at)
     values ($1, $2, $1, 'pomorskie', $3, case when $3 = 'published' then now() end,
             case when $3 = 'published' then now() end) returning id`,
    [slug, orgId, status],
  );

  return id;
}

async function seedPlace(
  orgId: string,
  collectionId: string,
  position: number,
  name: string,
  description = "",
  exclusion = "none",
) {
  const [{ id }] = await admin$<{ id: string }>(
    `insert into public.places (organization_id, name, description, latitude, longitude, event_exclusion)
     values ($1, $2, $3, 54.1, 18.7, $4) returning id`,
    [orgId, name, description, exclusion],
  );

  await admin$(
    `insert into public.collection_places (collection_id, place_id, organization_id, position)
     values ($1, $2, $3, $4)`,
    [collectionId, id, orgId, position],
  );
}

describe("diagnosis queries A-D of remote.sh on a migrated database", () => {
  let personSlugMasked = "";

  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_ops_diagnosis");
    await db.migrate();

    // The editorial office: a church without a mark here must not be listed (it is not an outside organisation).
    const redakcja = await seedOrg("krajozbior-redakcja", "other");
    const redakcjaCollection = await seedCollection(redakcja, "redakcja-kolekcja", "published");

    await seedPlace(redakcja, redakcjaCollection, 1, "Kosciol redakcji");

    // An outside organisation with a curator, one published and one draft collection.
    const gmina = await seedOrg("gmina-testowa", "municipality");
    const published = await seedCollection(gmina, "gmina-opublikowana", "published");
    const draft = await seedCollection(gmina, "gmina-szkic", "draft");

    await seedPlace(gmina, published, 1, "Kościół świętego Jana");
    await seedPlace(gmina, published, 2, "Zakątek", "Stary cmentarz parafialny za wsią.");
    await seedPlace(gmina, published, 3, "Park miejski", "Fontanna i ławki.");
    await seedPlace(gmina, published, 4, "Kościół z oznaczeniem", "", "worship");
    await seedPlace(gmina, published, 5, "Świątynia dawnej wsi");
    await seedPlace(gmina, draft, 1, "Kościół w szkicu");

    // Suspended organisation and an organisation without a member: not in the survey.
    const zawieszona = await seedOrg("organizacja-zawieszona", "other", "suspended");
    const zawieszonaCollection = await seedCollection(zawieszona, "zawieszona-kol", "published");

    await seedPlace(zawieszona, zawieszonaCollection, 1, "Kosciol zawieszonej");

    const bezCzlonka = await seedOrg("organizacja-bez-czlonka", "other", "approved", false);
    const bezCzlonkaCollection = await seedCollection(bezCzlonka, "bez-czlonka-kol", "published");

    await seedPlace(bezCzlonka, bezCzlonkaCollection, 1, "Kosciol bez czlonka");

    // A person: the slug comes from a name, so it is masked.
    const osoba = await seedOrg("jan-kowalski", "person");
    const osobaCollection = await seedCollection(osoba, "osoba-kol", "published");

    await seedPlace(osoba, osobaCollection, 1, "Cmentarz wojenny");

    const [{ id }] = await admin$<{ id: string }>(
      `select left(md5(id::text), 8) as id from public.organizations where slug = 'jan-kowalski'`,
    );

    personSlugMasked = `osoba-${id}`;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  });

  it("C lists the unmarked sensitive places of outside organisations, by name and by description", async () => {
    const rows = await runReadOnly(readQuery("KZ_DIAG_SQL_C"));
    const places = rows.map((row) => String(row[2]));

    expect(places).toContain("Kościół świętego Jana");
    expect(places).toContain("Zakątek"); // by description ("cmentarz")
    expect(places).toContain("Świątynia dawnej wsi");
    expect(places).toContain("Cmentarz wojenny");
    expect(rows.find((row) => row[2] === "Kościół świętego Jana")![4]).toBe("nazwa");
    expect(rows.find((row) => row[2] === "Zakątek")![4]).toBe("opis");
  });

  it("C does not list ordinary, marked, draft, editorial, suspended or member-less places", async () => {
    const places = (await runReadOnly(readQuery("KZ_DIAG_SQL_C"))).map((row) => String(row[2]));

    expect(places).not.toContain("Park miejski");
    expect(places).not.toContain("Kościół z oznaczeniem");
    expect(places).not.toContain("Kościół w szkicu");
    expect(places).not.toContain("Kosciol redakcji");
    expect(places).not.toContain("Kosciol zawieszonej");
    expect(places).not.toContain("Kosciol bez czlonka");
    expect(places).toHaveLength(4);
  });

  it("A and C mask the slug of an organisation of the kind person", async () => {
    const a = await runReadOnly(readQuery("KZ_DIAG_SQL_A"));
    const c = await runReadOnly(readQuery("KZ_DIAG_SQL_C"));

    expect(a.map((row) => row[0])).toContain(personSlugMasked);
    expect(c.map((row) => row[0])).toContain(personSlugMasked);
    expect(JSON.stringify([a, c])).not.toContain("jan-kowalski");
  });

  it("A lists the editorial office first, then the organisations, with the counts of collections and places", async () => {
    const rows = await runReadOnly(readQuery("KZ_DIAG_SQL_A"));

    expect(rows[0]![0]).toBe("krajozbior-redakcja");

    const gmina = rows.find((row) => row[0] === "gmina-testowa")!;

    // slug, kind, status, members, published, draft, places
    expect([gmina[1], gmina[2], Number(gmina[3]), Number(gmina[4]), Number(gmina[5])]).toEqual([
      "municipality",
      "approved",
      1,
      1,
      1,
    ]);
    expect(Number(gmina[6])).toBe(6);
    expect(rows).toHaveLength(5);
  });

  it("B returns only a status and a count", async () => {
    const rows = await runReadOnly(readQuery("KZ_DIAG_SQL_B"));

    expect(rows).toEqual([]);
  });

  it("D counts the outside organisations with a curator and their published collections", async () => {
    const rows = await runReadOnly(readQuery("KZ_DIAG_SQL_D"));

    // gmina-testowa and jan-kowalski (the suspended and the member-less organisation and the
    // editorial office do not count); one published collection each.
    expect(rows.map((row) => row.map(Number))).toEqual([[2, 2]]);
  });

  it("no query returns a column with personal data", async () => {
    const columns = await withClient(db.adminUrl, async (client) => {
      const names: string[] = [];

      for (const name of ["KZ_DIAG_SQL_A", "KZ_DIAG_SQL_B", "KZ_DIAG_SQL_C", "KZ_DIAG_SQL_D"]) {
        const result = await client.query(readQuery(name));

        names.push(...result.fields.map((field) => field.name));
      }

      return names;
    });

    expect(columns.join(" ")).not.toMatch(/email|name\b|user|account/i);
  });

  it("a write in the read-only transaction is rejected", async () => {
    await withClient(db.adminUrl, async (client) => {
      await client.query("begin read only");
      await expect(
        client.query(`update public.organizations set name = 'x'`),
      ).rejects.toMatchObject({ code: "25006" });
      await client.query("rollback");
    });
  });
});
