import { describe, expect, it, vi } from "vitest";

import {
  countMyCards,
  listMyCards,
  listMyCardsOfCollection,
  listMyHeldEventIds,
  listMySealedCards,
  openMyCard,
} from "@/features/cards/application/cards";
import type {
  CardsDeps,
  CardsRepository,
  SealedCardRow,
  StashCardRow,
} from "@/features/cards/application/cards-types";
import { MAX_CARDS_LISTED } from "@/features/cards/domain/limits";
import type { Actor } from "@/features/identity/domain/actor";

const actor: Actor = { id: "11111111-1111-4111-8111-111111111111", role: "user" };
const CARD = "55555555-5555-4555-8555-555555555551";
const PLACE_A = "44444444-4444-4444-8444-444444444441";
const PLACE_B = "44444444-4444-4444-8444-444444444442";

const cover = {
  photoId: "ph1",
  width: 1200,
  height: 800,
  altText: "Wieża",
  title: null,
  authorText: "Autor",
  authorUrl: null,
  sourceUrl: null,
  sourceKind: "own" as const,
  licenseCode: "cc-by-sa-4.0",
  licenseUrl: null,
  licenseLabel: "CC BY-SA 4.0",
};

const row = (over: Partial<StashCardRow> = {}): StashCardRow => ({
  id: CARD,
  eventName: "Noc Muzeów",
  collectionTitle: "Wieże",
  placeName: "Wieża",
  category: "culture_night",
  grantedAt: new Date("2026-05-16T20:40:00Z"),
  openedAt: null,
  placeId: PLACE_A,
  ...over,
});

function makeDeps(over: Partial<CardsRepository> = {}, allowed = true) {
  const withUserContext = vi.fn(async (_actor: unknown, work: (tx: never) => Promise<unknown>) =>
    work({} as never),
  );
  const withGuestContext = vi.fn(async (work: (tx: never) => Promise<unknown>) =>
    work({} as never),
  );
  const reserve = vi.fn(async () =>
    allowed ? { allowed: true as const } : { allowed: false as const, retryAfterSeconds: 9 },
  );
  const repository: CardsRepository = {
    listCards: vi.fn(async () => [] as readonly StashCardRow[]),
    listCardsOfCollection: vi.fn(async () => [] as readonly StashCardRow[]),
    countCards: vi.fn(async () => ({ total: 0, sealed: 0 })),
    listSealedCards: vi.fn(async () => [] as readonly SealedCardRow[]),
    findPublicCollections: vi.fn(async () => new Map<string, string>()),
    listHeldEventIds: vi.fn(async () => [] as readonly string[]),
    findPublicPlaces: vi.fn(async () => new Map()),
    markOpened: vi.fn(async () => true),
    ...over,
  };

  return {
    deps: { withUserContext, withGuestContext, limiter: { reserve }, repository } as CardsDeps,
    withUserContext,
    withGuestContext,
    reserve,
    repository,
  };
}

