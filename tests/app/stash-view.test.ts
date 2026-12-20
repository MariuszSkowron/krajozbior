import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  cardContent,
  collectionLinkOf,
  nextSealed,
  postOpen,
  sceneKey,
  shouldRefocusAfterFailure,
  StashView,
  stashStatusMessage,
  waitingCards,
  type StashCardView,
} from "@/app/my/stash/stash-view";
import type { PlaceCover } from "@/features/catalog/application/catalog-types";

const cover: PlaceCover = {
  photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
  width: 1280,
  height: 853,
  altText: "Wieża",
  title: null,
  authorText: "Fikcyjny Autor",
  authorUrl: null,
  sourceUrl: null,
  sourceKind: "own",
  licenseCode: "cc-by-sa-4.0",
  licenseUrl: null,
  licenseLabel: "CC BY-SA 4.0",
};

const card = (over: Partial<StashCardView> = {}): StashCardView => ({
  id: "c1",
  eventName: "Noc Muzeów",
  collectionTitle: "Wieże",
  placeName: "Wieża ciśnień",
  category: "culture_night",
  dateLabel: "16.05.2026, 22:40",
  opened: false,
  placeId: "p1",
  cover: null,
  collectionSlug: "wiezy-a1b2c3",
  ...over,
});

const render = (
  cards: readonly StashCardView[],
  truncated = false,
  extra: { hasOpenedCards?: boolean; startCardId?: string | null } = {},
) =>
  renderToStaticMarkup(
    createElement(StashView, { cards, truncated, hasOpenedCards: false, ...extra }),
  );

describe("cardContent", () => {
  it("gives the texts of the card and no photo when the place has none", () => {
    expect(cardContent(card())).toEqual({
      eventName: "Noc Muzeów",
      collectionTitle: "Wieże",
      placeName: "Wieża ciśnień",
      dateLabel: "16.05.2026, 22:40",
      category: "culture_night",
    });
  });

  it("adds the photo of the place with its sources and the credit", () => {
    const content = cardContent(card({ cover }));

    expect(content.photo).toMatchObject({ src: `/media/p/${cover.photoId}/main`, width: 1280 });
    expect(content.photoCredit).toBeTruthy();
  });
});

describe("nextSealed", () => {
  const cards = [card({ id: "a" }), card({ id: "b" }), card({ id: "c" })];

  it("takes the first sealed card other than the given one", () => {
    expect(nextSealed(cards, new Set(), "a")?.id).toBe("b");
    expect(nextSealed(cards, new Set(["b"]), "a")?.id).toBe("c");
  });

  it("is null when nothing else waits", () => {
    expect(nextSealed(cards, new Set(["b", "c"]), "a")).toBeNull();
    expect(nextSealed([card({ id: "a" })], new Set(), "a")).toBeNull();
  });
});

describe("postOpen", () => {
  it("is true when the server saved the opening", async () => {
    const fetcher = vi.fn().mockResolvedValue({ ok: true });

    expect(await postOpen("c1", fetcher)).toBe(true);
    expect(fetcher).toHaveBeenCalledWith("/api/me/cards/c1/open", { method: "POST" });
  });

  it("is false when the server refuses or the network fails", async () => {
    expect(await postOpen("c1", vi.fn().mockResolvedValue({ ok: false }))).toBe(false);
    expect(await postOpen("c1", vi.fn().mockRejectedValue(new Error("offline")))).toBe(false);
  });
});

describe("shouldRefocusAfterFailure", () => {
  it("moves focus back only while the same card is still on the scene", () => {
    expect(shouldRefocusAfterFailure("a", "a")).toBe(true);
    expect(shouldRefocusAfterFailure("b", "a")).toBe(false);
    expect(shouldRefocusAfterFailure(null, "a")).toBe(false);
  });
});

describe("sceneKey", () => {
  it("changes with every failed save, so the card goes back under the veil", () => {
    expect(sceneKey("c1", 0)).not.toBe(sceneKey("c1", 1));
    expect(sceneKey("c1", 1)).not.toBe(sceneKey("c2", 1));
    expect(sceneKey("c1", 1)).toBe(sceneKey("c1", 1));
  });
});

