import "server-only";

import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";
import { isEventsAnnounceEnabled } from "@/lib/config/env";

import type { EventDeps } from "../application/event-types";
import { postgresEventsRepository } from "./postgres-events-repository";

// The real dependencies of the use cases of events: the catalog ones plus the repository of events,
// the clock, the switch of announcing (D-E6-8) and the log for the operator (E6-Q12).
export function getEventDeps(): EventDeps {
  return {
    ...getCatalogDeps(),
    events: postgresEventsRepository,
    now: () => new Date(),
    announceEnabled: () => isEventsAnnounceEnabled(),
    // A note for the operator: the event and its range, never a person (E6-Q12).
    logAnnouncement: (entry) => {
      console.warn(JSON.stringify({ event: "events.announced_large", ...entry }));
    },
  };
}
