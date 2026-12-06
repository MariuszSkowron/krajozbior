import { isUuid } from "@/features/catalog/domain/uuid";
import {
  AuthenticationRequiredError,
  requireActor,
  type Actor,
} from "@/features/identity/domain/actor";

import { CARD_OPEN_ACTION, MAX_CARDS_LISTED, cardOpenLimit } from "../domain/limits";
import type { CardsDeps, CardsOutcome, Stash } from "./cards-types";

// The stash of legendary cards (E6-4; class PRIV, docs/data-isolation.md). Every use case takes
// the actor from the session and never a user id: the owner of a row is app_current_user_id() in
// the database, and the row policies of `legendary_cards` are the second barrier. A guest gets
// `unauthenticated` before anything else happens. A card of somebody else and a card that does
// not exist give the same `not_found`.

type Refusal = Exclude<CardsOutcome<never>, { status: "ok" }>;

async function admit(
  actor: Actor | null,
  deps: CardsDeps,
  { counted }: { counted: boolean },
): Promise<{ actor: Actor } | { refusal: Refusal }> {
  let signedIn: Actor;

  try {
    signedIn = requireActor(actor);
  } catch (error) {
    if (error instanceof AuthenticationRequiredError) {
      return { refusal: { status: "unauthenticated" } };
    }
    throw error;
  }

  if (counted) {
    const decision = await deps.limiter.reserve(CARD_OPEN_ACTION, signedIn.id, cardOpenLimit);

    if (!decision.allowed) {
      return { refusal: { status: "rate_limited", retryAfterSeconds: decision.retryAfterSeconds } };
    }
  }

  return { actor: signedIn };
}

/** The actor's own cards, newest first, at most MAX_CARDS_LISTED (D-25). */
export async function listMyCards(
  actor: Actor | null,
  deps: CardsDeps,
): Promise<CardsOutcome<Stash>> {
  const admitted = await admit(actor, deps, { counted: false });

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  const rows = await deps.withUserContext(admitted.actor, (tx) =>
    deps.repository.listCards(tx, MAX_CARDS_LISTED + 1),
  );
  const listed = rows.slice(0, MAX_CARDS_LISTED);
  const placeIds = [
    ...new Set(listed.flatMap((row) => (row.placeId === null ? [] : [row.placeId]))),
  ];
  // The photo of a place is public, so it is read as a guest, in a context of its own: the rights
  // of the actor (a curator's drafts) must not widen it, and a place that is no longer public
  // shows neither a photo nor a link.
  const publicPlaces =
    placeIds.length === 0
      ? new Map<string, never>()
      : await deps.withGuestContext((tx) => deps.repository.findPublicPlaces(tx, placeIds));

  return {
    status: "ok",
    value: {
      truncated: rows.length > MAX_CARDS_LISTED,
      cards: listed.map((row) => {
        const place = row.placeId === null ? undefined : publicPlaces.get(row.placeId);

        return {
          ...row,
          placeId: place === undefined ? null : row.placeId,
          cover: place?.cover ?? null,
        };
      }),
    },
  };
}

/**
 * Marks the actor's own card as opened. Idempotent: a repeat is `ok` and keeps the first moment.
 * A malformed id, a missing card and a card of somebody else all give `not_found`.
 */
export async function openMyCard(
  actor: Actor | null,
  cardId: string,
  deps: CardsDeps,
): Promise<CardsOutcome<{ opened: true }>> {
  const admitted = await admit(actor, deps, { counted: true });

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  if (!isUuid(cardId)) {
    return { status: "not_found" };
  }

  const found = await deps.withUserContext(admitted.actor, (tx) =>
    deps.repository.markOpened(tx, cardId),
  );

  return found ? { status: "ok", value: { opened: true } } : { status: "not_found" };
}
