import "server-only";

import { getActionRateLimiter } from "@/features/identity/infrastructure";
import { withGuestContext, withUserContext } from "@/lib/db/user-context";

import type { CardsDeps } from "../application/cards-types";
import { postgresCardsRepository } from "./postgres-cards-repository";

// The real dependencies of the stash use cases.
export function getCardsDeps(): CardsDeps {
  return {
    withUserContext,
    withGuestContext,
    limiter: getActionRateLimiter(),
    repository: postgresCardsRepository,
  };
}
