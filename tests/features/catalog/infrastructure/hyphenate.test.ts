import { describe, expect, it } from "vitest";

import { SOFT_HYPHEN, hyphenatePolish } from "@/features/catalog/infrastructure/hyphenate";

const parts = (word: string) => hyphenatePolish(word).split(SOFT_HYPHEN);

describe("hyphenation of a description (D-79)", () => {
  it("adds soft hyphens to long words with at least 3 letters on each side", () => {
    for (const word of ["krzyżackiej", "mieszkańcy", "opowieści", "najeźdźców"]) {
      const pieces = parts(word);

      expect(pieces.length, word).toBeGreaterThan(1);
      expect(pieces.join("")).toBe(word);
      expect(pieces[0]!.length).toBeGreaterThanOrEqual(3);
      expect(pieces.at(-1)!.length).toBeGreaterThanOrEqual(3);
    }
  });

  it("leaves short words, words with digits and addresses whole", () => {
    const text =
      "Most nad Wisłą, XIX1857roku muzeum.pl https://example.org/historia kontakt@muzeum.pl";

    expect(hyphenatePolish(text)).toBe(text);
    expect(hyphenatePolish("www.gmina-przykładowa.pl")).toBe("www.gmina-przykładowa.pl");
  });

  it("changes nothing but the soft hyphens, line breaks included", () => {
    const text = "Według podania,\n„tajemniczy” zamek-warownia (opuszczony).";

    expect(hyphenatePolish(text).replaceAll(SOFT_HYPHEN, "")).toBe(text);
    expect(hyphenatePolish(text)).toContain(SOFT_HYPHEN);
  });
});
