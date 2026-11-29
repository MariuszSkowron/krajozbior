import { describe, expect, it } from "vitest";

import { REGIONS, REGION_LABELS } from "@/features/catalog/domain/collection";
import {
  ASCII_TWINS,
  REGION_LOCATIVE,
  remainingBudgetMs,
  LATIN_CAPITALS,
  LATIN_SMALLS,
  POLISH_LETTERS,
  SEARCH_MAX_LENGTH,
  describeFound,
  escapeLikeText,
  foldSearchText,
  foldSql,
  formatCollectionCount,
  formatLandCount,
  formatThemeCollectionCount,
  stemOf,
  parseSearchPhrase,
  firstSearchSection,
  normalizeSearchText,
  normalizedSql,
  parseSearchRegion,
  regionsNamedLike,
  sortByTitle,
} from "@/features/catalog/domain/search";

import { FOLD_CASES } from "../../../support/search-fold-cases";

describe("character table", () => {
  it("has a twin for every Polish letter", () => {
    expect(Array.from(POLISH_LETTERS)).toHaveLength(ASCII_TWINS.length);
    expect(POLISH_LETTERS).toHaveLength(18);
  });

  it("has a small letter for every other Latin capital", () => {
    expect(Array.from(LATIN_CAPITALS)).toHaveLength(LATIN_SMALLS.length);
    expect(LATIN_CAPITALS.toLowerCase()).toBe(LATIN_SMALLS);
  });
});

describe("foldSearchText", () => {
  it.each(FOLD_CASES)("folds %s to %s", (text, folded) => {
    expect(foldSearchText(text)).toBe(folded);
  });

  it("composes a letter written as a base and an accent before folding", () => {
    expect(foldSearchText("Wieża")).toBe("wieza");
    expect(foldSearchText("Zółw")).toBe("zolw");
  });

  it("leaves the text of the demo as it is, only lowered", () => {
    expect(foldSearchText("Mosty i Zamki")).toBe("mosty i zamki");
  });
});

describe("foldSql", () => {
  it("names the same table and wraps the column", () => {
    expect(foldSql("c.title")).toBe(
      `replace(replace(translate(lower(translate(c.title, '${POLISH_LETTERS}${LATIN_CAPITALS}', '${ASCII_TWINS}${LATIN_SMALLS}')), 'u', 'o'), 'rz', 'z'), 'ch', 'h')`,
    );
  });
});

describe("normalizedSql", () => {
  it("folds the column and joins words with single spaces after a leading space", () => {
    const sql = normalizedSql("p.name");
    expect(sql.startsWith("' ' || btrim(regexp_replace(")).toBe(true);
    expect(sql).toContain(foldSql("p.name"));
    expect(sql.endsWith(`'[[:space:],.;"-]+', ' ', 'g'))`)).toBe(true);
  });
});

