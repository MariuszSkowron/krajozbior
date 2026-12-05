import "server-only";

import type { Pool } from "pg";

import { deleteAbandonedAccounts } from "./postgres-abandoned-accounts-cleanup";
import { deleteExpiredSessions } from "./postgres-expired-sessions-cleanup";
import { deleteExpiredOtpDailyCounters } from "./postgres-otp-send-limiter";
import { deleteExpiredThrottleRows } from "./postgres-sign-in-throttle";

// The most batches one stage runs, so a table that keeps refilling (or a pass that never reaches
// zero) cannot hold the command forever. At 100 rows a batch this is 1 000 000 rows.
export const MAX_CLEANUP_PASSES = 10_000;

export type CleanupStageName = "accounts" | "sessions" | "signInCounters" | "otpSendCounters";

export type CleanupStageResult =
  | { stage: CleanupStageName; ok: true; removed: number; truncated: boolean }
  | { stage: CleanupStageName; ok: false; error: string };

// Each pass removes a bounded batch; repeat until nothing is left or the pass limit is reached.
async function drain(
  stage: CleanupStageName,
  pass: () => Promise<number>,
  maxPasses: number,
): Promise<CleanupStageResult> {
  let total = 0;

  try {
    for (let passes = 0; passes < maxPasses; passes += 1) {
      const removed = await pass();
      total += removed;

      if (removed === 0) {
        return { stage, ok: true, removed: total, truncated: false };
      }
    }

    return { stage, ok: true, removed: total, truncated: true };
  } catch (error) {
    // Only the message of the database error, never row data.
    return { stage, ok: false, error: error instanceof Error ? error.message : "failed" };
  }
}

/**
 * The daily operator cleanup (`npm run auth:cleanup-abandoned`), as krajozbior_auth: abandoned
 * accounts, expired sessions, stale sign-in counters and stale daily code counters (with client
 * addresses) are removed until none are left, so the retention in the privacy policy holds also
 * when nobody signs in. The stages run one after another and independently: a failure of one does
 * not stop the others. Returns only counts and error messages.
 */
export async function runRetentionCleanup(
  pool: Pool,
  maxPasses: number = MAX_CLEANUP_PASSES,
): Promise<CleanupStageResult[]> {
  return [
    await drain("accounts", () => deleteAbandonedAccounts(pool), maxPasses),
    await drain("sessions", () => deleteExpiredSessions(pool), maxPasses),
    await drain("signInCounters", () => deleteExpiredThrottleRows(pool), maxPasses),
    await drain("otpSendCounters", () => deleteExpiredOtpDailyCounters(pool), maxPasses),
  ];
}
