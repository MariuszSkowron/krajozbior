// Operator procedure, run daily by a timer or by hand: deletes accounts on which the terms were
// never accepted and that are older than 7 days (privacy policy 1.1, section 9), expired sessions
// and stale counters with client addresses (sign-in and daily code counters; the retention in the
// policy). The web application does the same in small steps when someone signs in; this makes it
// hold also when nobody does. Connects as krajozbior_auth through DATABASE_AUTH_URL; prints only
// the numbers of removed rows. The stages are independent: when one fails the others still run,
// and the command exits with an error.
//
// Run with: npm run auth:cleanup-abandoned
import { closeAuth, getAuthPool } from "../src/features/identity/infrastructure/better-auth";
import { runRetentionCleanup } from "../src/features/identity/infrastructure/retention-cleanup";

const LABELS = {
  accounts: "abandoned accounts",
  sessions: "expired sessions",
  signInCounters: "expired sign-in counters",
  otpSendCounters: "expired code-send counters",
} as const;

async function main() {
  const results = await runRetentionCleanup(await getAuthPool());

  for (const result of results) {
    if (result.ok) {
      console.log(
        `Removed ${LABELS[result.stage]}: ${result.removed}${result.truncated ? " (pass limit reached, more may remain)" : ""}`,
      );
    } else {
      console.error(`Stage failed (${LABELS[result.stage]}): ${result.error}`);
      process.exitCode = 1;
    }
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Cleanup failed");
    process.exitCode = 1;
  })
  .finally(() => closeAuth());