describe("StashView", () => {
  it("keeps an empty status region in the page, so a screen reader announces a later message", () => {
    const html = render([card()]);

    // One region only (the scene's own), empty at the start.
    expect(html.match(/aria-live=/g)).toHaveLength(1);
    expect(html).toMatch(/<div class="[^"]*" aria-live="polite" aria-atomic="true"><\/div>/);
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain("Nie udało się zapisać");
  });

  it("says 'Skrytka' once at the top: the heading of the page, not the kicker of the scene", () => {
    expect(render([card()])).not.toContain(">Skrytka<");
  });

  it("shows the emblem of the category on every waiting card in the list", () => {
    const html = render([
      card({ id: "b", category: "culture_night" }),
      card({ id: "c", category: "nature_sky" }),
    ]);

    // The scene has its own emblems for "b"; the list is what comes after its heading.
    const list = html.slice(html.indexOf("Do odsłonięcia ("));

    expect(list.match(/data-emblem="[a-z_]+"/g)).toEqual([
      'data-emblem="culture_night"',
      'data-emblem="nature_sky"',
    ]);
  });

  it("puts the list emblem on its own night tile, so it reads in the light theme too", () => {
    const html = render([card({ id: "b", category: "culture_night" })]);
    const list = html.slice(html.indexOf("Do odsłonięcia ("));

    expect(list).toMatch(/<span class="theme-dark [^"]*" aria-hidden="true">/);
  });

  it("says the stash is empty for an account without cards and leads to the collections", () => {
    const html = render([]);

    expect(html).toContain("Skrytka jest pusta");
    expect(html).toContain("Kartę legendarną dostaniesz za wizytę na miejscu w czasie wydarzenia.");
    expect(html).not.toContain("kartą specjalną");
    expect(html).toContain('href="/search"');
    expect(html).not.toContain("Do odsłonięcia (");
  });

  it("says there is nothing to reveal for an account whose cards are all opened, and leads to Moje kolekcje (T-19)", () => {
    const html = render([], false, { hasOpenedCards: true });

    expect(html).toContain("Nie masz kart do odsłonięcia");
    expect(html).toContain("Odsłonięte karty są w Moich kolekcjach.");
    expect(html).toContain('href="/my/collections#karty-legendarne"');
    expect(html).toContain(">Moje kolekcje<");
    expect(html).not.toContain("Skrytka jest pusta");
  });

  it("starts with the first card on the scene, sealed, and lists the waiting cards with their number (T-18)", () => {
    const html = render([
      card({ id: "a", eventName: "Dawna noc" }),
      card({ id: "b", eventName: "Nowa noc" }),
    ]);

    // The scene: sealed, with the veil named after the card.
    expect(html).toContain('data-state="sealed"');
    expect(html).toMatch(
      /Odsłoń<\/span> <span class="[^"]*">Noc kultury<\/span> <span class="[^"]*">Krajozbiór<\/span><span class="[^"]*">\(Dawna noc\)</,
    );
    expect(html).toContain('aria-label="Karta: Dawna noc"');
    expect(html).toContain("Do odsłonięcia (2)");
    expect(html).not.toContain("Twoje karty");
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    // Nothing is revealed yet: the actions of a revealed card are not in the page.
    expect(html).not.toContain("Zobacz w kolekcji");
  });

  it("starts with the card of the address when it is among the waiting ones, else with the first (R26)", () => {
    const cards = [
      card({ id: "a", eventName: "Dawna noc" }),
      card({ id: "b", eventName: "Nowa noc" }),
    ];

    expect(render(cards, false, { startCardId: "b" })).toContain('aria-label="Karta: Nowa noc"');
    expect(render(cards, false, { startCardId: "zzz" })).toContain('aria-label="Karta: Dawna noc"');
    expect(render(cards, false, { startCardId: null })).toContain('aria-label="Karta: Dawna noc"');
  });

  it("says when more cards exist than the list shows (T-20)", () => {
    expect(render([card()], true)).toContain("Pokazujemy 200 najnowszych kart do odsłonięcia.");
    expect(render([card()], false)).not.toContain("najnowszych kart");
  });
});

describe("what the scene says after a reveal", () => {
  const a = card({ id: "a", collectionTitle: "Wieże Tczewa" });

  it("says where the card went, with the title of the collection (T-16)", () => {
    expect(stashStatusMessage(a, new Set(["a"]), false)).toBe(
      "Karta trafiła do kolekcji Wieże Tczewa.",
    );
  });

  it("is silent while the card is sealed, and says the card waits when the save failed", () => {
    expect(stashStatusMessage(a, new Set(), false)).toBe("");
    expect(stashStatusMessage(a, new Set(["b"]), false)).toBe("");
    expect(stashStatusMessage(a, new Set(), true)).toContain("Karta nadal czeka w skrytce");
    // A failed save wins over the sentence about the collection.
    expect(stashStatusMessage(a, new Set(["a"]), true)).toContain("Nie udało się zapisać");
  });

  it("takes an opened card off the list but keeps the rest, in order", () => {
    const cards = [card({ id: "a" }), card({ id: "b" }), card({ id: "c" })];

    expect(waitingCards(cards, new Set(["b"])).map((c) => c.id)).toEqual(["a", "c"]);
    expect(waitingCards(cards, new Set(["a", "b", "c"]))).toEqual([]);
  });

  it("leads to the cards on the page of the collection, or to Moje kolekcje when it is not public (T-17)", () => {
    expect(collectionLinkOf(a)).toEqual({
      href: "/collections/wiezy-a1b2c3#twoje-karty",
      label: "Zobacz w kolekcji",
    });
    expect(collectionLinkOf(card({ collectionSlug: null }))).toEqual({
      href: "/my/collections#karty-legendarne",
      label: "Zobacz w Moich kolekcjach",
    });
  });
});
