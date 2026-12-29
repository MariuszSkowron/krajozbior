import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { EventsSection } = await import("@/app/curator/events-section");
const { FeedbackRegion, afterLabel } = await import("@/app/curator/curator-ui");
const { HIDDEN_FIELD_HINT } = await import("@/app/curator/failure-message");

const draft = {
  id: "e1",
  name: "Noc Muzeów",
  description: null,
  startsAt: "2026-12-12T09:00:00.000Z",
  endsAt: "2026-12-12T17:00:00.000Z",
  scope: "all_places" as const,
  status: "draft" as const,
  cardCategory: "krajozbior" as const,
  expectedAttendance: null,
  version: 1,
  placeIds: [],
};

const render = (announceEnabled: boolean) =>
  renderToStaticMarkup(
    createElement(EventsSection, {
      collectionId: "c1",
      collectionTitle: "Muzea",
      events: [draft],
      places: [],
      announceEnabled,
      nowIso: "2026-12-06T10:00:00.000Z",
    }),
  );

describe("the button Ogłoś of a draft", () => {
  it("is not offered while announcing is switched off; the notice says why", () => {
    const html = render(false);

    expect(html).not.toContain("Ogłoś");
    expect(html).toContain("Ogłaszanie wydarzeń jest wyłączone.");
    expect(html).toContain("Edytuj");
  });

  it("is offered while announcing is switched on", () => {
    expect(render(true)).toContain("Ogłoś");
  });
});

describe("the summary of errors after a label", () => {
  it("starts the sentence about hidden characters with a small letter", () => {
    expect(afterLabel(HIDDEN_FIELD_HINT)).toMatch(/^w tekście są niewidoczne znaki/);
    expect(afterLabel("Wpisz nazwę.")).toBe("Wpisz nazwę.");
  });

  it("shows it in the link of the field", () => {
    const html = renderToStaticMarkup(
      createElement(FeedbackRegion, {
        feedback: {
          kind: "error",
          message: "Popraw zaznaczone pola.",
          fields: ["title"],
          stale: false,
          hints: { title: HIDDEN_FIELD_HINT },
        },
        fields: { title: ["f-title", "Nazwa"] },
      }),
    );

    expect(html).toContain("Nazwa: w tekście są niewidoczne znaki");
  });
});
