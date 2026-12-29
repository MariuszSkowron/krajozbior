import "server-only";

import { withGuestContext, withUserContext } from "@/lib/db/user-context";

import type { EventsReadDeps } from "../application/events-read-types";
import { postgresEventsReadRepository } from "./postgres-events-read-repository";

// The real dependencies of the public reading of events.
export function getEventsReadDeps(): EventsReadDeps {
  return { withGuestContext, withUserContext, repository: postgresEventsReadRepository };
}