describe("listMyCards", () => {
  it("answers unauthenticated for a guest before the limiter or the database", async () => {
    const { deps, withUserContext, withGuestContext } = makeDeps();

    expect(await listMyCards(null, deps)).toEqual({ status: "unauthenticated" });
    expect(withUserContext).not.toHaveBeenCalled();
    expect(withGuestContext).not.toHaveBeenCalled();
  });

  it("reads in the context of the actor of the session, without a user id, and never counts a read", async () => {
    const { deps, withUserContext, reserve, repository } = makeDeps();

    expect(await listMyCards(actor, deps)).toEqual({
      status: "ok",
      value: { cards: [], truncated: false },
    });
    expect(withUserContext).toHaveBeenCalledWith(actor, expect.any(Function));
    expect(repository.listCards).toHaveBeenCalledWith(expect.anything(), MAX_CARDS_LISTED + 1);
    expect(reserve).not.toHaveBeenCalled();
  });

  it("does not open a guest context when no card points at a place", async () => {
    const { deps, withGuestContext } = makeDeps({
      listCards: async () => [row({ placeId: null })],
    });
    const result = await listMyCards(actor, deps);

    expect(withGuestContext).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      value: { cards: [{ id: CARD, placeId: null, cover: null }] },
    });
  });

  it("joins the public place and its photo, and drops the link to a place that is not public", async () => {
    const findPublicPlaces = vi.fn(async () => new Map([[PLACE_A, { cover }]]));
    const { deps } = makeDeps({
      listCards: async () => [
        row({ id: "c1", placeId: PLACE_A }),
        row({ id: "c2", placeId: PLACE_A }),
        row({ id: "c3", placeId: PLACE_B }),
      ],
      findPublicPlaces,
    });
    const result = await listMyCards(actor, deps);

    // One lookup, every place once.
    expect(findPublicPlaces).toHaveBeenCalledWith(expect.anything(), [PLACE_A, PLACE_B]);
    expect(result).toMatchObject({
      status: "ok",
      value: {
        cards: [
          { id: "c1", placeId: PLACE_A, cover },
          { id: "c2", placeId: PLACE_A, cover },
          { id: "c3", placeId: null, cover: null },
        ],
      },
    });
  });

  it("keeps the link but shows no photo for a public place without a photo", async () => {
    const { deps } = makeDeps({
      listCards: async () => [row()],
      findPublicPlaces: async () => new Map([[PLACE_A, { cover: null }]]),
    });

    expect(await listMyCards(actor, deps)).toMatchObject({
      value: { cards: [{ placeId: PLACE_A, cover: null }] },
    });
  });

  it("lists at most MAX_CARDS_LISTED and says there are more", async () => {
    const many = Array.from({ length: MAX_CARDS_LISTED + 1 }, (_, i) =>
      row({ id: `c${i}`, placeId: null }),
    );
    const { deps } = makeDeps({ listCards: async () => many });
    const result = await listMyCards(actor, deps);

    expect(result).toMatchObject({ status: "ok", value: { truncated: true } });
    expect(result.status === "ok" && result.value.cards).toHaveLength(MAX_CARDS_LISTED);
    expect(result.status === "ok" && result.value.cards.at(-1)?.id).toBe(
      `c${MAX_CARDS_LISTED - 1}`,
    );
  });

  it("does not say there are more at exactly the limit", async () => {
    const exact = Array.from({ length: MAX_CARDS_LISTED }, (_, i) =>
      row({ id: `c${i}`, placeId: null }),
    );
    const { deps } = makeDeps({ listCards: async () => exact });

    expect(await listMyCards(actor, deps)).toMatchObject({ value: { truncated: false } });
  });

  it("rethrows an error that is not about the session", async () => {
    const { deps } = makeDeps({
      listCards: async () => {
        throw new Error("database down");
      },
    });

    await expect(listMyCards(actor, deps)).rejects.toThrow("database down");
  });
});

const COLLECTION = "66666666-6666-4666-8666-666666666661";

describe("listMyCardsOfCollection (D-E6-13)", () => {
  it("answers unauthenticated for a guest before the database", async () => {
    const { deps, withUserContext, withGuestContext } = makeDeps();

    expect(await listMyCardsOfCollection(null, COLLECTION, deps)).toEqual({
      status: "unauthenticated",
    });
    expect(withUserContext).not.toHaveBeenCalled();
    expect(withGuestContext).not.toHaveBeenCalled();
  });

  it("answers not_found for a malformed collection id without reading", async () => {
    const { deps, withUserContext } = makeDeps();

    expect(await listMyCardsOfCollection(actor, "not-a-uuid", deps)).toEqual({
      status: "not_found",
    });
    expect(withUserContext).not.toHaveBeenCalled();
  });

  it("reads in the context of the actor, asks for the given collection and never counts a read", async () => {
    const listCardsOfCollection = vi.fn(async () => [row({ placeId: null })]);
    const { deps, withUserContext, reserve } = makeDeps({ listCardsOfCollection });
    const result = await listMyCardsOfCollection(actor, COLLECTION, deps);

    expect(withUserContext).toHaveBeenCalledWith(actor, expect.any(Function));
    expect(listCardsOfCollection).toHaveBeenCalledWith(
      expect.anything(),
      COLLECTION,
      MAX_CARDS_LISTED,
    );
    expect(reserve).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "ok",
      value: [{ id: CARD, placeId: null, cover: null }],
    });
  });

  it("joins the public place and its photo, and drops the link to a place that is not public", async () => {
    const { deps } = makeDeps({
      listCardsOfCollection: async () => [
        row({ id: "c1", placeId: PLACE_A }),
        row({ id: "c2", placeId: PLACE_B }),
      ],
      findPublicPlaces: async () => new Map([[PLACE_A, { cover }]]),
    });

    expect(await listMyCardsOfCollection(actor, COLLECTION, deps)).toMatchObject({
      value: [
        { id: "c1", placeId: PLACE_A, cover },
        { id: "c2", placeId: null, cover: null },
      ],
    });
  });

  it("rethrows an error of the database, so that the page can leave the section out", async () => {
    const { deps } = makeDeps({
      listCardsOfCollection: async () => {
        throw new Error("database down");
      },
    });

    await expect(listMyCardsOfCollection(actor, COLLECTION, deps)).rejects.toThrow("database down");
  });
});

