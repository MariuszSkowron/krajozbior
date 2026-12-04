import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { runRetentionCleanup } from "@/features/identity/infrastructure/retention-cleanup";
import {
  closePool,
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// The daily operator cleanup keeps the retention in the privacy policy also when nobody signs in:
// expired sessions (in more than one batch) and stale sign-in counters go, active ones stay.
let db: ScratchDatabase;
let pool: Pool;

const admin$ = (sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, (client) => client.query(sql, params));

async function addUser(email: string): Promise<string> {
  const { rows } = await admin$(
    `insert into auth.users (name, email) values ('Test', $1) returning id`,
    [email],
  );

  return rows[0].id as string;
}

async function addSession(userId: string, token: string, expires: string) {
  await admin$(
    `insert into auth.sessions (user_id, token, expires_at)
     values ($1, $2, now() + $3::interval)`,
    [userId, token, expires],
  );
}

async function addCounter(key: string, windowAge: string, lockedFor: string | null = null) {
  await admin$(
    `insert into auth.sign_in_throttle (key, attempts, window_started_at, locked_until)
     values ($1, 3, now() - $2::interval, case when $3::text is null then null else now() + $3::interval end)`,
    [key, windowAge, lockedFor],
  );
}

const tokens = async () =>
  (await admin$(`select token from auth.sessions order by token`)).rows.map(
    (row) => row.token as string,
  );

const counters = async () =>
  (await admin$(`select key from auth.sign_in_throttle order by key`)).rows.map(
    (row) => row.key as string,
  );

describe("runRetentionCleanup", () => {
  beforeAll(async () => {
    db = await createScratchDatabase("krajozbior_integration_retention_cleanup");
    await db.migrate();
    pool = new Pool({ connectionString: db.urls.krajozbior_auth, max: 2 });
  }, 60_000);

  beforeEach(async () => {
    await admin$("truncate auth.users cascade");
    await admin$("truncate auth.sign_in_throttle");
  });

  afterAll(async () => {
    if (pool) await closePool(pool);
    await db?.drop();
  });

  it("removes expired sessions in every batch and keeps active ones", async () => {
    const user = await addUser("a@example.test");

    // More than two batches of 100, inserted in one statement.
    await admin$(
      `insert into auth.sessions (user_id, token, expires_at)
       select $1, 'old-' || n, now() - interval '1 day' from generate_series(1, 250) n`,
      [user],
    );
    await addSession(user, "active", "1 day");

    const result = await runRetentionCleanup(pool);

    expect(result.sessions).toBe(250);
    expect(await tokens()).toEqual(["active"]);
  });

  it("removes stale sign-in counters and keeps fresh and blocked ones", async () => {
    await addCounter("ip:203.0.113.1", "3 days");
    await addCounter("account:old", "1 hour");
    await addCounter("action:old", "3 days");
    await addCounter("ip:203.0.113.2", "1 minute");
    await addCounter("action:fresh", "1 hour");
    await addCounter("ip:203.0.113.3", "3 days", "1 hour");

    const result = await runRetentionCleanup(pool);

    expect(result.counters).toBe(3);
    expect(await counters()).toEqual(["action:fresh", "ip:203.0.113.2", "ip:203.0.113.3"]);
  });

  it("does nothing on empty tables", async () => {
    expect(await runRetentionCleanup(pool)).toEqual({ accounts: 0, sessions: 0, counters: 0 });
  });
});
