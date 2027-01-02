import { REGIONS, REGION_LABELS, isRegion, type Region } from "./collection";

// Rules of the public search (E12-2, D-E12-3) that need no database. The same
// character table is spelled in the SQL of the repository (`foldSql`), so the
// phrase and the stored text are folded alike: Polish letters (capital and small)
// become ASCII first, and only then are letters lowered. Lowering ASCII works in
// every collation of the database, `lower('Ł')` does not (C/POSIX).
//
// Spelling is folded too, since people confuse the letters that sound alike: after lowering,
// `u` becomes `o` (so `ó`, written as `o` on a keyboard without Polish letters or as `u`,
// meets both), `rz` becomes `z` and `ch` becomes `h`. Both sides go through the same
// folding, so "wierza" and "wieża" meet in "wieza", and "krolewski" and "Królewski" in
// "krolewski". Folding `ó` only to `u` would break the phrase typed without Polish letters.

/** The Polish letters and their ASCII twins, position by position (one table for SQL and TypeScript). */
export const POLISH_LETTERS = "ĄĆĘŁŃÓŚŹŻąćęłńóśźż";
export const ASCII_TWINS = "ACELNOSZZacelnoszz";

/**
 * Capitals of other Latin alphabets and their small letters (Müller, Čapek, Škoda): spelled
 * out in the same table, so SQL does not depend on the collation. `lower()` in the C
 * collation lowers only ASCII, in a UTF-8 collation every letter; with the table both agree
 * on these letters. Letters outside both tables (e.g. Greek) are lowered by TypeScript but
 * not necessarily by a C-collation database: a known, documented limit (D-E12-3).
 */
export const LATIN_CAPITALS = "ÀÁÂÃÄÅÇÈÉÊËÌÍÎÏÑÒÔÕÖØÙÚÛÜÝČĎĚŇŘŠŤŮŽ";
export const LATIN_SMALLS = "àáâãäåçèéêëìíîïñòôõöøùúûüýčďěňřšťůž";

const FROM_LETTERS = POLISH_LETTERS + LATIN_CAPITALS;
const TO_LETTERS = ASCII_TWINS + LATIN_SMALLS;

export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 80;
/** At most this many collections and this many places are shown; the query reads one more. */
export const SEARCH_RESULT_LIMIT = 20;
/** Time budget of the whole search request, both queries together (D-E12-10), in milliseconds. */
export const SEARCH_TIME_BUDGET_MS = 2000;

/**
 * The time left for the next query: `statement_timeout` counts one statement, so the second
 * query gets the budget minus what the first one used (at least 1 ms, a whole number).
 */
export function remainingBudgetMs(budgetMs: number, elapsedMs: number): number {
  return Math.max(1, Math.floor(budgetMs - elapsedMs));
}

/** At most this many searches run at once in one process (D-E12-10, m1); the rest get "busy". */
export const SEARCH_MAX_CONCURRENT = 4;
/** How long a request waits for a free place before the page says "busy". */
export const SEARCH_QUEUE_WAIT_MS = 1500;

const TWIN_OF = new Map(Array.from(FROM_LETTERS, (letter, index) => [letter, TO_LETTERS[index]]));

/**
 * NFC, Polish letters to ASCII, lower case, then `u` to `o`, `rz` to `z` and `ch` to `h`
 * in this order. Text stored in NFD (a letter and a separate accent) is not folded by the
 * database, which is why a phrase is folded the same way and not decomposed.
 */
export function foldSearchText(text: string): string {
  return Array.from(text.normalize("NFC"), (letter) => TWIN_OF.get(letter) ?? letter)
    .join("")
    .toLowerCase()
    .replaceAll("u", "o")
    .replaceAll("rz", "z")
    .replaceAll("ch", "h");
}

