import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EventBars, EventPlaceExcluded } from "@/app/event-notice/event-bar";
import { EVENT_BAR_LABEL } from "@/features/events/domain/event-notice";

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
            lines: ["Pierwsze zdanie.", "Drugie zdanie."],
            cancelled: false,
          },
        ],
      }),
    );

    expect(html).toMatch(/<p class="[^"]*label[^"]*">Wydarzenie z kartą specjalną<\/p>/);
    expect(html).toContain("<strong>Noc Muzeów</strong>, sobota, 12 grudnia, 10:00–18:00");
    expect(html.indexOf("Wydarzenie z kartą specjalną")).toBeLessThan(html.indexOf("Noc Muzeów"));
    expect(html.indexOf("Pierwsze zdanie.")).toBeLessThan(html.indexOf("Drugie zdanie."));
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
