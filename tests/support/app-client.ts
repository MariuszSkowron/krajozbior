import { Client } from "pg";

// A raw `krajozbior_app` connection for tests that need plain SQL, several statements in one
// transaction or two transactions at the same time. The user of the transaction is set the way
// `withUserContext` does it: `set_config('app.user_id', …, true)` (src/lib/db/user-context.ts).

export type AppTransaction = {
  client: Client;
  /** Runs one statement and returns its rows. */
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** Switches the acting user inside the transaction (lasts until the end of the transaction). */
  actAs(userId: string | null): Promise<void>;
};

export async function openAppTransaction(
  url: string,
  userId: string | null,
): Promise<AppTransaction> {
  const client = new Client({ connectionString: url });

  await client.connect();
  await client.query("begin");

  const tx: AppTransaction = {
    client,
    query: async (sql, params = []) => (await client.query(sql, params)).rows,
    actAs: async (id) => {
      await client.query("select set_config('app.user_id', $1, true)", [id ?? ""]);
    },
  };

  await tx.actAs(userId);

  return tx;
}

export async function commitAndClose(tx: AppTransaction): Promise<void> {
  try {
    await tx.client.query("commit");
  } finally {
    await tx.client.end();
  }
}

export async function rollbackAndClose(tx: AppTransaction): Promise<void> {
  try {
    await tx.client.query("rollback");
  } catch {
    // The connection may already be broken; closing it ends the transaction anyway.
  } finally {
    await tx.client.end();
  }
}

/** Runs `work` in one transaction of `userId`; commits on success, rolls back on any error. */
export async function inAppTransaction<T>(
  url: string,
  userId: string | null,
  work: (tx: AppTransaction) => Promise<T>,
): Promise<T> {
  const tx = await openAppTransaction(url, userId);

  try {
    const result = await work(tx);

    await commitAndClose(tx);

    return result;
  } catch (error) {
    await rollbackAndClose(tx);
    throw error;
  }
}
