import "server-only";

import type { EntityManager } from "@mikro-orm/postgresql";

// The daily cleanup of the history of places (E1-S10, Q5): whole entries older than the retention
// period go, at most `limit` per run. The database decides what is old (`app_job_place_history_purge`);
// the application only asks, as krajozbior_app and without a signed-in person.
export const PLACE_HISTORY_PURGE_BATCH = 1000;

export async function purgePlaceHistory(
  em: EntityManager,
  limit: number = PLACE_HISTORY_PURGE_BATCH,
): Promise<number> {
  const [row] = await em.execute<{ removed: number }[]>(
    `select public.app_job_place_history_purge(?::integer) as removed`,
    [limit],
  );

  return Number(row?.removed ?? 0);
}
