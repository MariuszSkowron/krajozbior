import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { EventPlaces } = await import("@/app/curator/events-places");

const render = (busy: boolean) =>
  renderToStaticMarkup(
    createElement(EventPlaces, {
      collectionId: "c1",
      eventId: "e1",
      version: 1,
      placeIds: ["p1"],
      places: [
        {
          id: "p1",
          name: "Muzeum Morskie",
          address: "Gdańsk",
          closed: false,
          eventExclusion: "none" as const,
        },
      ],
      onSaved: () => undefined,
      busy,
    }),
  );

describe("the save button of the choice of places (K5-03, T-28)", () => {
  it("says Zapisz miejsca while nothing is going on", () => {
    const html = render(false);

    expect(html).toContain(">Zapisz miejsca</button>");
    expect(html).toContain('aria-disabled="false"');
  });

  it("says Zapisuję… and is disabled while the card waits for the new version", () => {
    const html = render(true);

    expect(html).toContain(">Zapisuję…</button>");
    expect(html).not.toContain(">Zapisz miejsca</button>");
    expect(html).toContain('aria-disabled="true"');
  });
});
