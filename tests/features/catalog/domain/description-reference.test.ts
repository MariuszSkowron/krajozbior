import { describe, expect, it } from "vitest";

import {
  descriptionParagraphs,
  hasRepeatedReference,
  isReferenceLang,
  isReferenceText,
  isReferenceUrl,
  knownReferences,
  normalizeReference,
  removeReferences,
  sameReferences,
  validateReferences,
} from "@/features/catalog/domain/description-reference";

const book = { text: "J. Kowalski, Dzieje Przykładowa, 1998, s. 45" };
const page = { text: "Strona gminy", url: "https://example.org/historia", lang: "de" as const };

describe("a source of a description", () => {
  it("accepts a text of 1 to 300 characters in one line", () => {
    expect(isReferenceText("a")).toBe(true);
    expect(isReferenceText("a".repeat(300))).toBe(true);
    expect(isReferenceText("")).toBe(false);
    expect(isReferenceText("   ")).toBe(false);
    expect(isReferenceText("a".repeat(301))).toBe(false);
    expect(isReferenceText("dwie\nlinie")).toBe(false);
    expect(isReferenceText("znak\u0000zero")).toBe(false);
    expect(isReferenceText("\u200b")).toBe(false);
  });

  it("accepts only an address that starts literally with https://", () => {
    expect(isReferenceUrl("https://example.org/a?b=1#c")).toBe(true);
    for (const value of [
      "HTTPS://example.org",
      " https://example.org",
      "http://example.org",
      "javascript:alert(1)",
      "https://user@example.org",
      "https://:secret@example.org",
      "https://exa mple.org",
      "https://example.org/a\u200bb",
      "https://",
      `https://example.org/${"a".repeat(500)}`,
    ]) {
      expect(isReferenceUrl(value), value).toBe(false);
    }
  });

  it("knows the languages other than Polish", () => {
    expect(isReferenceLang("de")).toBe(true);
    expect(isReferenceLang("pl")).toBe(false);
  });

  it("keeps only the known fields and trims the text", () => {
    expect(normalizeReference({ text: " Tytuł ", extra: 1 })).toEqual({ text: "Tytuł" });
    expect(normalizeReference(page)).toEqual(page);

    for (const value of [
      null,
      "tekst",
      {},
      { text: 1 },
      { text: "" },
      { text: "a", url: 1 },
      { text: "a", url: "http://example.org" },
      { text: "a", lang: "pl" },
    ]) {
      expect(normalizeReference(value)).toBeNull();
    }
  });
});

describe("the list of sources", () => {
  it("has at most 10 entries without repetitions", () => {
    const many = Array.from({ length: 11 }, (_, index) => ({ text: `Źródło ${index}` }));

    expect(validateReferences([])).toEqual([]);
    expect(validateReferences([book, page])).toEqual([book, page]);
    expect(validateReferences(many.slice(0, 10))).toHaveLength(10);
    expect(validateReferences(many)).toBeNull();
    expect(validateReferences([book, book])).toBeNull();
    expect(validateReferences([book, { text: "" }])).toBeNull();
    expect(validateReferences("lista")).toBeNull();
    expect(hasRepeatedReference([page, { ...page, lang: "en" }])).toBe(false);
  });

  it("drops a stored entry that is not acceptable", () => {
    expect(knownReferences([book, { text: "a", url: "javascript:x" }])).toEqual([book]);
    expect(knownReferences(null)).toEqual([]);
  });

  it("compares the fields and the order, not the order of the keys", () => {
    const reordered = { lang: page.lang, url: page.url, text: page.text };

    expect(sameReferences([page], [reordered])).toBe(true);
    expect(sameReferences([book, page], [page, book])).toBe(false);
    expect(sameReferences([book], [book, page])).toBe(false);
  });

  it("removes entries by their positions", () => {
    expect(removeReferences([book, page], [])).toEqual([book, page]);
    expect(removeReferences([book, page], [0])).toEqual([page]);
    expect(removeReferences([book, page], [1, 0])).toEqual([]);

    for (const positions of [[2], [-1], [0.5], ["0"], [0, 0], 0, null]) {
      expect(removeReferences([book, page], positions)).toBeNull();
    }
  });
});

describe("paragraphs of a description", () => {
  it("splits on an empty line and keeps a single line break", () => {
    expect(descriptionParagraphs("Pierwszy.\nDalej.\n\nDrugi.\r\n \r\n\r\nTrzeci.")).toEqual([
      "Pierwszy.\nDalej.",
      "Drugi.",
      "Trzeci.",
    ]);
    expect(descriptionParagraphs("Jeden")).toEqual(["Jeden"]);
    expect(descriptionParagraphs("")).toEqual([]);
  });

  it("takes a line with only a no-break space or other white space as empty", () => {
    expect(descriptionParagraphs("Pierwszy.\n\u00a0\nDrugi.\n\t\u2003 \nTrzeci.")).toEqual([
      "Pierwszy.",
      "Drugi.",
      "Trzeci.",
    ]);
  });
});
