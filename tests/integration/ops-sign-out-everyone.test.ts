import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, expect, it } from "vitest";

import { opsRoleAssigner } from "@/features/identity/infrastructure/user-role";
import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// `wdroz.ps1 -WylogujWszystkich` (mode `wyloguj` of remote.sh). The text of the query is read from
// the script, so this is the query that runs on the server, as krajozbior_auth like there.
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

  const counts = await withClient(db.urls.krajozbior_auth, async (client) =>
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

// `-WymienHasla` also changes the session secret. An old backup brings the rows of old sessions back;
// the cookie of such a session, signed with the old secret, must stay useless.
it("a cookie signed with the old secret does not work even when its session is in the database", async () => {
  const PASSWORD = "integration-only-password";
  const OLD_SECRET = "integration-only-secret-0123456789abcdef";

  process.env.DATABASE_URL = db.urls.krajozbior_app;
  process.env.DATABASE_AUTH_URL = db.urls.krajozbior_auth;
  process.env.BETTER_AUTH_SECRET = OLD_SECRET;
  delete process.env.BETTER_AUTH_URL;

  const { POST: login } = await import("@/app/api/auth/login/route");
  const { GET: me } = await import("@/app/api/me/route");
  const { closeAuth } = await import("@/features/identity/infrastructure/better-auth");
  const { seedDemoAccounts } = await import("@/features/identity/infrastructure/demo-accounts");

  try {
    await seedDemoAccounts(PASSWORD, opsRoleAssigner(db.urls.krajozbior_ops));

    const response = await login(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "user@demo.krajozbior.local", password: PASSWORD }),
      }),
    );
    const cookie = response.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    const status = async (secret: string) => {
      // The application reads the secret when it starts.
      await closeAuth();
      process.env.BETTER_AUTH_SECRET = secret;

      return (await me(new Request("http://localhost/api/me", { headers: { cookie } }))).status;
    };

    expect(response.status).toBe(200);
    expect(await status(OLD_SECRET)).toBe(200);
    expect(await status("integration-only-new-secret-0123456789ab")).toBe(401);
    expect(await admin(`select count(*)::int as sessions from auth.sessions`)).toEqual([
      { sessions: 1 },
    ]);
    // Only the secret made the difference.
    expect(await status(OLD_SECRET)).toBe(200);
  } finally {
    await closeAuth();
  }
});
