import "server-only";

import type { Pool } from "pg";

import { deleteAbandonedAccounts } from "./postgres-abandoned-accounts-cleanup";
import { deleteExpiredSessions } from "./postgres-expired-sessions-cleanup";
import { deleteExpiredThrottleRows } from "./postgres-sign-in-throttle";

// Each pass removes a bounded batch; repeat until nothing is left.
async function drain(pass: () => Promise<number>): Promise<number> {
  let total = 0;
  let removed: number;

  do {
    removed = await pass();
    total += removed;
  } while (removed > 0);

  return total;
}

/**
 * The daily operator cleanup (`npm run auth:cleanup-abandoned`), as krajozbior_auth: abandoned
 * accounts, expired sessions and stale sign-in counters (with client addresses) are removed until
 * none are left, so the retention in the privacy policy holds also when nobody signs in. Returns
 * only counts.
 */
export async function runRetentionCleanup(pool: Pool) {
  return {
    accounts: await drain(() => deleteAbandonedAccounts(pool)),
    sessions: await drain(() => deleteExpiredSessions(pool)),
    counters: await drain(() => deleteExpiredThrottleRows(pool)),
  };
}
