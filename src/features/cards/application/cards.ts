import { isUuid } from "@/features/catalog/domain/uuid";
import { EVENT_BARS_LIMIT } from "@/features/events/domain/event-notice";
import {
  AuthenticationRequiredError,
  requireActor,
  type Actor,
} from "@/features/identity/domain/actor";

import { CARD_OPEN_ACTION, MAX_CARDS_LISTED, cardOpenLimit } from "../domain/limits";
import type {
  CardCounts,
  CardsDeps,
  CardsOutcome,
  PublicPlaceOfCard,
  SealedStash,
  Stash,
  StashCard,
  StashCardRow,
} from "./cards-types";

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

  return {
    status: "ok",
    value: {
      truncated: rows.length > MAX_CARDS_LISTED,
      cards: await withPublicPlaces(rows.slice(0, MAX_CARDS_LISTED), deps),
    },
  };
}

/**
 * The actor's own cards that came from one collection, newest first, at most MAX_CARDS_LISTED
 * (D-E6-13). Meant for the page of the collection in the view of the signed-in explorer; the page
 * calls it for nobody else. A guest gets `unauthenticated`; a malformed id gives `not_found`.
 * Whatever the collection is now (withdrawn, unapproved), the cards of the actor are returned:
 * whether the page shows them is the business of the page.
 */
export async function listMyCardsOfCollection(
  actor: Actor | null,
  collectionId: string,
  deps: CardsDeps,
): Promise<CardsOutcome<readonly StashCard[]>> {
  const admitted = await admit(actor, deps, { counted: false });

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  if (!isUuid(collectionId)) {
    return { status: "not_found" };
  }

  const rows = await deps.withUserContext(admitted.actor, (tx) =>
    deps.repository.listCardsOfCollection(tx, collectionId, MAX_CARDS_LISTED),
  );

  return { status: "ok", value: await withPublicPlaces(rows, deps) };
}

/**
 * The cards that wait in the stash (Q2, D-W11-11, D-W11-12): the actor's own cards that are still
 * sealed, newest first, at most MAX_CARDS_LISTED. Each carries the address of the collection it
 * came from while that collection is public (read as a guest, in one context with the places), so
 * the scene can lead to it after the card is revealed.
 */
export async function listMySealedCards(
  actor: Actor | null,
  deps: CardsDeps,
): Promise<CardsOutcome<SealedStash>> {
  const admitted = await admit(actor, deps, { counted: false });

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  const rows = await deps.withUserContext(admitted.actor, (tx) =>
    deps.repository.listSealedCards(tx, MAX_CARDS_LISTED + 1),
  );
  const listed = rows.slice(0, MAX_CARDS_LISTED);
  const placeIds = [
    ...new Set(listed.flatMap((row) => (row.placeId === null ? [] : [row.placeId]))),
  ];
  const collectionIds = [
    ...new Set(listed.flatMap((row) => (row.collectionId === null ? [] : [row.collectionId]))),
  ];
  // One guest context for both: what a guest may open is public, the rights of the actor do not
  // widen it.
  const [publicPlaces, publicCollections] = await deps.withGuestContext(async (tx) => [
    placeIds.length === 0
      ? new Map<string, PublicPlaceOfCard>()
      : await deps.repository.findPublicPlaces(tx, placeIds),
    collectionIds.length === 0
      ? new Map<string, string>()
      : await deps.repository.findPublicCollections(tx, collectionIds),
  ]);

  return {
    status: "ok",
    value: {
      truncated: rows.length > MAX_CARDS_LISTED,
      cards: listed.map(({ collectionId, ...row }) => {
        const place = row.placeId === null ? undefined : publicPlaces.get(row.placeId);

        return {
          ...row,
          placeId: place === undefined ? null : row.placeId,
          cover: place?.cover ?? null,
          collectionSlug:
            collectionId === null ? null : (publicCollections.get(collectionId) ?? null),
        };
      }),
    },
  };
}

/**
 * The numbers of the actor's own cards for the profile (E6-Q17, D-W11-13): how many cards, and how
 * many are still sealed. Only numbers, never the list, a date or a place. Both are `0` for an
 * explorer without cards (the tile shows "0").
 */
export async function countMyCards(
  actor: Actor | null,
  deps: CardsDeps,
): Promise<CardsOutcome<CardCounts>> {
  const admitted = await admit(actor, deps, { counted: false });

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  const count = await deps.withUserContext(admitted.actor, (tx) => deps.repository.countCards(tx));

  return { status: "ok", value: count };
}

/**
 * Which of the given events the actor has a card of (P-2, D-W11-4): a set that is a subset of the
 * input. For the bars of the collection and the place page, so at most EVENT_BARS_LIMIT events
 * (more is a mistake of the caller: `RangeError`, no query). Identifiers that are not UUIDs are
 * left out; nothing valid means no query. Nothing about the cards of others is read.
 */
export async function listMyHeldEventIds(
  actor: Actor | null,
  eventIds: readonly string[],
  deps: CardsDeps,
): Promise<CardsOutcome<ReadonlySet<string>>> {
  const admitted = await admit(actor, deps, { counted: false });

  if ("refusal" in admitted) {
    return admitted.refusal;
  }

  const unique = [...new Set(eventIds)];

  if (unique.length > EVENT_BARS_LIMIT) {
    throw new RangeError(`At most ${EVENT_BARS_LIMIT} events may be asked about`);
  }

  const valid = unique.filter(isUuid);

  if (valid.length === 0) {
    return { status: "ok", value: new Set() };
  }

  const held = await deps.withUserContext(admitted.actor, (tx) =>
    deps.repository.listHeldEventIds(tx, valid),
  );
  const asked = new Set(valid);

  // The repository answers from the database; keep the guarantee "a subset of the input" here too.
  return { status: "ok", value: new Set(held.filter((id) => asked.has(id))) };
}

async function withPublicPlaces(
  rows: readonly StashCardRow[],
  deps: CardsDeps,
): Promise<readonly StashCard[]> {
  const placeIds = [...new Set(rows.flatMap((row) => (row.placeId === null ? [] : [row.placeId])))];
  // The photo of a place is public, so it is read as a guest, in a context of its own: the rights
  // of the actor (a curator's drafts) must not widen it, and a place that is no longer public
  // shows neither a photo nor a link.
  const publicPlaces =
    placeIds.length === 0
      ? new Map<string, never>()
      : await deps.withGuestContext((tx) => deps.repository.findPublicPlaces(tx, placeIds));

  return rows.map((row) => {
    const place = row.placeId === null ? undefined : publicPlaces.get(row.placeId);

    return {
      ...row,
      placeId: place === undefined ? null : row.placeId,
      cover: place?.cover ?? null,
    };
  });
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
