import "server-only";

import { isSameOrigin } from "@/features/identity/domain/origin";
import { getIdentityProvider } from "@/features/identity/infrastructure";
import { json, readBody } from "@/features/catalog/http/curator-http";
import type { Actor } from "@/features/identity/domain/actor";
import { logFailure } from "@/lib/log-failure";

import type { EventDeps, EventOutcome } from "../application/event-types";
import { getEventDeps } from "../infrastructure/events-deps";

// Shared by the routes of events under /api/curator/collections/{id}/events: the origin check, a
// bounded JSON body, the actor from the session, and the mapping of a use case answer to a status.
// Rules live in the use cases; nothing here decides who may do what.

export type EventRun<T> = (
  actor: Actor | null,
  body: Record<string, unknown>,
  deps: EventDeps,
) => Promise<EventOutcome<T>>;

export function respondEvent<T>(outcome: EventOutcome<T>, successStatus: number): Response {
  switch (outcome.status) {
    case "ok":
      return successStatus === 204
        ? new Response(null, { status: 204, headers: { "Cache-Control": "private, no-store" } })
        : json(successStatus, outcome.value);
    case "unauthenticated":
      return json(401, { error: "unauthenticated" });
    case "forbidden":
      return json(403, { error: "forbidden" });
    case "not_found":
      return json(404, { error: "not_found" });
    case "rate_limited":
      return json(
        429,
        { error: "rate_limited", message: "Za dużo prób. Spróbuj za chwilę." },
        { "Retry-After": String(outcome.retryAfterSeconds) },
      );
    case "invalid":
      return json(400, { error: "invalid", fields: outcome.errors });
    case "too_many_places":
      return json(400, { error: "too_many_places" });
    case "conflict":
      return json(409, {
        error: "conflict",
        reason: outcome.reason,
        ...(outcome.places === undefined ? {} : { places: outcome.places }),
      });
  }
}

export async function handleEvent<T>(
  request: Request,
  options: { successStatus: number; maxBodyBytes?: number; run: EventRun<T> },
): Promise<Response> {
  if (!isSameOrigin(request.headers.get("origin"), request.headers.get("host"))) {
    return json(403, { error: "forbidden_origin" });
  }

  try {
    const actor = await getIdentityProvider().getActor(request.headers);
    const body =
      request.method === "DELETE"
        ? { ok: true as const, value: {} }
        : await readBody(request, options.maxBodyBytes);

    if (!body.ok) {
      return body.response;
    }

    return respondEvent(
      await options.run(actor, body.value, getEventDeps()),
      options.successStatus,
    );
  } catch (error) {
    logFailure("Event request", error);

    return json(503, { error: "unavailable" });
  }
}
