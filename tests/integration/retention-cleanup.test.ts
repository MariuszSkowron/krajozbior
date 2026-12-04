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

async function addDaily(bucket: string, daysAgo: number) {
  await admin$(
    `insert into auth.otp_send_counters (bucket, day, count)
     values ($1, (now() at time zone 'utc')::date - $2::int, 1)`,
    [bucket, daysAgo],
  );
}

const dailyBuckets = async () =>
  (await admin$(`select bucket from auth.otp_send_counters order by bucket`)).rows.map(
    (row) => row.bucket as string,
  );

type Cleanup = Awaited<ReturnType<typeof runRetentionCleanup>>;

// The number removed by one stage (throws when the stage failed).
function removed(results: Cleanup, stage: Cleanup[number]["stage"]): number {
  const result = results.find((candidate) => candidate.stage === stage);

  if (result === undefined || !result.ok) {
    throw new Error(`stage ${stage} did not succeed`);
  }

  return result.removed;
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
    await admin$("truncate auth.otp_send_counters");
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

    expect(removed(result, "sessions")).toBe(250);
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

    expect(removed(result, "signInCounters")).toBe(3);
    expect(await counters()).toEqual(["action:fresh", "ip:203.0.113.2", "ip:203.0.113.3"]);
  });

  it("removes stale counters of every key kind and keeps fresh ones", async () => {
    await addCounter("code:ip:203.0.113.1", "1 hour");
    await addCounter("code:account:abc", "1 hour");
    await addCounter("code:account_ip:abc:203.0.113.1", "1 hour");
    await addCounter("account_ip:abc:203.0.113.1", "1 hour");
    await addCounter("otp_send:email:abc", "1 hour");
    await addCounter("otp_send:email_ip:abc:203.0.113.1", "1 hour");
    await addCounter("otp_send:ip:203.0.113.1", "1 hour");
    await addCounter("code:ip:203.0.113.9", "1 minute");
    await addCounter("otp_send:email:fresh", "1 minute");

    const result = await runRetentionCleanup(pool);

    expect(removed(result, "signInCounters")).toBe(7);
    expect(await counters()).toEqual(["code:ip:203.0.113.9", "otp_send:email:fresh"]);
  });

  it("removes more than one batch of stale counters", async () => {
    await admin$(
      `insert into auth.sign_in_throttle (key, attempts, window_started_at)
       select 'ip:198.51.100.' || n, 1, now() - interval '1 hour' from generate_series(1, 250) n`,
    );
    await addCounter("ip:203.0.113.2", "1 minute");

    const result = await runRetentionCleanup(pool);

    expect(removed(result, "signInCounters")).toBe(250);
    expect(await counters()).toEqual(["ip:203.0.113.2"]);
  });

  it("removes old daily code counters in every batch and keeps recent days", async () => {
    await admin$(
      `insert into auth.otp_send_counters (bucket, day, count)
       select 'email_ip:' || n, (now() at time zone 'utc')::date - 5, 1 from generate_series(1, 250) n`,
    );
    await addDaily("global", 2);
    await addDaily("global", 1);
    await addDaily("global", 0);
    await addDaily("ip:keep", 0);

    const result = await runRetentionCleanup(pool);

    // A row of the day before yesterday is already older than the 2 days of the policy.
    expect(removed(result, "otpSendCounters")).toBe(251);
    expect(await dailyBuckets()).toEqual(["global", "global", "ip:keep"]);
    expect(
      (
        await admin$(
          `select day::text from auth.otp_send_counters where bucket = 'global' order by day`,
        )
      ).rows,
    ).toHaveLength(2);
  });

  it("stops a stage at the pass limit and says so", async () => {
    const user = await addUser("limit@example.test");

    await admin$(
      `insert into auth.sessions (user_id, token, expires_at)
       select $1, 'old-' || n, now() - interval '1 day' from generate_series(1, 250) n`,
      [user],
    );

    const result = await runRetentionCleanup(pool, 1);
    const sessions = result.find((stage) => stage.stage === "sessions");

    expect(sessions).toEqual({ stage: "sessions", ok: true, removed: 100, truncated: true });
    expect(await tokens()).toHaveLength(150);
  });

  it("runs the other stages when one fails and reports the failure", async () => {
    const user = await addUser("fail@example.test");

    await addSession(user, "expired", "-1 day");
    await addCounter("ip:203.0.113.5", "1 hour");
    await addDaily("old", 5);

    // A pool whose connections fail on every statement that touches the sessions table.
    const failing = {
      connect: async () => {
        const client = await pool.connect();
        const originalQuery = client.query;
        const originalRelease = client.release;
        const query = originalQuery.bind(client) as (...args: unknown[]) => unknown;

        client.query = ((sql: unknown, ...rest: unknown[]) =>
          typeof sql === "string" && sql.includes("auth.sessions")
            ? Promise.reject(new Error("sessions unavailable"))
            : query(sql, ...rest)) as typeof client.query;
        // The connection goes back to the shared pool, so it must be restored.
        client.release = ((...args: Parameters<typeof originalRelease>) => {
          client.query = originalQuery;
          client.release = originalRelease;

          return originalRelease.apply(client, args);
        }) as typeof client.release;

        return client;
      },
      query: pool.query.bind(pool),
    } as unknown as Pool;

    const result = await runRetentionCleanup(failing);

    expect(result.find((stage) => stage.stage === "sessions")).toEqual({
      stage: "sessions",
      ok: false,
      error: "sessions unavailable",
    });
    expect(removed(result, "signInCounters")).toBe(1);
    expect(removed(result, "otpSendCounters")).toBe(1);
    expect(await counters()).toEqual([]);
    expect(await dailyBuckets()).toEqual([]);
  });

  it("does nothing on empty tables", async () => {
    expect(await runRetentionCleanup(pool)).toEqual([
      { stage: "accounts", ok: true, removed: 0, truncated: false },
      { stage: "sessions", ok: true, removed: 0, truncated: false },
      { stage: "signInCounters", ok: true, removed: 0, truncated: false },
      { stage: "otpSendCounters", ok: true, removed: 0, truncated: false },
    ]);
  });
});
