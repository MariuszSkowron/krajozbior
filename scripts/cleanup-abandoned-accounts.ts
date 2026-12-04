// Operator procedure, run daily by a timer or by hand: deletes accounts on which the terms were
// never accepted and that are older than 7 days (privacy policy 1.1, section 9), expired sessions
// and stale sign-in counters with client addresses (the retention in the policy). The web
// application does the same in small steps when someone signs in; this makes it hold also when
// nobody does. Connects as krajozbior_auth through DATABASE_AUTH_URL; prints only the numbers of
// removed rows.
//
// Run with: npm run auth:cleanup-abandoned
import { closeAuth, getAuthPool } from "../src/features/identity/infrastructure/better-auth";
import { runRetentionCleanup } from "../src/features/identity/infrastructure/retention-cleanup";

async function main() {
  const { accounts, sessions, counters } = await runRetentionCleanup(await getAuthPool());

  console.log(`Removed abandoned accounts: ${accounts}`);
  console.log(`Removed expired sessions: ${sessions}`);
  console.log(`Removed expired sign-in counters: ${counters}`);
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Cleanup failed");
    process.exitCode = 1;
  })
  .finally(() => closeAuth());