describe("stemOf", () => {
  it("gives the forms of a word the same stem, from the typed word", () => {
    // A form is found when it starts with the typed word or with its stem.
    const cases: readonly (readonly [string, readonly string[]])[] = [
      ["zamek", ["zamek", "zamku", "zamki", "zamkiem", "zamkowy", "zamkow"]],
      ["zamku", ["zamku", "zamki", "zamkiem"]],
      ["wieża", ["wieża", "wieży", "wieżę", "wieżą", "wieże"]],
      ["wieży", ["wieża", "wieży"]],
      ["pałac", ["pałac", "pałacu", "pałacem", "pałace"]],
      ["pałacu", ["pałac", "pałacu", "pałacem"]],
      ["kościół", ["kościół", "kościoła", "kościele", "kościołem"]],
      ["kościoła", ["kościół", "kościoła", "kościołem"]],
      ["klasztor", ["klasztor", "klasztoru", "klasztorem"]],
      ["ruiny", ["ruiny", "ruin", "ruiną"]],
      ["opactwo", ["opactwo", "opactwa", "opactwem"]],
      ["synagoga", ["synagoga", "synagogi", "synagogę"]],
    ];

    for (const [typed, forms] of cases) {
      const word = foldSearchText(typed);
      const stem = stemOf(word);

      expect(stem, typed).not.toBeNull();

      for (const form of forms) {
        const folded = foldSearchText(form);

        expect(folded.startsWith(word) || folded.startsWith(stem!), `${typed} -> ${form}`).toBe(
          true,
        );
      }
    }
  });

  it("gives no stem to a word shorter than 5 letters, and cuts words of 5+ letters to 4 at least", () => {
    expect(stemOf("dwor")).toBeNull();
    expect(stemOf("most")).toBeNull();
    expect(stemOf("rynek")).toBe("rynk");
    expect(stemOf("ruiny")).toBe("ruin");
    expect(stemOf("kosciol")).toBe("kosci");
    expect(stemOf("kosciola")).toBe("kosci");
  });

  it("gives the forms of an adjective the stem of its feminine name", () => {
    const name = foldSearchText("Ziemia Kłodzka");

    for (const typed of ["kłodzkiej", "kłodzką", "kłodzkie", "kłodzkiego", "kłodzkim", "kłodzka"]) {
      const stem = stemOf(foldSearchText(typed));

      expect(stem, typed).not.toBeNull();
      expect(
        name.split(" ").some((part) => part.startsWith(stem!)),
        typed,
      ).toBe(true);
    }
  });

  it("never cuts a short word to fewer than 4 letters", () => {
    for (const word of [
      "dobry",
      "dobrej",
      "ziemi",
      "ziemia",
      "wielki",
      "ich",
      "mostem",
      "gimnazjum",
    ]) {
      const stem = stemOf(word);

      expect(stem === null || stem.length >= 4, word).toBe(true);
    }

    expect(stemOf("dobrej")).toBe("dobr");
    expect(stemOf("jego")).toBeNull();
    expect(stemOf("zamkiem")).toBe("zamkiem");
  });

  it("takes the mobile e only before the last letter and a final vowel only once", () => {
    expect(stemOf("zamek")).toBe("zamk");
    expect(stemOf("zamki")).toBe("zamk");
    expect(stemOf("wieza")).toBe("wiez");
    expect(stemOf("zamkiem")).toBe("zamkiem");
  });
});

describe("remainingBudgetMs", () => {
  it("gives the second query what the first left, at least 1 ms, a whole number", () => {
    expect(remainingBudgetMs(2000, 0)).toBe(2000);
    expect(remainingBudgetMs(2000, 430.7)).toBe(1569);
    expect(remainingBudgetMs(2000, 2000)).toBe(1);
    expect(remainingBudgetMs(2000, 5000)).toBe(1);
  });
});

describe("REGION_LOCATIVE", () => {
  it("has a locative form for all 16 regions, in the case that follows the label", () => {
    expect(Object.keys(REGION_LOCATIVE).sort()).toEqual([...REGIONS].sort());
    expect(REGIONS).toHaveLength(16);

    for (const region of REGIONS) {
      const label = foldSearchText(REGION_LABELS[region]);
      const form = foldSearchText(REGION_LOCATIVE[region]);

      expect(form).toMatch(/(im|ym)$/);
      // the stem (without the ending "-ie" / "-im") is the same as in the label
      expect(form.slice(0, -2)).toBe(label.slice(0, -2));
    }

    expect(REGION_LOCATIVE.pomorskie).toBe("pomorskim");
    expect(REGION_LOCATIVE.lodzkie).toBe("łódzkim");
  });
});

describe("escapeLikeText", () => {
  it("escapes the three special characters", () => {
    expect(escapeLikeText("100%_a\\b")).toBe("100\\%\\_a\\\\b");
    expect(escapeLikeText("zwykły")).toBe("zwykły");
  });
});

describe("parseSearchPhrase", () => {
  it("treats a missing and a blank phrase as none", () => {
    expect(parseSearchPhrase(undefined)).toEqual({ status: "none" });
    expect(parseSearchPhrase("   \n ")).toEqual({ status: "none" });
  });

  it("refuses 1 character and more than 80", () => {
    expect(parseSearchPhrase(" a ")).toEqual({ status: "too_short" });
    expect(parseSearchPhrase("a".repeat(SEARCH_MAX_LENGTH + 1))).toEqual({ status: "too_long" });
  });

  it("counts characters, not bytes, and spaces once", () => {
    expect(parseSearchPhrase("ł".repeat(SEARCH_MAX_LENGTH)).status).toBe("ok");
    expect(parseSearchPhrase(`a${" ".repeat(200)}b`)).toMatchObject({
      status: "ok",
      display: "a b",
    });
  });

  // LIVE-6: PostgreSQL refuses a NUL in text, so the query failed (error 500 and the phrase in
  // the database log). Control characters never reach the database; they separate words.
  it("turns control characters, NUL included, into a space before the database", () => {
    expect(parseSearchPhrase("wie\u0000ża")).toMatchObject({ status: "ok", display: "wie ża" });
    expect(parseSearchPhrase("zam\u0007ek\u001b[0m\u0085x")).toMatchObject({
      status: "ok",
      display: "zam ek [0m x",
    });
    expect(parseSearchPhrase("\u0000\u0000")).toEqual({ status: "none" });
    expect(parseSearchPhrase("a\u0000")).toEqual({ status: "too_short" });

    const phrase = parseSearchPhrase("\u0000ab\u0000");

    expect(phrase.status).toBe("ok");

    if (phrase.status === "ok") {
      expect(
        /\p{Cc}/u.test(phrase.normalized + phrase.words.map((word) => word.inside).join("")),
      ).toBe(false);
    }
  });

  it("gives the folded phrase, its words and the normalised phrase", () => {
    expect(parseSearchPhrase("  WIEŻA   50% ")).toMatchObject({
      status: "ok",
      display: "WIEŻA 50%",
      folded: "wieza 50%",
      normalized: " wieza 50%",
    });
  });
});

