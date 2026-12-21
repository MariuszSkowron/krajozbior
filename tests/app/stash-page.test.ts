import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Skrytka (E6-4, Q2): poczekalnia kart do odsłonięcia. Strona czyta tylko karty zakryte, wybiera
// kartę startową z adresu (`?karta=`), a pustą skrytkę rozróżnia po liczbie wszystkich kart konta.
const mocks = vi.hoisted(() => ({
  getActor: vi.fn(),
  redirect: vi.fn(),
  listSealed: vi.fn(),
  countCards: vi.fn(),
  logReadFailure: vi.fn(),
}));

vi.mock("@/features/cards/application/cards", () => ({
  listMySealedCards: mocks.listSealed,
  countMyCards: mocks.countCards,
}));
vi.mock("@/features/cards/infrastructure/cards-deps", () => ({ getCardsDeps: () => ({}) }));
vi.mock("@/app/request-actor", () => ({
  getRequestActor: mocks.getActor,
  logReadFailure: mocks.logReadFailure,
  loginHref: (path: string) => `/login?returnTo=${encodeURIComponent(path)}`,
}));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    mocks.redirect(url);
    throw new Error("NEXT_REDIRECT");
  },
}));

const { default: StashPage } = await import("@/app/my/stash/page");

const actor = { id: "11111111-1111-4111-8111-111111111111", role: "user" };
const CARD_A = "55555555-5555-4555-8555-555555555551";
const CARD_B = "55555555-5555-4555-8555-555555555552";

const sealed = (id: string, eventName: string, collectionSlug: string | null = "wieze-a1b2c3") => ({
  id,
  eventName,
  collectionTitle: "Wieże",
  placeName: "Wieża",
  category: "culture_night" as const,
  grantedAt: new Date("2026-12-05T20:40:00Z"),
  openedAt: null,
  placeId: null,
  cover: null,
  collectionSlug,
});

const okWith = (cards: unknown[], truncated = false) => ({
  status: "ok",
  value: { cards, truncated },
});
const render = async (search: Record<string, string | string[] | undefined> = {}) =>
  renderToStaticMarkup(await StashPage({ searchParams: Promise.resolve(search) }));

beforeEach(() => {
  mocks.getActor.mockReset().mockResolvedValue(actor);
  mocks.redirect.mockReset();
  mocks.logReadFailure.mockReset();
  mocks.listSealed.mockReset().mockResolvedValue(okWith([]));
  mocks.countCards.mockReset().mockResolvedValue({ status: "ok", value: { total: 0, sealed: 0 } });
});

describe("the stash page", () => {
  it("sends a guest to the login and back here, and reads nothing", async () => {
    mocks.getActor.mockResolvedValue(null);

    await expect(render()).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledWith("/login?returnTo=%2Fmy%2Fstash");
    expect(mocks.listSealed).not.toHaveBeenCalled();
  });

  it("sends the actor to the login when the read says unauthenticated", async () => {
    mocks.listSealed.mockResolvedValue({ status: "unauthenticated" });

    await expect(render()).rejects.toThrow("NEXT_REDIRECT");
  });

  it("shows only the sealed cards the read gave, and never the welcome card", async () => {
    mocks.listSealed.mockResolvedValue(
      okWith([sealed(CARD_A, "Noc Jeden"), sealed(CARD_B, "Noc Dwa")]),
    );

    const html = await render();

    expect(mocks.listSealed).toHaveBeenCalledWith(actor, expect.anything());
    expect(html).toContain("Do odsłonięcia (2)");
    expect(html).toContain('aria-label="Karta: Noc Jeden"');
    expect(html).not.toContain("Witaj w Krajozbiorze");
    expect(html).not.toContain("Powitalna");
    // Cards are there, so no count is read.
    expect(mocks.countCards).not.toHaveBeenCalled();
  });

  it("starts from the card of the address when it is a waiting one (R26), else from the first", async () => {
    mocks.listSealed.mockResolvedValue(
      okWith([sealed(CARD_A, "Noc Jeden"), sealed(CARD_B, "Noc Dwa")]),
    );

    expect(await render({ karta: CARD_B })).toContain('aria-label="Karta: Noc Dwa"');
    expect(await render({ karta: "99999999-9999-4999-8999-999999999999" })).toContain(
      'aria-label="Karta: Noc Jeden"',
    );
    expect(await render({ karta: "not-a-uuid" })).toContain('aria-label="Karta: Noc Jeden"');
    expect(await render({ karta: [CARD_B, CARD_A] })).toContain('aria-label="Karta: Noc Jeden"');
  });

  it("says there is nothing to reveal when the account has only opened cards (T-19)", async () => {
    mocks.countCards.mockResolvedValue({ status: "ok", value: { total: 4, sealed: 0 } });

    const html = await render();

    expect(html).toContain("Nie masz kart do odsłonięcia");
    expect(html).toContain('href="/my/collections#karty-legendarne"');
  });

  it("says the stash is empty for an account without cards, and when the count cannot be read", async () => {
    expect(await render()).toContain("Skrytka jest pusta");

    mocks.countCards.mockResolvedValue({ status: "unauthenticated" });
    expect(await render()).toContain("Skrytka jest pusta");

    mocks.countCards.mockRejectedValue(new Error("db down"));
    expect(await render()).toContain("Skrytka jest pusta");
    expect(mocks.logReadFailure).toHaveBeenCalledWith("Stash count read", expect.any(Error));
  });

  it("ends in the error page of the stash when the read fails, and logs the class only", async () => {
    mocks.listSealed.mockRejectedValue(new Error("db down"));

    await expect(render()).rejects.toThrow("Stash read failed");
    expect(mocks.logReadFailure).toHaveBeenCalledWith("Stash read", expect.any(Error));
  });

  it("says when more waiting cards exist than the list shows (T-20)", async () => {
    mocks.listSealed.mockResolvedValue(okWith([sealed(CARD_A, "Noc Jeden")], true));

    expect(await render()).toContain("Pokazujemy 200 najnowszych kart do odsłonięcia.");
  });
});
