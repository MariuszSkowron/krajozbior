import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LegalPage, legalMetadata } from "@/app/legal/legal-page";
import { LEGAL_PAGES } from "@/features/legal/domain/legal-pages";
import {
  CURRENT_TERMS_VERSION,
  FIRST_TERMS_EFFECTIVE_DATE,
  FIRST_TERMS_VERSION,
  TERMS_EFFECTIVE_DATE,
} from "@/features/terms/domain/terms-version";

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const CURRENT = escapeRegExp(CURRENT_TERMS_VERSION);
const FIRST = escapeRegExp(FIRST_TERMS_VERSION);

const html = (slug: Parameters<typeof LegalPage>[0]["slug"]) =>
  renderToStaticMarkup(createElement(LegalPage, { slug }));

describe("a legal page", () => {
  it.each(LEGAL_PAGES)(
    "$slug has one h1 with the title and the version in force, and no draft note",
    (page) => {
      const markup = html(page.slug);

      expect(markup.match(/<h1>/g)).toHaveLength(1);
      expect(markup).toContain(`<h1>${page.title}</h1>`);
      expect(markup).toMatch(
        new RegExp(
          `Wersja (?:${CURRENT}|${FIRST}) — obowiązuje od (?:${escapeRegExp(FIRST_TERMS_EFFECTIVE_DATE)}|${escapeRegExp(TERMS_EFFECTIVE_DATE)})(?: · <a href="#wersje-dokumentu">Poprzednie wersje</a>)?</p>`,
        ),
      );
      expect(markup).not.toMatch(/wersj\w+ robocz|sprawdzenie przez prawnika/i);
    },
  );

  it("shows version 1.2 of the terms and the policy and 1.1 of the documents that did not change", () => {
    for (const slug of ["regulamin", "polityka-prywatnosci"] as const) {
      expect(html(slug)).toContain(
        `Wersja ${CURRENT_TERMS_VERSION} — obowiązuje od ${TERMS_EFFECTIVE_DATE} · <a href="#wersje-dokumentu">Poprzednie wersje</a></p>`,
      );
    }
    for (const slug of ["zasady", "oswiadczenie-o-zdjeciach", "umowa-powierzenia"] as const) {
      expect(html(slug)).toContain(
        `Wersja ${FIRST_TERMS_VERSION} — obowiązuje od ${FIRST_TERMS_EFFECTIVE_DATE}</p>`,
      );
    }
  });

  it("lists the versions of the terms: 1.2 in force and a link to the previous 1.1", () => {
    const markup = html("regulamin");

    expect(markup).toMatch(
      new RegExp(
        `<section[^>]*aria-labelledby="wersje-dokumentu"[^>]*><h2 id="wersje-dokumentu">Wersje tego dokumentu</h2><ul><li>Wersja ${CURRENT} z dnia ${escapeRegExp(TERMS_EFFECTIVE_DATE)} \\(obowiązująca\\)</li><li><a href="/regulamin/${FIRST}">Wersja ${FIRST} z dnia ${escapeRegExp(FIRST_TERMS_EFFECTIVE_DATE)}</a> \\(poprzednia\\)</li></ul>`,
      ),
    );
  });

  it("lists a single version for a document that has no earlier one", () => {
    const markup = html("zasady");

    expect(markup).toMatch(
      new RegExp(
        `<h2 id="wersje-dokumentu">Wersje tego dokumentu</h2><ul><li>Wersja ${FIRST} z dnia ${escapeRegExp(FIRST_TERMS_EFFECTIVE_DATE)} \\(obowiązująca\\)</li></ul>`,
      ),
    );
    expect(markup).not.toContain("Poprzednie wersje");
  });

  it.each([
    ["regulamin", "/regulamin"],
    ["polityka-prywatnosci", "/polityka-prywatnosci"],
  ] as const)(
    "shows the text of version 1.1 of %s under the fixed address, linked to the current one",
    (slug, path) => {
      const markup = renderToStaticMarkup(createElement(LegalPage, { slug, previous: true }));

      expect(markup).toContain(
        `Wersja ${FIRST_TERMS_VERSION} — obowiązywała od ${FIRST_TERMS_EFFECTIVE_DATE} do wejścia w życie wersji ${CURRENT_TERMS_VERSION} (${TERMS_EFFECTIVE_DATE}). To nie jest bieżący tekst.`,
      );
      expect(markup).toContain(`<a href="${path}">Przejdź do wersji ${CURRENT_TERMS_VERSION}</a>.`);
      expect(markup).toContain(
        `<a href="${path}">Wersja ${CURRENT_TERMS_VERSION} z dnia ${TERMS_EFFECTIVE_DATE}</a> (obowiązująca)`,
      );
      expect(markup).toContain(
        `Wersja ${FIRST_TERMS_VERSION} z dnia ${FIRST_TERMS_EFFECTIVE_DATE} (ta strona)`,
      );
      expect(markup.match(/<h1>/g)).toHaveLength(1);
    },
  );

  it("keeps the text of the previous terms: no cards rules of 1.2, the e-mail notice of 1.1", () => {
    const markup = renderToStaticMarkup(
      createElement(LegalPage, { slug: "regulamin", previous: true }),
    );

    expect(markup).toContain("O zmianie poinformujemy e-mailem i w serwisie");
    expect(markup).not.toContain("skrytka");
  });

  it("keeps the previous versions out of the search engines", () => {
    expect(legalMetadata("regulamin", true)).toEqual({
      title: "Regulamin, wersja 1.1 — Krajozbiór",
      robots: { index: false },
    });
  });

  it("links the regulations to the data processing agreement (annex 2) in chapter 10 and in the annex", () => {
    const markup = html("regulamin");

    expect(markup.match(/href="\/umowa-powierzenia"/g)?.length).toBeGreaterThanOrEqual(2);
  });

  it("keeps the numbers of the clauses that follow a paragraph put between the points (chapters 4 and 7)", () => {
    const markup = html("regulamin");

    expect(markup).toContain("<p>Kolekcje organizacji kuratorskiej, współtworzone przez Ciebie");
    expect(markup).toMatch(/<\/p><ol start="6"><li>Jeśli w zespole organizacji kuratorskiej/);
    expect(markup).toMatch(/<\/p><ol start="6"><li>Własna kolekcja jest prywatna/);
  });

  it("gives a long text a table of contents with anchors to the chapters", () => {
    const markup = html("regulamin");

    expect(markup).toContain('<nav aria-label="Spis treści"');
    expect(markup).toContain('<a href="#rozdzial-1-postanowienia-ogolne">');
    expect(markup).toContain('<h2 id="rozdzial-1-postanowienia-ogolne">');
  });

  it("builds the table of contents from the h2 headings, in order, titled for the document", () => {
    const markup = html("regulamin");
    const headings = [...markup.matchAll(/<h2 id="([^"]+)">/g)]
      .map(([, id]) => id!)
      .filter((id) => id !== "wersje-dokumentu");
    const links = [...markup.matchAll(/<a href="#([^"]+)"/g)]
      .map(([, id]) => id)
      .filter((id) => id !== "wersje-dokumentu");

    expect(headings.length).toBeGreaterThanOrEqual(4);
    expect(links).toEqual(headings);
    expect(markup).toContain("W tym dokumencie");
  });

  it("gives a short text no table of contents", () => {
    expect(html("zasady")).not.toContain("Spis treści");
  });

  it("keeps the headings in order: h1, then h2 (no heading level is skipped)", () => {
    for (const page of LEGAL_PAGES) {
      const levels = [...html(page.slug).matchAll(/<h([1-6])[ >]/g)].map(([, level]) =>
        Number(level),
      );

      expect(levels[0], page.slug).toBe(1);
      levels.slice(1).forEach((level, index) => {
        expect(level - levels[index]!, page.slug).toBeLessThanOrEqual(1);
      });
    }
  });

  it("puts a wide table in a named region that the keyboard can reach", () => {
    const markup = html("polityka-prywatnosci");

    expect(markup).toMatch(
      /<div class="[^"]*tableScroll[^"]*" role="region" aria-label="Tabela: 3\. Jakie dane przetwarzamy, po co i na jakiej podstawie" tabindex="0">/,
    );
    expect(markup).toContain('<th scope="col">Dane</th>');
  });

  it("links to other legal pages inside the service and to outside pages safely", () => {
    expect(html("zasady")).toContain('href="/regulamin"');
    expect(html("polityka-prywatnosci")).toContain(
      '<a href="https://uodo.gov.pl" rel="noopener noreferrer">https://uodo.gov.pl</a>',
    );
  });

  it("is open to search engines: version 1.1 is final, so there is no noindex", () => {
    for (const page of LEGAL_PAGES) {
      expect(legalMetadata(page.slug)).toEqual({
        title: `${page.title} — Krajozbiór`,
        alternates: { canonical: page.path },
      });
    }
  });
});
