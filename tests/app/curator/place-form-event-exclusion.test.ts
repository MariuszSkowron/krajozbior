import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { PlaceForm } = await import("@/app/curator/place-form");

// E6-1b: the field for the mark of a place for events is back in the form of a place (it was hidden
// in E6-1a, until the panel of events existed). The stored value is shown, so saving a place sends
// what the curator sees and never changes the mark by accident.
const stored = {
  id: "p1",
  version: 3,
  name: "Kaplica",
  description: "",
  address: "",
  accessInfo: "",
  accessRestriction: "none" as const,
  eventExclusion: "memorial" as const,
  unavailableUntil: null,
  unavailableReason: null,
  unavailableMessage: null,
  unavailableSetOn: null,
  descriptionReferences: [],
  latitude: 54.1,
  longitude: 18.7,
  visitRadiusM: 200,
};

const options = (html: string) =>
  [...html.matchAll(/<option[^>]*value="([a-z]+)"[^>]*>([^<]*)<\/option>/g)].map(
    (match) => `${match[1]}:${match[2]}`,
  );

describe("PlaceForm and the mark of a place for events", () => {
  it("shows the field with the stored mark when a place is edited", () => {
    const html = renderToStaticMarkup(
      createElement(PlaceForm, {
        mode: "edit",
        collectionId: "c1",
        today: "2026-12-10",
        place: stored,
      }),
    );

    expect(html).toContain("Udział w wydarzeniach z kartą specjalną");
    expect(html).not.toContain("Bez wydarzeń z kartą specjalną");
    expect(html).toContain("Miejsca kultu, miejsca pamięci i tereny wojskowe nie biorą udziału");
    expect(html).toContain('name="eventExclusion"');
    expect(html).toMatch(/<option[^>]*value="memorial"[^>]*selected/);
    expect(options(html)).toEqual(
      expect.arrayContaining([
        "none:Zwykłe miejsce — może dawać kartę",
        "worship:Miejsce kultu — bez karty",
        "memorial:Miejsce pamięci — bez karty",
        "military:Teren wojskowy — bez karty",
      ]),
    );
  });

  it("offers the neutral mark when a place is added", () => {
    const html = renderToStaticMarkup(
      createElement(PlaceForm, { mode: "create", collectionId: "c1", collectionPoints: [] }),
    );

    expect(html).toContain('name="eventExclusion"');
    expect(html).toMatch(/<option[^>]*value="none"[^>]*selected/);
  });
});
