// The daily job of the history of places (E1-S10, Q5): removes the entries past the retention
// period, in batches until a batch is not full (at most 20 batches per run). Runs as
// krajozbior_app (DATABASE_URL) without a signed-in person. Prints only the numbers.
//
// Run with: npm run jobs:place-history-daily
//
// Scheduling on the server (the daily timer shared with E5, D-E5-13) is not part of this script.
import {
  PLACE_HISTORY_PURGE_BATCH,
  purgePlaceHistory,
} from "../src/features/catalog/infrastructure/postgres-place-history-purge";
import { initApplicationOrm } from "../src/lib/db/client";

const MAX_BATCHES = 20;

async function main() {
  const orm = await initApplicationOrm();

  try {
    let total = 0;

    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      const removed = await purgePlaceHistory(orm.em.fork());

      total += removed;
      if (removed < PLACE_HISTORY_PURGE_BATCH) {
        break;
      }
    }
    console.log(`place history: removed ${total} entries`);
  } finally {
    await orm.close(true);
  }
}

main().catch((error: unknown) => {
  console.error("place history job failed:", error instanceof Error ? error.name : "error");
  process.exitCode = 1;
});
