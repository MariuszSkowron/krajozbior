import "server-only";

import type { Actor } from "@/features/identity/domain/actor";
import { isSameOrigin } from "@/features/identity/domain/origin";
import { getIdentityProvider } from "@/features/identity/infrastructure";
import { logFailure } from "@/lib/log-failure";

import type { CardsDeps, CardsOutcome } from "../application/cards-types";
import { getCardsDeps } from "../infrastructure/cards-deps";

// Shared by the /api/me/cards routes: origin check (writes), the actor from the session, and the
// mapping of a use case answer to a status. Rules live in the use cases; nothing here decides who
// may do what. The routes take no body, so there is nothing to read or to limit in size; a body
// that arrives anyway is never read. The answers carry private data, so none is cached.

const HEADERS = { "Cache-Control": "private, no-store" };

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { ...HEADERS, ...extra } });
}

export function respond<T>(outcome: CardsOutcome<T>): Response {
  switch (outcome.status) {
    case "ok":
      return json(200, outcome.value);
    case "unauthenticated":
      return json(401, { error: "unauthenticated" });
    case "not_found":
      return json(404, { error: "not_found" });
    case "rate_limited":
      return json(
        429,
        { error: "rate_limited", message: "Za dużo prób. Spróbuj za chwilę." },
        { "Retry-After": String(outcome.retryAfterSeconds) },
      );
  }
}

async function handle<T>(
  request: Request,
  { write }: { write: boolean },
  run: (actor: Actor | null, deps: CardsDeps) => Promise<CardsOutcome<T>>,
): Promise<Response> {
  if (write && !isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) {
    return json(403, { error: "forbidden_origin" });
  }

  try {
    const actor = await getIdentityProvider().getActor(request.headers);

    return respond(await run(actor, getCardsDeps()));
  } catch (error) {
    logFailure("Cards request", error);

    return json(503, { error: "unavailable" });
  }
}

export function handleCardsRead<T>(
  request: Request,
  run: (actor: Actor | null, deps: CardsDeps) => Promise<CardsOutcome<T>>,
): Promise<Response> {
  return handle(request, { write: false }, run);
}

export function handleCardsWrite<T>(
  request: Request,
  run: (actor: Actor | null, deps: CardsDeps) => Promise<CardsOutcome<T>>,
): Promise<Response> {
  return handle(request, { write: true }, run);
}
