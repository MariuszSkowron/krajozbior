import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PlaceTile, type TilePlace } from "@/app/collections/[slug]/place-tile";

const place: TilePlace = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Zamek w Pęzinie",
  address: "Pęzino, woj. zachodniopomorskie",
  position: 2,
  thumb: { photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b", width: 1280, height: 853 },
};

const render = (props: Partial<Parameters<typeof PlaceTile>[0]> = {}) =>
  renderToStaticMarkup(
    createElement("ol", null, createElement(PlaceTile, { place, state: null, ...props })),
  );

describe("PlaceTile (kafelek miejsca w kolekcji)", () => {
  it("links to the place and shows the padded number, the name and the address", () => {
    const html = render();

    expect(html).toContain(`href="/places/${place.id}"`);
    expect(html).toContain(">02<");
    expect(html).toContain(">Zamek w Pęzinie<");
    expect(html).toContain(">Pęzino, woj. zachodniopomorskie<");
  });

  it("carries the collection of the page in the link to the place", () => {
    expect(render({ collectionSlug: "muzea" })).toContain(
      `href="/places/${place.id}?kolekcja=muzea"`,
    );
  });

  it("says in text that the place gives the card of the event, next to the legendary mark (P-1)", () => {
    const html = render({ place: { ...place, eventCard: true, legendaryCard: true } });

    expect(html).toMatch(
      /<span class="[^"]*legendaryMark[^"]*" data-testid="place-event-card-mark">Daje kartę<\/span>/,
    );
    expect(html).toContain('data-testid="place-legendary-mark"');
    expect(html.indexOf("place-legendary-mark")).toBeLessThan(
      html.indexOf("place-event-card-mark"),
    );
  });

  it("has no mark about the card of an event without the flag", () => {
    expect(render({ place: { ...place, eventCard: false } })).not.toContain("Daje kartę");
    expect(render()).not.toContain("place-event-card-mark");
  });

  it("gives a guest no state, no badge and no dimming", () => {
    const html = render({ state: null });

    expect(html).not.toContain("Odwiedzone");
    expect(html).not.toContain("Do odkrycia");
    expect(html).not.toContain("Z przeszłości");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain('aria-hidden="true"');
  });

  it("marks a visited place with the word and a decorative tick", () => {
    for (const [state, word] of [
      ["on_site", "Odwiedzone"],
      ["past", "Z przeszłości"],
    ] as const) {
      const html = render({ state });

      expect(html).toContain(`>${word}</span>`);
      // The tick is decorative (hidden from a screen reader): the state is in the word.
      expect(html).toMatch(/<span[^>]*aria-hidden="true"[^>]*><svg/);
      expect(html).not.toContain("Do odkrycia");
    }
  });

  it("dims a place the explorer has not visited and says so in words", () => {
    const html = render({ state: "todo" });

    expect(html).toContain("Do odkrycia");
    expect(html).not.toContain("<svg");
    expect(html).not.toContain('aria-hidden="true"');
  });

  it("in the plain mode has no number, no 'Do odkrycia' and no dimming for a place not yet visited", () => {
    const html = render({ state: "todo", plain: true, note: "Zapisano: 1.12.2026" });

    expect(html).not.toContain(">02<");
    expect(html).not.toContain("Do odkrycia");
    expect(html).not.toContain("todo");
    expect(html).toContain("Zapisano: 1.12.2026");
    expect(html).toContain(">Zamek w Pęzinie<");
  });

  it("in the plain mode still marks a visited place, without the number", () => {
    const html = render({ state: "on_site", plain: true });

    expect(html).toContain(">Odwiedzone</span>");
    expect(html).not.toContain(">02<");
    expect(html).not.toContain(" · ");
    expect(html).toMatch(/<span[^>]*aria-hidden="true"[^>]*><svg/);
  });

  it("keeps a tile without a photo and without an address whole", () => {
    const html = render({ place: { ...place, thumb: null, address: "" } });

    expect(html).not.toContain("<img");
    expect(html).not.toContain("Pęzino");
    expect(html).toContain(">Zamek w Pęzinie<");
  });

  it("says in words until when a closed place is shut, below the address (the name keeps its height)", () => {
    const html = render({ place: { ...place, closedUntil: "2027-03-15" }, state: "todo" });

    expect(html).toContain("Zamknięte do 15 marca 2027");
    // Not above the name: titles of the tiles in a row start at the same height.
    expect(html.indexOf("Zamknięte do")).toBeGreaterThan(html.indexOf(">Zamek w Pęzinie<"));
    expect(html).not.toMatch(/Do odkrycia<\/span><span[^>]*>Zamknięte do/);
  });

  it("shows the closed mark to a guest as well (no state)", () => {
    const html = render({ place: { ...place, closedUntil: "2027-03-15" }, state: null });

    expect(html).toContain("Zamknięte do 15 marca 2027");
  });

  it("in the plain mode gives the closed mark its own row, with no state row for a place not visited", () => {
    const html = render({
      place: { ...place, closedUntil: "2027-03-15" },
      state: "todo",
      plain: true,
      note: "Zapisano: 1.12.2026",
    });

    expect(html).toContain("Zamknięte do 15 marca 2027");
    expect(html).not.toContain("Do odkrycia");
    expect(html.indexOf("Zamknięte do")).toBeLessThan(html.indexOf("Zapisano"));
  });

  it("shows nothing about a closure that does not last", () => {
    expect(render({ place: { ...place, closedUntil: null } })).not.toContain("Zamknięte");
    expect(render()).not.toContain("Zamknięte");
  });

  it("is a label of the checkbox in the picking mode, not a link", () => {
    const html = render({ state: "todo", pick: createElement("input", { type: "checkbox" }) });

    expect(html).toContain("<label");
    expect(html).not.toContain("<a ");
    expect(html).toContain('type="checkbox"');
  });
});
