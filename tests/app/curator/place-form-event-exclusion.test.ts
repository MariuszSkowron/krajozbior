import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { PlaceForm } = await import("@/app/curator/place-form");

// E6-1a: the field for the mark of a place for events waits for the events panel (E6-1b). The
// form neither shows it nor sends it, so saving a place never changes the stored mark.
const stored = {
  id: "p1",
  version: 3,
  name: "Kaplica",
  description: "",
  address: "",
  accessInfo: "",
  accessRestriction: "none" as const,
  unavailableUntil: null,
  unavailableReason: null,
  unavailableMessage: null,
  unavailableSetOn: null,
  latitude: 54.1,
  longitude: 18.7,
  visitRadiusM: 200,
};

describe("PlaceForm and the mark of a place for events", () => {
  it("has no field for the mark when a place is edited", () => {
    const html = renderToStaticMarkup(
      createElement(PlaceForm, {
        mode: "edit",
        collectionId: "c1",
        today: "2026-12-10",
        // A place the database knows as a memorial: the form does not get to see it.
        place: { ...stored, eventExclusion: "memorial" } as typeof stored,
      }),
    );

    expect(html).not.toContain("eventExclusion");
    expect(html).not.toContain("place-event-exclusion");
    expect(html).not.toContain("Wydarzenia z kartą specjalną");
    expect(html).not.toContain("memorial");
  });

  it("has no field for the mark when a place is added", () => {
    const html = renderToStaticMarkup(
      createElement(PlaceForm, { mode: "create", collectionId: "c1", collectionPoints: [] }),
    );

    expect(html).not.toContain("eventExclusion");
    expect(html).not.toContain("Wydarzenia z kartą specjalną");
  });
});