/** The SQL twin of `foldSearchText` for a column (the table is a constant, never user input). */
export function foldSql(column: string): string {
  return `replace(replace(translate(lower(translate(${column}, '${FROM_LETTERS}', '${TO_LETTERS}')), 'u', 'o'), 'rz', 'z'), 'ch', 'h')`;
}

/** The SQL twin of `normalizeSearchText` (the same separators, see WORD_SEPARATORS). */
export function normalizedSql(column: string): string {
  return `' ' || btrim(regexp_replace(${foldSql(column)}, '[[:space:],.;"-]+', ' ', 'g'))`;
}

/** `%`, `_` and `\` lose their meaning in a `like` pattern (`escape '\'`). */
export function escapeLikeText(text: string): string {
  return text.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** At most this many words are matched separately; the rest join the last one. */
export const SEARCH_MAX_WORDS = 5;

/**
 * Characters that separate words in the phrase and in the stored texts: white space and
 * `, . ; " -`. The SQL twin (`normalizedSql` in the repository) uses the same set. Other
 * characters (`_ % ' ? : $ \`) stay inside a word.
 */
export const WORD_SEPARATORS = /[\s,.;"-]+/u;

/** The folded text as the search compares it: a leading space and single spaces between words. */
export function normalizeSearchText(text: string): string {
  return ` ${foldSearchText(text).split(WORD_SEPARATORS).filter(Boolean).join(" ")}`;
}

/** One word of the phrase with the `like` patterns on normalised texts (a leading space, single spaces). */
export type SearchWord = Readonly<{
  /** The folded word. */
  folded: string;
  /** The stem of the word (`stemOf`), `null` when it has none. */
  stem: string | null;
  /** The text starts with the word: ` word%`. */
  atStart: string;
  /** The word starts any word of the text: `% word%`. */
  atWord: string;
  /** The stem starts any word of the text: `% stem%` (an inflected form), `null` without a stem. */
  stemAtWord: string | null;
  /** The word lies anywhere in the text: `%word%`. */
  inside: string;
  /** Regions whose name starts with the word: a word met by the name of the voivodeship. */
  namedRegions: readonly Region[];
}>;

export type SearchPhrase =
  | Readonly<{ status: "none" }>
  | Readonly<{ status: "too_short" }>
  | Readonly<{ status: "too_long" }>
  | Readonly<{
      status: "ok";
      /** The phrase as typed, spaces collapsed: shown back to the user. */
      display: string;
      /** The folded phrase: compared with the folded texts. */
      folded: string;
      /** The words to match (at least one, at most SEARCH_MAX_WORDS). */
      words: readonly SearchWord[];
      /** The whole phrase as a normalised text: a title equal to it gets a bonus. */
      normalized: string;
    }>;

/**
 * The stem of a folded word (a light rule instead of a dictionary: PostgreSQL has no Polish
 * stemmer). A stem is the beginning of the inflected forms: "zamek", "zamku", "zamki" all
 * give "zamk". Words shorter than 5 letters and stems shorter than 4 give `null`.
 *
 * 1. A final vowel goes: "wieza" gives "wiez", "palacu" gives "palac".
 * 2. Otherwise the mobile "e" before the last letter goes ("ek", "ec", "el", "en", "er"):
 *    "zamek" gives "zamk".
 * 3. A stem of 6+ letters ending in "ol" loses them: "kosciol" (kościół, kościoła) gives
 *    "kosci", which also starts "kosciele" (the "ó" alternates with "e" there).
 *
 * 4. An adjective ending ("iego", "iej", "ich", "ych", "ym", "im", "ej", "kie", "gie") of a
 *    word of 6+ letters goes instead of rules 1-3 when 4+ letters stay: "klodzkiej" gives
 *    "klodzk", like "klodzka".
 *
 * Known limits: a 4-letter word ("dwor") has no stem; a stem can be too wide ("zamk" meets
 * "Zamkowa" in an address, "kosci" meets "Kościuszko"), which the lower weight of a stem
 * match keeps lower in the order.
 */
export function stemOf(folded: string): string | null {
  if (folded.length < 5) {
    return null;
  }

  // An adjective ending ("klodzkiej", "klodzkiego", "klodzkim", "klodzkie") goes first, so that
  // every form meets the feminine name ("klodzka"); only from a word of 6+ letters, and only
  // when 4+ letters stay.
  if (folded.length >= 6) {
    const adjective = folded.replace(/(?:iego|iej|ich|ych|ym|im|ej|(?<=[kg])ie)$/, "");

    if (adjective !== folded && adjective.length >= 4) {
      return adjective;
    }
  }

  let stem = folded;

  if (/[aeiouy]$/.test(stem)) {
    stem = stem.slice(0, -1);
  } else if (/e[cklnr]$/.test(stem)) {
    stem = `${stem.slice(0, -2)}${stem.slice(-1)}`;
  }

  if (stem.length >= 6 && /ol$/.test(stem)) {
    stem = stem.slice(0, -2);
  }

  // A stem is never shorter than 4 letters: the word has 5+, and each step above trims at most
  // one letter (two for "ol", only from a stem of 6+).
  return stem;
}

function toSearchWord(folded: string): SearchWord {
  const escaped = escapeLikeText(folded);
  // A joined tail ("ee ff gg") is matched as typed, without a stem.
  const stem = folded.includes(" ") ? null : stemOf(folded);

  return {
    folded,
    stem,
    atStart: ` ${escaped}%`,
    atWord: `% ${escaped}%`,
    stemAtWord: stem === null ? null : `% ${escapeLikeText(stem)}%`,
    inside: `%${escaped}%`,
    namedRegions: regionsNamedLike(folded),
  };
}

/**
 * Words of a folded phrase: one-letter words ("w", "z") are skipped unless nothing else is
 * left (then the whole phrase is one word); beyond SEARCH_MAX_WORDS the rest joins the last.
 */
function splitSearchWords(folded: string): string[] {
  const all = folded.split(WORD_SEPARATORS).filter(Boolean);
  const long = all.filter((word) => Array.from(word).length > 1);
  const words = long.length > 0 ? long : [all.join(" ") || folded];

  return [...words.slice(0, SEARCH_MAX_WORDS - 1), words.slice(SEARCH_MAX_WORDS - 1).join(" ")]
    .filter(Boolean)
    .slice(0, SEARCH_MAX_WORDS);
}

/**
 * Trims and collapses the spaces of a phrase. Control characters (Unicode Cc, NUL included)
 * count as spaces: PostgreSQL refuses a NUL in text, so it never reaches the database (LIVE-6).
 */
export function cleanSearchPhrase(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
}

/** Cleans a phrase from the address, then checks its length (2-80). */
export function parseSearchPhrase(raw: string | undefined): SearchPhrase {
  const display = cleanSearchPhrase(raw ?? "");
  const length = Array.from(display).length;

  if (length === 0) {
    return { status: "none" };
  }

  if (length < SEARCH_MIN_LENGTH) {
    return { status: "too_short" };
  }

  if (length > SEARCH_MAX_LENGTH) {
    return { status: "too_long" };
  }

  const folded = foldSearchText(display);

  return {
    status: "ok",
    display,
    folded,
    words: splitSearchWords(folded).map(toSearchWord),
    normalized: normalizeSearchText(display),
  };
}

/** A region code from the address, or `null` (an unknown value is ignored, not an error). */
export function parseSearchRegion(raw: string | undefined): Region | null {
  return isRegion(raw) ? raw : null;
}

/** Regions whose name starts with the folded phrase: "pomor" finds Pomorskie. */
export function regionsNamedLike(folded: string): readonly Region[] {
  return REGIONS.filter((region) => foldSearchText(REGION_LABELS[region]).startsWith(folded));
}

/** The adjective after "w województwie" (locative): "W województwie pomorskim". */
export const REGION_LOCATIVE: Readonly<Record<Region, string>> = {
  dolnoslaskie: "dolnośląskim",
  kujawsko_pomorskie: "kujawsko-pomorskim",
  lubelskie: "lubelskim",
  lubuskie: "lubuskim",
  lodzkie: "łódzkim",
  malopolskie: "małopolskim",
  mazowieckie: "mazowieckim",
  opolskie: "opolskim",
  podkarpackie: "podkarpackim",
  podlaskie: "podlaskim",
  pomorskie: "pomorskim",
  slaskie: "śląskim",
  swietokrzyskie: "świętokrzyskim",
  warminsko_mazurskie: "warmińsko-mazurskim",
  wielkopolskie: "wielkopolskim",
  zachodniopomorskie: "zachodniopomorskim",
};

const collator = new Intl.Collator("pl");

export type SearchSection = "collections" | "places";

/**
 * The part of the results shown first (Q2 [P]): the one whose best result scores higher; a
 * tie, and a part with no results, go to the collections. A score is `null` for no results.
 */
export function firstSearchSection(
  collectionsTopScore: number | null,
  placesTopScore: number | null,
): SearchSection {
  return placesTopScore !== null && placesTopScore > (collectionsTopScore ?? -1)
    ? "places"
    : "collections";
}

/** Alphabetical (Polish) order of titles, for the list of all collections. */
export function sortByTitle<T>(items: readonly T[], title: (item: T) => string): T[] {
  return [...items].sort((a, b) => collator.compare(title(a), title(b)));
}

function plural(count: number, one: string, few: string, many: string): string {
  const lastTwo = count % 100;
  const last = count % 10;

  if (count === 1) {
    return one;
  }

  return last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? few : many;
}

/** "1 kolekcja", "3 kolekcje", "5 kolekcji" (nominative). */
export function formatCollectionCount(count: number): string {
  return `${count} ${plural(count, "kolekcja", "kolekcje", "kolekcji")}`;
}

/** "1 kraina", "3 krainy", "5 krain", "22 krainy" (nominative). */
export function formatLandCount(count: number): string {
  return `${count} ${plural(count, "kraina", "krainy", "krain")}`;
}

/** "1 kolekcja tematyczna", "3 kolekcje tematyczne", "5 kolekcji tematycznych" (nominative). */
export function formatThemeCollectionCount(count: number): string {
  return `${count} ${plural(count, "kolekcja tematyczna", "kolekcje tematyczne", "kolekcji tematycznych")}`;
}

/** "Znaleziono 3 kolekcje i 5 miejsc" (accusative, the Polish plural of both numbers). */
export function describeFound(
  collections: number,
  places: number,
  /** The list was cut at the limit: the real number is larger ("Ponad 20 kolekcji"). */
  more: Readonly<{ collections?: boolean; places?: boolean }> = {},
  /** The part shown first on the page is named first, so what is heard matches what is seen. */
  first: SearchSection = "collections",
): string {
  const collectionsPart =
    collections === 0
      ? ""
      : more.collections === true
        ? `ponad ${collections} kolekcji`
        : `${collections} ${plural(collections, "kolekcję", "kolekcje", "kolekcji")}`;
  const placesPart =
    places === 0
      ? ""
      : more.places === true
        ? `ponad ${places} miejsc`
        : `${places} ${plural(places, "miejsce", "miejsca", "miejsc")}`;
  const parts = (
    first === "places" ? [placesPart, collectionsPart] : [collectionsPart, placesPart]
  ).filter((part) => part !== "");

  if (parts.length === 0) {
    return "Nic nie znaleziono";
  }

  const joined = parts.join(" i ");

  return more.collections === true && more.places === true
    ? `${joined.charAt(0).toLocaleUpperCase("pl-PL")}${joined.slice(1)}`
    : `Znaleziono ${joined}`;
}
