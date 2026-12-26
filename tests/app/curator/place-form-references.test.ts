import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { PlaceForm } = await import("@/app/curator/place-form");
const { DescriptionReferencesField } = await import("@/app/curator/description-references-field");

// D-79: the sources of the description in the form of a place. The list is shown only when the
// place has sources; marking one for removal is read by a screen reader too.
const references = [
  { text: "Strona gminy", url: "https://example.org/a" },
  { text: "Chronik", lang: "de" as const },
];
const stored = {
  id: "p1",
  version: 3,
  name: "Zamek",
  description: "Opis",
  address: "",
  accessInfo: "",
  accessRestriction: "none" as const,
  eventExclusion: "none" as const,
  unavailableUntil: null,
  unavailableReason: null,
  unavailableMessage: null,
  unavailableSetOn: null,
  descriptionReferences: references,
  latitude: 54.1,
  longitude: 18.7,
  visitRadiusM: 200,
};

const form = (descriptionReferences: typeof references, description = stored.description) =>
  renderToStaticMarkup(
    createElement(PlaceForm, {
      mode: "edit",
      collectionId: "c1",
      today: "2026-12-10",
      place: { ...stored, description, descriptionReferences },
    }),
  );

const field = (removed: ReadonlySet<number>, descriptionChanged: boolean) =>
  renderToStaticMarkup(
    createElement(DescriptionReferencesField, {
      id: "zrodla",
      references,
      removed,
      onToggle: () => undefined,
      descriptionChanged,
    }),
  );

describe("sources of the description in the form of a place", () => {
  it("says under the description how paragraphs work", () => {
    expect(form([])).toContain(
      "Do 4000 znaków. Pusty wiersz zaczyna nowy akapit. Odkrywca najpierw widzi pierwszy, a resztę po dotknięciu „Czytaj dalej”.",
    );
  });

  it("shows the list only for a place with sources", () => {
    expect(form([])).not.toContain("Źródła opisu");

    const html = form(references);

    expect(html).toContain("Źródła opisu");
    expect(html).toContain(
      "Odkrywca widzi je pod opisem. Usuń te, które nie pasują już do tekstu. Usuniętych źródeł nie przywrócisz po zapisaniu.",
    );
    expect(html).toContain('aria-label="Usuń źródło: Strona gminy"');
    expect(html).toContain('<span lang="de">Chronik</span>');
    expect(html).not.toContain("Sprawdź, czy źródła nadal pasują");
  });

  it("reads the state of a source marked for removal and offers to bring it back", () => {
    const html = field(new Set([1]), false);

    expect(html).toContain('aria-label="Przywróć źródło: Chronik"');
    expect(html.match(/\(do usunięcia\)/g)).toHaveLength(1);
    expect(html).toContain('aria-label="Usuń źródło: Strona gminy"');
  });

  it("asks to check the sources after a change of the description", () => {
    expect(field(new Set(), true)).toContain("Sprawdź, czy źródła nadal pasują do opisu.");
  });

  it("opens a source in a new tab, so that typed changes are not lost, and says so", () => {
    const html = field(new Set(), false);

    expect(html).toContain(
      '<a href="https://example.org/a" target="_blank" rel="noopener noreferrer">Strona gminy</a>',
    );
    expect(html.match(/\(otworzy się w nowej karcie\)/g)).toHaveLength(1);
  });

  it("warns that the sources go with an empty description, also one of white space", () => {
    for (const description of ["", "  \u00a0\n "]) {
      const html = form(references, description);

      expect(html).toContain("Bez opisu źródła też znikną po zapisaniu.");
      expect(html).not.toContain("Sprawdź, czy źródła nadal pasują");
    }

    expect(form(references)).not.toContain("Bez opisu źródła");
    expect(form([], "")).not.toContain("Bez opisu źródła");
  });
});
