import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { PanelEvent } from "@/app/curator/events-form";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { EventsSection } = await import("@/app/curator/events-section");
const { PENDING_LABELS, QUESTIONS } = await import("@/app/curator/events-questions");

const base: PanelEvent = {
  id: "e1",
  name: "Noc Muzeów",
  description: null,
  startsAt: "2026-12-12T09:00:00.000Z",
  endsAt: "2026-12-12T17:00:00.000Z",
  scope: "all_places",
  status: "draft",
  cardCategory: "krajozbior",
  expectedAttendance: null,
  version: 1,
  placeIds: [],
};

const places = [
  {
    id: "p1",
    name: "Muzeum Morskie",
    address: "Gdańsk, Długa 1",
    closed: false,
    eventExclusion: "none" as const,
  },
  { id: "p2", name: "Park", address: "", closed: false, eventExclusion: "none" as const },
  {
    id: "p3",
    name: "Poza zakresem",
    address: "Sopot",
    closed: false,
    eventExclusion: "none" as const,
  },
];

const BEFORE = "2026-12-06T10:00:00.000Z";
const DURING = "2026-12-12T10:00:00.000Z";

function render(overrides: Partial<PanelEvent>, nowIso = BEFORE, announceEnabled = true) {
  return renderToStaticMarkup(
    createElement(EventsSection, {
      collectionId: "c1",
      collectionTitle: "Muzea",
      events: [{ ...base, ...overrides }],
      places,
      announceEnabled,
      nowIso,
    }),
  );
}

// The buttons of the card as text between the tags, so a name in the dialog does not count.
const hasButton = (html: string, label: string) => html.includes(`>${label}</button>`);

describe("which buttons an event has (only a draft is deleted)", () => {
  it("offers Usuń for a draft, also after its date", () => {
    expect(hasButton(render({}), "Usuń")).toBe(true);
    expect(hasButton(render({}, "2026-12-20T10:00:00.000Z"), "Usuń")).toBe(true);
  });

  it("does not offer Usuń for an announced event, before the start or during it", () => {
    for (const nowIso of [BEFORE, DURING]) {
      const html = render({ status: "announced" }, nowIso);

      expect(hasButton(html, "Usuń"), nowIso).toBe(false);
      expect(hasButton(html, "Odwołaj"), nowIso).toBe(true);
    }
  });

  it("does not offer Usuń or Odwołaj for a cancelled event, before the start or after it", () => {
    for (const nowIso of [BEFORE, "2026-12-20T10:00:00.000Z"]) {
      const html = render({ status: "cancelled" }, nowIso);

      expect(hasButton(html, "Usuń"), nowIso).toBe(false);
      expect(hasButton(html, "Odwołaj"), nowIso).toBe(false);
    }
  });

  it("does not offer Usuń for an ended announced event", () => {
    expect(hasButton(render({ status: "announced" }, "2026-12-20T10:00:00.000Z"), "Usuń")).toBe(
      false,
    );
  });
});

describe("the question before an action", () => {
  it("asks before announcing, and says an announced event is only cancelled", () => {
    expect(QUESTIONS.announce).toEqual({
      title: "Ogłosić wydarzenie?",
      text: "Odkrywcy zobaczą je na stronie kolekcji. Ogłoszonego wydarzenia nie usuniesz, możesz je tylko odwołać.",
      confirm: "Ogłoś wydarzenie",
      danger: false,
    });
    // The button of the card opens the question: it does not send anything by itself.
    expect(hasButton(render({}), "Ogłoś")).toBe(true);
    expect(hasButton(render({}), "Wróć")).toBe(true);
  });

  it("has the texts of the cancellation and of deleting a draft", () => {
    expect(QUESTIONS.cancel.title).toBe("Odwołać wydarzenie?");
    expect(QUESTIONS.cancel.confirm).toBe("Odwołaj wydarzenie");
    expect(QUESTIONS.delete).toMatchObject({ title: "Usunąć szkic?", confirm: "Usuń szkic" });
    // The window starts with the cancellation, so these are the texts in the markup of the card.
    expect(render({ status: "announced" })).toContain(QUESTIONS.cancel.text);
  });

  it("names the pending state of each action", () => {
    expect(PENDING_LABELS).toEqual({
      announce: "Ogłaszam…",
      cancel: "Odwołuję…",
      delete: "Usuwam…",
    });
  });
});

describe("the state of a card at rest", () => {
  it("has the buttons enabled and no pending label", () => {
    const html = render({});

    expect(html).toContain('aria-disabled="false"');
    expect(html).not.toContain('aria-disabled="true"');
    for (const label of ["Ogłaszam…", "Odwołuję…", "Usuwam…"]) {
      expect(html).not.toContain(label);
    }
  });

  it("has a heading the focus can be moved to, and a region for the result inside the card", () => {
    const html = render({});

    expect(html).toMatch(/<h3 tabindex="-1">Noc Muzeów<\/h3>/);
    expect(html).toMatch(/<h2 id="events-heading" tabindex="-1">/);
    // The section has its own region and the card has one more.
    expect(html.match(/role="status"/g)).toHaveLength(2);
  });
});

describe("the places of an event after its start (read-only list)", () => {
  const scope = { scope: "selected_places" as const, placeIds: ["p1", "p2"] };

  it("offers the list instead of the choice once the event runs", () => {
    const html = render({ ...scope, status: "announced" }, DURING);

    expect(hasButton(html, "Pokaż miejsca (2)")).toBe(true);
    expect(hasButton(html, "Miejsca")).toBe(false);
  });

  it("offers the list for a cancelled event before its start", () => {
    expect(hasButton(render({ ...scope, status: "cancelled" }), "Pokaż miejsca (2)")).toBe(true);
  });

  it("keeps the choice of places while the scope can still change", () => {
    const html = render({ ...scope, status: "announced" });

    expect(hasButton(html, "Miejsca")).toBe(true);
    expect(html).not.toContain("Pokaż miejsca");
  });

  it("has no list for the scope of all places", () => {
    expect(render({ status: "announced" }, DURING)).not.toContain("Pokaż miejsca");
  });
});