describe("parseSearchRegion", () => {
  it("accepts a region code and ignores anything else", () => {
    expect(parseSearchRegion("pomorskie")).toBe("pomorskie");
    expect(parseSearchRegion("Pomorskie")).toBeNull();
    expect(parseSearchRegion("")).toBeNull();
    expect(parseSearchRegion(undefined)).toBeNull();
  });
});

describe("regionsNamedLike", () => {
  it("finds the regions whose name starts with the phrase", () => {
    expect(regionsNamedLike("pomor")).toEqual(["pomorskie"]);
    // The phrase is folded first, as are the names of the regions ("Lubuskie" is "lobosk...").
    expect(regionsNamedLike(foldSearchText("lodz"))).toEqual(["lodzkie"]);
    expect(regionsNamedLike(foldSearchText("lubus"))).toEqual(["lubuskie"]);
    expect([...regionsNamedLike(foldSearchText("lu"))].sort()).toEqual([
      "lodzkie",
      "lubelskie",
      "lubuskie",
    ]);
    expect(regionsNamedLike("wieza")).toEqual([]);
  });
});

describe("firstSearchSection", () => {
  it("takes the part with the higher top score; a tie and an empty part go to the collections", () => {
    expect(firstSearchSection(12, 24)).toBe("places");
    expect(firstSearchSection(29, 8)).toBe("collections");
    expect(firstSearchSection(24, 24)).toBe("collections");
    expect(firstSearchSection(null, 1)).toBe("places");
    expect(firstSearchSection(1, null)).toBe("collections");
    expect(firstSearchSection(null, null)).toBe("collections");
  });
});

describe("normalizeSearchText", () => {
  it("folds, splits on separators and starts with a space", () => {
    expect(normalizeSearchText("Ruiny: Zamek w Ojcowie")).toBe(" roiny: zamek w ojcowie");
    expect(normalizeSearchText("Bunkry. Zamek, na-wzgórzu")).toBe(" bonkry zamek na wzgozo");
    expect(normalizeSearchText("  Łódź   fabryk ")).toBe(" lodz fabryk");
  });
});

describe("search words", () => {
  const wordsOf = (raw: string) => {
    const phrase = parseSearchPhrase(raw);

    return phrase.status === "ok" ? phrase.words.map((word) => word.folded) : [];
  };

  it("splits the phrase into folded words and skips one-letter words", () => {
    expect(wordsOf("Zamek Królewski")).toEqual(["zamek", "krolewski"]);
    expect(wordsOf("zamek w Gniewie")).toEqual(["zamek", "gniewie"]);
    expect(wordsOf("Bunkry, zamek-na wzgórzu")).toEqual(["bonkry", "zamek", "na", "wzgozo"]);
  });

  it("keeps a phrase of one-letter words as one word", () => {
    expect(wordsOf("w z")).toEqual(["w z"]);
    expect(wordsOf("..")).toEqual([".."]);
  });

  it("matches at most 5 words; the rest joins the fifth", () => {
    expect(wordsOf("aa bb cc dd ee ff gg")).toEqual(["aa", "bb", "cc", "dd", "ee ff gg"]);
  });

  it("builds like patterns with the special characters escaped, for every word", () => {
    const phrase = parseSearchPhrase("50% z_ak");

    expect(phrase.status === "ok" && phrase.words).toEqual([
      {
        folded: "50%",
        stem: null,
        atStart: " 50\\%%",
        atWord: "% 50\\%%",
        stemAtWord: null,
        inside: "%50\\%%",
        namedRegions: [],
      },
      {
        folded: "z_ak",
        stem: null,
        atStart: " z\\_ak%",
        atWord: "% z\\_ak%",
        stemAtWord: null,
        inside: "%z\\_ak%",
        namedRegions: [],
      },
    ]);
  });

  it("gives a word of 5+ letters its stem pattern, with the special characters escaped", () => {
    const phrase = parseSearchPhrase("Zamek");

    expect(phrase.status === "ok" && phrase.words[0]).toMatchObject({
      folded: "zamek",
      stem: "zamk",
      atStart: " zamek%",
      stemAtWord: "% zamk%",
    });
  });

  it("folds the spelling of the phrase: wierza is wieza", () => {
    const phrase = parseSearchPhrase("wierza");

    expect(phrase.status === "ok" && phrase.words.map((word) => word.folded)).toEqual(["wieza"]);
    expect(phrase.status === "ok" && phrase.words[0]?.stem).toBe("wiez");
  });

  it("names the regions a word starts, so a voivodeship name meets a word", () => {
    const phrase = parseSearchPhrase("zamek pomorskie");

    expect(phrase.status === "ok" && phrase.words.map((word) => word.namedRegions)).toEqual([
      [],
      ["pomorskie"],
    ]);
  });
});

