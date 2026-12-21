import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EventBars, EventPlaceExcluded } from "@/app/event-notice/event-bar";
import { EVENT_BAR_LABEL, type EventBarModel } from "@/features/events/domain/event-notice";

describe("the bar of an event with a special card", () => {
  it("puts the label in its own line above the name and the time", () => {
    const html = renderToStaticMarkup(
      EventBars({
        bars: [
          {
            id: "e1",
            label: EVENT_BAR_LABEL,
            name: "Noc Muzeów",
            when: "sobota, 12 grudnia, 10:00–18:00",
            description: null,
            lines: ["Pierwsze zdanie.", "Drugie zdanie."],
            held: false,
            cancelled: false,
            cardPlaces: null,
          },
        ],
      }),
    );

    expect(html).toMatch(/<p class="[^"]*label[^"]*">Wydarzenie z kartą specjalną<\/p>/);
    expect(html).toContain("<strong>Noc Muzeów</strong>, sobota, 12 grudnia, 10:00–18:00");
    expect(html.indexOf("Wydarzenie z kartą specjalną")).toBeLessThan(html.indexOf("Noc Muzeów"));
    expect(html.indexOf("Pierwsze zdanie.")).toBeLessThan(html.indexOf("Drugie zdanie."));
  });

  const bar = (extra: Partial<EventBarModel>): EventBarModel => ({
    id: "e1",
    label: EVENT_BAR_LABEL,
    name: "Noc Muzeów",
    when: "sobota, 12 grudnia, 10:00–18:00",
    description: null,
    lines: ["Masz już kartę z tego wydarzenia."],
    held: false,
    cancelled: false,
    cardPlaces: null,
    ...extra,
  });

  it("names the places that give the card in a line right after the first sentence (T-22)", () => {
    const html = renderToStaticMarkup(
      EventBars({
        collectionSlug: "muzea",
        bars: [
          bar({
            lines: [
              "Kartę legendarną dają tylko oznaczone niżej miejsca: 3 z 20.",
              "Jedna karta na osobę.",
            ],
            cardPlaces: [
              { id: "p1", name: "Zamek" },
              { id: "p2", name: "Baszta & Brama" },
              { id: "p3", name: "Młyn" },
            ],
          }),
        ],
      }),
    );
    const row = /<p class="[^"]*line[^"]*" data-testid="event-card-places">(.*?)<\/p>/.exec(
      html,
    )?.[1];

    expect(row).toContain("Miejsca z kartą: ");
    expect(row).toContain('<a href="/places/p1?kolekcja=muzea">Zamek</a>, ');
    expect(row).toContain('<a href="/places/p2?kolekcja=muzea">Baszta &amp; Brama</a> i ');
    expect(row?.endsWith('<a href="/places/p3?kolekcja=muzea">Młyn</a>.')).toBe(true);
    expect(html.indexOf("3 z 20.")).toBeLessThan(html.indexOf("event-card-places"));
    expect(html.indexOf("event-card-places")).toBeLessThan(html.indexOf("Jedna karta na osobę."));
  });

  it("says Miejsce z kartą for one place, and names none without the collection or the list", () => {
    const one = renderToStaticMarkup(
      EventBars({
        collectionSlug: "muzea",
        bars: [bar({ cardPlaces: [{ id: "p1", name: "Zamek" }] })],
      }),
    );

    expect(one).toContain("Miejsce z kartą: ");
    expect(one).toContain(">Zamek</a>.</p>");

    const noSlug = renderToStaticMarkup(
      EventBars({ bars: [bar({ cardPlaces: [{ id: "p1", name: "Zamek" }] })] }),
    );

    expect(noSlug).not.toContain("event-card-places");
    expect(
      renderToStaticMarkup(EventBars({ collectionSlug: "muzea", bars: [bar({})] })),
    ).not.toContain("event-card-places");
  });

  it("shows the description as plain text between the time and the sentences", () => {
    const description = `Spacer & "latarnia" > fale\nhttps://example.org/${"a".repeat(280)}`;
    const html = renderToStaticMarkup(EventBars({ bars: [bar({ description })] }));

    // Escaped by React: no markup from the text, no link made from the address.
    expect(html).toContain("Spacer &amp; &quot;latarnia&quot; &gt; fale\nhttps://example.org/");
    expect(html).not.toContain("<a ");
    expect(html).toMatch(/<p class="[^"]*description[^"]*" data-testid="event-description">/);
    expect(html.indexOf("sobota")).toBeLessThan(html.indexOf("Spacer"));
    expect(html.indexOf("Spacer")).toBeLessThan(html.indexOf("Masz już kartę"));
  });

  it("shows no description element without a description", () => {
    expect(renderToStaticMarkup(EventBars({ bars: [bar({})] }))).not.toContain("event-description");
  });

  it("adds the link after the sentence of the owner of the card, with the address of the page", () => {
    const html = renderToStaticMarkup(
      EventBars({ bars: [bar({ held: true })], heldHref: "/my/collections#karty-legendarne" }),
    );

    expect(html).toContain(
      'Masz już kartę z tego wydarzenia. <a data-testid="event-held-link" href="/my/collections#karty-legendarne">Zobacz kartę</a>',
    );
  });

  it("adds no link to a bar that is not the owner's, or when the page gives no address", () => {
    expect(
      renderToStaticMarkup(EventBars({ bars: [bar({})], heldHref: "/my/collections" })),
    ).not.toContain("Zobacz kartę");
    expect(renderToStaticMarkup(EventBars({ bars: [bar({ held: true })] }))).not.toContain(
      "Zobacz kartę",
    );
  });

  it("renders nothing without a bar", () => {
    expect(EventBars({ bars: [] })).toBeNull();
  });

  it("says in one sentence that a marked place gives no card", () => {
    expect(
      renderToStaticMarkup(EventPlaceExcluded({ sentence: "To miejsce nie daje karty." })),
    ).toContain("To miejsce nie daje karty.");
  });
});
