import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { cardContent, nextSealed, StashView, type StashCardView } from "@/app/my/stash/stash-view";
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
  ...over,
});

const render = (cards: readonly StashCardView[], truncated = false) =>
  renderToStaticMarkup(createElement(StashView, { cards, truncated }));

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

describe("StashView", () => {
  it("says the stash is empty and leads to the collections", () => {
    const html = render([]);

    expect(html).toContain("Skrytka jest pusta");
    expect(html).toContain("za wizytę na miejscu podczas wydarzenia z kartą specjalną");
    expect(html).toContain('href="/search"');
    expect(html).not.toContain("Twoje karty");
  });

  it("starts with the first sealed card on the scene and lists all cards", () => {
    const html = render([
      card({ id: "a", eventName: "Dawna noc", opened: true }),
      card({ id: "b", eventName: "Nowa noc" }),
    ]);

    // The scene: sealed, with the veil named after the card.
    expect(html).toContain('data-state="sealed"');
    expect(html).toContain("Odsłoń kartę: Nowa noc");
    expect(html).toContain('aria-label="Karta: Nowa noc"');
    // The list: both cards, the sealed one marked, the opened one with its date, the scene's card current.
    expect(html).toContain("Twoje karty (2)");
    expect(html).toContain("Do odsłonięcia");
    expect(html).toContain("16.05.2026, 22:40");
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  });

  it("starts with the newest card, already revealed, when every card is opened", () => {
    const html = render([card({ id: "a", opened: true }), card({ id: "b", opened: true })]);

    expect(html).toContain('data-state="revealed"');
    expect(html).not.toContain("Do odsłonięcia");
    // The actions stand under a revealed card: the place, and no "next" when nothing waits.
    expect(html).toContain('href="/places/p1"');
    expect(html).not.toContain("Następna karta");
  });

  it("leaves out the link to a place that is gone (the interaction with the next card is in the E2E)", () => {
    const html = render([card({ id: "a", opened: true, placeId: null })]);

    expect(html).not.toContain("Zobacz miejsce");
  });

  it("says when more cards exist than the list shows", () => {
    expect(render([card()], true)).toContain("Pokazujemy 200 najnowszych kart.");
    expect(render([card()], false)).not.toContain("Pokazujemy 200 najnowszych kart.");
  });

  it("shows the photo of the place with its credit under the card", () => {
    const html = render([card({ opened: true, cover })]);

    expect(html).toContain(`/media/p/${cover.photoId}/main`);
    expect(html).toContain("Zdjęcie: ");
    expect(html).toContain("Fikcyjny Autor");
  });
});