describe("sortByTitle", () => {
  it("sorts alphabetically with Polish letters in place", () => {
    expect(sortByTitle(["Zamek", "Łódź", "Lublin", "Żary"], (t) => t)).toEqual([
      "Lublin",
      "Łódź",
      "Zamek",
      "Żary",
    ]);
  });
});

describe("describeFound", () => {
  it.each([
    [3, 5, "Znaleziono 3 kolekcje i 5 miejsc"],
    [1, 1, "Znaleziono 1 kolekcję i 1 miejsce"],
    [5, 2, "Znaleziono 5 kolekcji i 2 miejsca"],
    [12, 22, "Znaleziono 12 kolekcji i 22 miejsca"],
    [2, 0, "Znaleziono 2 kolekcje"],
    [0, 14, "Znaleziono 14 miejsc"],
    [0, 0, "Nic nie znaleziono"],
  ])("writes %i collections and %i places as „%s”", (collections, places, text) => {
    expect(describeFound(collections, places)).toBe(text);
  });

  it("names the part shown first first", () => {
    expect(describeFound(3, 12, {}, "places")).toBe("Znaleziono 12 miejsc i 3 kolekcje");
    expect(describeFound(0, 12, {}, "places")).toBe("Znaleziono 12 miejsc");
    expect(describeFound(20, 20, { collections: true, places: true }, "places")).toBe(
      "Ponad 20 miejsc i ponad 20 kolekcji",
    );
  });

  it("says „ponad” for a list cut at the limit", () => {
    expect(describeFound(20, 20, { collections: true, places: true })).toBe(
      "Ponad 20 kolekcji i ponad 20 miejsc",
    );
    expect(describeFound(3, 20, { places: true })).toBe("Znaleziono 3 kolekcje i ponad 20 miejsc");
    expect(describeFound(20, 0, { collections: true })).toBe("Znaleziono ponad 20 kolekcji");
  });
});

describe("formatLandCount", () => {
  it.each([
    [0, "0 krain"],
    [1, "1 kraina"],
    [2, "2 krainy"],
    [5, "5 krain"],
    [12, "12 krain"],
    [22, "22 krainy"],
    [89, "89 krain"],
    [112, "112 krain"],
  ])("writes %i as %s", (count, text) => {
    expect(formatLandCount(count)).toBe(text);
  });
});

describe("formatThemeCollectionCount", () => {
  it.each([
    [0, "0 kolekcji tematycznych"],
    [1, "1 kolekcja tematyczna"],
    [2, "2 kolekcje tematyczne"],
    [5, "5 kolekcji tematycznych"],
    [12, "12 kolekcji tematycznych"],
    [22, "22 kolekcje tematyczne"],
    [112, "112 kolekcji tematycznych"],
  ])("writes %i as %s", (count, text) => {
    expect(formatThemeCollectionCount(count)).toBe(text);
  });
});

describe("formatCollectionCount", () => {
  it.each([
    [0, "0 kolekcji"],
    [1, "1 kolekcja"],
    [3, "3 kolekcje"],
    [13, "13 kolekcji"],
    [23, "23 kolekcje"],
  ])("writes %i as %s", (count, text) => {
    expect(formatCollectionCount(count)).toBe(text);
  });
});