describe("countMyCards (E6-Q17)", () => {
  it("answers unauthenticated for a guest before the database", async () => {
    const { deps, withUserContext } = makeDeps();

    expect(await countMyCards(null, deps)).toEqual({ status: "unauthenticated" });
    expect(withUserContext).not.toHaveBeenCalled();
  });

  it("gives only the numbers, read in the context of the actor, also zero", async () => {
    const zero = makeDeps();
    const some = makeDeps({ countCards: async () => ({ total: 4, sealed: 3 }) });

    expect(await countMyCards(actor, zero.deps)).toEqual({
      status: "ok",
      value: { total: 0, sealed: 0 },
    });
    expect(await countMyCards(actor, some.deps)).toEqual({
      status: "ok",
      value: { total: 4, sealed: 3 },
    });
    expect(some.withUserContext).toHaveBeenCalledWith(actor, expect.any(Function));
    expect(some.reserve).not.toHaveBeenCalled();
  });
});

describe("listMySealedCards (Q2, D-W11-11, D-W11-12)", () => {
  const COLLECTION_A = "77777777-7777-4777-8777-777777777771";
  const COLLECTION_B = "77777777-7777-4777-8777-777777777772";
  const sealed = (over: Partial<SealedCardRow> = {}): SealedCardRow => ({
    ...row(),
    collectionId: COLLECTION_A,
    ...over,
  });

  it("answers unauthenticated for a guest before the limiter or any context", async () => {
    const { deps, withUserContext, withGuestContext } = makeDeps();

    expect(await listMySealedCards(null, deps)).toEqual({ status: "unauthenticated" });
    expect(withUserContext).not.toHaveBeenCalled();
    expect(withGuestContext).not.toHaveBeenCalled();
  });

  it("reads the sealed cards in the context of the actor, without counting, asking one more than the limit", async () => {
    const { deps, withUserContext, reserve, repository } = makeDeps();

    expect(await listMySealedCards(actor, deps)).toEqual({
      status: "ok",
      value: { truncated: false, cards: [] },
    });
    expect(withUserContext).toHaveBeenCalledWith(actor, expect.any(Function));
    expect(reserve).not.toHaveBeenCalled();
    expect(repository.listSealedCards).toHaveBeenCalledWith(
      expect.anything(),
      MAX_CARDS_LISTED + 1,
    );
    // Nothing to look up as a guest for an empty list.
    expect(repository.findPublicPlaces).not.toHaveBeenCalled();
    expect(repository.findPublicCollections).not.toHaveBeenCalled();
  });

  it("gives the address of a public collection and the cover of a public place, and drops the collection id", async () => {
    const { deps, repository, withGuestContext } = makeDeps({
      listSealedCards: vi.fn(async () => [
        sealed({ id: "c1" }),
        sealed({ id: "c2", collectionId: COLLECTION_B, placeId: PLACE_B }),
        sealed({ id: "c3", collectionId: null, placeId: null }),
      ]),
      findPublicPlaces: vi.fn(async () => new Map([[PLACE_A, { cover }]])),
      findPublicCollections: vi.fn(async () => new Map([[COLLECTION_A, "wieze-a1b2c3"]])),
    });
    const result = await listMySealedCards(actor, deps);

    expect(result.status).toBe("ok");

    const cards = result.status === "ok" ? result.value.cards : [];

    expect(cards.map((card) => card.collectionSlug)).toEqual(["wieze-a1b2c3", null, null]);
    // A place that is not public gives no link and no photo.
    expect(cards.map((card) => card.placeId)).toEqual([PLACE_A, null, null]);
    expect(cards[0]!.cover).toEqual(cover);
    expect(cards.every((card) => !("collectionId" in card))).toBe(true);
    // Places and collections are read as a guest, in one context.
    expect(withGuestContext).toHaveBeenCalledTimes(1);
    expect(repository.findPublicCollections).toHaveBeenCalledWith(expect.anything(), [
      COLLECTION_A,
      COLLECTION_B,
    ]);
  });

  it("marks the list as cut when more than the limit exist", async () => {
    const many = Array.from({ length: MAX_CARDS_LISTED + 1 }, (_, index) =>
      sealed({ id: `c${index}`, placeId: null, collectionId: null }),
    );
    const { deps } = makeDeps({ listSealedCards: vi.fn(async () => many) });
    const result = await listMySealedCards(actor, deps);

    expect(result.status === "ok" && result.value.truncated).toBe(true);
    expect(result.status === "ok" && result.value.cards).toHaveLength(MAX_CARDS_LISTED);
  });
});

