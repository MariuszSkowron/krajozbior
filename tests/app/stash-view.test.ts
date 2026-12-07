import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  cardContent,
  nextSealed,
  postOpen,
  sceneKey,
  shouldRefocusAfterFailure,
  StashView,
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

    expect(html).toMatch(/<p class="[^"]*" role="status"><\/p>/);
    expect(html).not.toContain("Nie udało się zapisać");
  });

  it("says 'Skrytka' once at the top: the heading of the page, not the kicker of the scene", () => {
    expect(render([card()])).not.toContain(">Skrytka<");
  });

  it("shows the emblem of the category on every waiting card in the list, and none on opened ones", () => {
    const html = render([
      card({ id: "a", category: "heritage", opened: true }),
      card({ id: "b", category: "culture_night" }),
      card({ id: "c", category: "nature_sky" }),
    ]);

    // The scene has its own emblems for "b"; the list is what comes after its heading.
    const list = html.slice(html.indexOf("Twoje karty"));

    expect(list.match(/data-emblem="[a-z_]+"/g)).toEqual([
      'data-emblem="culture_night"',
      'data-emblem="nature_sky"',
    ]);
    expect(html).not.toContain('data-emblem="heritage"');
  });

  it("puts the list emblem on its own night tile, so it reads in the light theme too", () => {
    const html = render([card({ id: "b", category: "culture_night" })]);
    const list = html.slice(html.indexOf("Twoje karty"));

    expect(list).toMatch(/<span class="theme-dark [^"]*" aria-hidden="true">/);
  });

  it("says the stash is empty and leads to the collections", () => {
    const html = render([]);

    expect(html).toContain("Skrytka jest pusta");
    expect(html).toContain("Kartę legendarną dostaniesz za wizytę na miejscu w czasie wydarzenia.");
    expect(html).not.toContain("kartą specjalną");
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
    expect(html).toMatch(
      /Odsłoń<\/span> <span class="[^"]*">Noc kultury<\/span> <span class="[^"]*">Krajozbiór<\/span><span class="[^"]*">\(Nowa noc\)</,
    );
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
