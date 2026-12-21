import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { EventForm } = await import("@/app/curator/events-form");

const render = (endOnly = false, busy = false) =>
  renderToStaticMarkup(
    createElement(EventForm, {
      collectionId: "c1",
      collectionTitle: "Muzea",
      endOnly,
      event: endOnly
        ? {
            id: "e1",
            name: "Noc",
            description: null,
            startsAt: "2026-12-12T09:00:00.000Z",
            endsAt: "2026-12-12T17:00:00.000Z",
            scope: "all_places",
            status: "announced",
            cardCategory: "krajozbior",
            expectedAttendance: null,
            version: 1,
            placeIds: [],
          }
        : undefined,
      onSaved: () => undefined,
      onCancel: () => undefined,
      busy,
    }),
  );

// The id of the element that the attribute of the opening tag points to.
function describedBy(html: string, tag: RegExp) {
  const opening = html.match(tag)?.[0] ?? "";

  return (opening.match(/aria-describedby="([^"]*)"/)?.[1] ?? "").split(" ");
}

describe("the save button while the owner waits for the refreshed data (K5-03, T-28)", () => {
  it("says Zapisz szkic and is enabled when nothing is going on", () => {
    const html = render();

    expect(html).toContain(">Zapisz szkic</button>");
    expect(html).toMatch(/<button type="submit"[^>]*aria-disabled="false"/);
  });

  it("says Zapisuję… and is disabled while the owner waits for the new data", () => {
    const html = render(false, true);

    expect(html).toContain(">Zapisuję…</button>");
    expect(html).not.toContain(">Zapisz szkic</button>");
    expect(html).toMatch(/<button type="submit"[^>]*aria-disabled="true"/);
  });

  it("says the same for the save of changes of an event", () => {
    const html = render(true, true);

    expect(html).toContain(">Zapisuję…</button>");
    expect(render(true)).toContain(">Zapisz zmiany</button>");
  });
});

describe("the rules in the event form (PS6-01)", () => {
  const html = render();

  it("says at the description that the card is no condition of a prize", () => {
    expect(html).toContain("Nie uzależniaj nagrody od karty i nie pisz w opisie o nagrodach.");
    // The description is public (P-4, T-13): the hint says so before the rule about rewards.
    expect(html).toContain(
      "Widać go na stronie kolekcji. Nie uzależniaj nagrody od karty i nie pisz w opisie o nagrodach.",
    );
  });

  it("ties the description sentence to the textarea with aria-describedby", () => {
    const ids = describedBy(html, /<textarea[^>]*>/);
    const rule = ids.find((id) => id.endsWith("-description-rule"));

    expect(rule).toBeDefined();
    expect(html).toContain(`id="${rule}"`);
    expect(ids.some((id) => id.endsWith("-event-description-help"))).toBe(true);
  });

  it("says at the scope how to mark worship, memorial and military places, with a link", () => {
    expect(html).toContain(
      "Miejsca kultu, pamięci i tereny wojskowe oznacz w ich ustawieniach, inaczej dadzą kartę.",
    );
    expect(html).toContain('<a href="#places-heading">Przejdź do miejsc kolekcji</a>');
  });

  it("ties the scope sentence to the fieldset with aria-describedby", () => {
    const ids = describedBy(html, /<fieldset[^>]*event-scope[^>]*>/);

    expect(ids).toHaveLength(1);
    expect(html).toContain(`id="${ids[0]}"`);
    expect(ids[0]).toMatch(/-scope-rule$/);
  });

  it("does not show them while only the end of a running event is edited", () => {
    const ended = render(true);

    expect(ended).not.toContain("nie pisz w opisie o nagrodach");
    expect(ended).not.toContain("tereny wojskowe");
  });
});