describe("listMyHeldEventIds (P-2)", () => {
  const E1 = "66666666-6666-4666-8666-666666666661";
  const E2 = "66666666-6666-4666-8666-666666666662";
  const E3 = "66666666-6666-4666-8666-666666666663";
  const E4 = "66666666-6666-4666-8666-666666666664";

  it("answers unauthenticated for a guest before the limiter or the database", async () => {
    const { deps, withUserContext, repository } = makeDeps();

    expect(await listMyHeldEventIds(null, [E1], deps)).toEqual({ status: "unauthenticated" });
    expect(withUserContext).not.toHaveBeenCalled();
    expect(repository.listHeldEventIds).not.toHaveBeenCalled();
  });

  it("asks in the context of the actor, without counting, and returns the set of the held ones", async () => {
    const { deps, withUserContext, reserve, repository } = makeDeps({
      listHeldEventIds: vi.fn(async () => [E2]),
    });

    expect(await listMyHeldEventIds(actor, [E1, E2], deps)).toEqual({
      status: "ok",
      value: new Set([E2]),
    });
    expect(withUserContext).toHaveBeenCalledWith(actor, expect.any(Function));
    expect(reserve).not.toHaveBeenCalled();
    expect(repository.listHeldEventIds).toHaveBeenCalledWith(expect.anything(), [E1, E2]);
  });

  it("drops what is not a UUID and repeats, and does not read when nothing is left", async () => {
    const { deps, repository } = makeDeps({ listHeldEventIds: vi.fn(async () => [E1]) });

    await listMyHeldEventIds(actor, ["x", E1, E1], deps);
    expect(repository.listHeldEventIds).toHaveBeenCalledWith(expect.anything(), [E1]);

    vi.mocked(repository.listHeldEventIds).mockClear();

    expect(await listMyHeldEventIds(actor, ["x"], deps)).toEqual({
      status: "ok",
      value: new Set(),
    });
    expect(await listMyHeldEventIds(actor, [], deps)).toEqual({ status: "ok", value: new Set() });
    expect(repository.listHeldEventIds).not.toHaveBeenCalled();
  });

  it("refuses more events than a page shows before any query", async () => {
    const { deps, repository } = makeDeps();

    await expect(listMyHeldEventIds(actor, [E1, E2, E3, E4], deps)).rejects.toThrow(RangeError);
    expect(repository.listHeldEventIds).not.toHaveBeenCalled();
  });

  it("answers only with identifiers of the input", async () => {
    const { deps } = makeDeps({ listHeldEventIds: vi.fn(async () => [E1, E3]) });

    expect(await listMyHeldEventIds(actor, [E1], deps)).toEqual({
      status: "ok",
      value: new Set([E1]),
    });
  });
});

describe("openMyCard", () => {
  it("marks the card of the actor as opened", async () => {
    const { deps, repository, withUserContext, reserve } = makeDeps();

    expect(await openMyCard(actor, CARD, deps)).toEqual({ status: "ok", value: { opened: true } });
    expect(repository.markOpened).toHaveBeenCalledWith(expect.anything(), CARD);
    expect(withUserContext).toHaveBeenCalledWith(actor, expect.any(Function));
    expect(reserve).toHaveBeenCalledWith("card_open", actor.id, expect.any(Object));
  });

  it("answers unauthenticated for a guest before the limiter or the database", async () => {
    const { deps, reserve, withUserContext } = makeDeps();

    expect(await openMyCard(null, CARD, deps)).toEqual({ status: "unauthenticated" });
    expect(await openMyCard(null, "not-a-uuid", deps)).toEqual({ status: "unauthenticated" });
    expect(reserve).not.toHaveBeenCalled();
    expect(withUserContext).not.toHaveBeenCalled();
  });

  it("answers rate_limited without opening the database", async () => {
    const { deps, withUserContext } = makeDeps({}, false);

    expect(await openMyCard(actor, CARD, deps)).toEqual({
      status: "rate_limited",
      retryAfterSeconds: 9,
    });
    expect(withUserContext).not.toHaveBeenCalled();
  });

  it("answers not_found for a malformed id without touching the database", async () => {
    const { deps, repository } = makeDeps();

    expect(await openMyCard(actor, "not-a-uuid", deps)).toEqual({ status: "not_found" });
    expect(repository.markOpened).not.toHaveBeenCalled();
  });

  it("answers not_found for a card that is missing or belongs to somebody else", async () => {
    const { deps } = makeDeps({ markOpened: async () => false });

    expect(await openMyCard(actor, CARD, deps)).toEqual({ status: "not_found" });
  });

  it("rethrows an error that is not about the session", async () => {
    const { deps } = makeDeps({
      markOpened: async () => {
        throw new Error("database down");
      },
    });

    await expect(openMyCard(actor, CARD, deps)).rejects.toThrow("database down");
  });
});
