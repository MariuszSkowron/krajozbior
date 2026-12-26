import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, expect, it } from "vitest";

import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// `wdroz.ps1 -WylogujWszystkich` (mode `wyloguj` of remote.sh). The text of the query is read from
// the script, so this is the query that runs on the server, as the superuser like there.
const remote = readFileSync(
  join(process.cwd(), "scripts", "ops", "server", "remote.sh"),
  "utf8",
).replaceAll("\r\n", "\n");
const query = /^KZ_SIGN_OUT_SQL="([^"\n]*)"$/m.exec(remote)?.[1] ?? "";

let db: ScratchDatabase;

const admin = <T>(sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows as T[]);

beforeAll(async () => {
  db = await createScratchDatabase("krajozbior_integration_ops_sign_out");
  await db.migrate();
});

afterAll(async () => {
  await db?.drop();
});

it("ends all sessions and sign-in codes, and keeps the accounts", async () => {
  const later = new Date(Date.now() + 3_600_000);

  for (const name of ["a", "b"]) {
    const userId = randomUUID();

    await admin(`insert into auth.users (id, name, email) values ($1, $2, $3)`, [
      userId,
      name,
      `${name}@example.com`,
    ]);
    await admin(`insert into auth.sessions (user_id, token, expires_at) values ($1, $2, $3)`, [
      userId,
      `token-${name}`,
      later,
    ]);
  }
  await admin(
    `insert into auth.verifications (identifier, value, expires_at) values ('sign-in', 'code', $1)`,
    [later],
  );

  const counts = await withClient(db.adminUrl, async (client) =>
    client.query({ text: query, rowMode: "array" }),
  );

  expect(counts.rows.map((row: unknown[]) => row.map(Number))).toEqual([[2, 1]]);
  expect(
    await admin(
      `select (select count(*) from auth.sessions)::int as sessions,
              (select count(*) from auth.verifications)::int as codes,
              (select count(*) from auth.users)::int as users`,
    ),
  ).toEqual([{ sessions: 0, codes: 0, users: 2 }]);
});
