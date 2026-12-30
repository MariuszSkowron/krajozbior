import type { Region } from "./collection";
import {
  SEARCH_MAX_LENGTH,
  SEARCH_MAX_WORDS,
  WORD_SEPARATORS,
  foldSearchText,
  normalizeSearchText,
  parseSearchPhrase,
  stemOf,
} from "./search";

// "Może chodziło o: …" after a search without results. A phrase is compared with the names,
// addresses and titles of the public catalog: every word has to meet the SAME entry, either as in
// the ordinary search or with one mistake, so the suggested phrase finds at least that entry.

/** One public place (name and address) or collection (title) with the voivodeships it lies in. */
export type SuggestionEntry = Readonly<{
  texts: readonly string[];
  regions: readonly Region[];
}>;

/** A word as the catalog spells it and as the search compares it. */
type ListWord = Readonly<{ shown: string; folded: string }>;

export type SuggestionList = readonly Readonly<{
  /** Normalised texts, as the ordinary search sees them. */
  texts: readonly string[];
  words: readonly ListWord[];
  regions: ReadonlySet<Region>;
}>[];

export type SuggestionQuery = Readonly<{
  /** The phrase cut into words (even positions) and the separators between them (odd ones). */
  parts: readonly string[];
  /** Positions in `parts` of the words that are compared (longer than one letter). */
  positions: readonly number[];
}>;

/** Characters cut from both ends of a word: everything but letters and digits. */
const EDGES = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const PARTS = new RegExp(`(${WORD_SEPARATORS.source})`, "u");
const collator = new Intl.Collator("pl");

const letters = (text: string) => Array.from(text).length;

/**
 * The words of a phrase that may get a suggestion, `null` when it cannot get one: no usable
 * phrase (2-80 characters), no word longer than one letter or more than SEARCH_MAX_WORDS.
 */
export function parseSuggestionQuery(rawPhrase: string | undefined): SuggestionQuery | null {
  const phrase = parseSearchPhrase(rawPhrase);

  if (phrase.status !== "ok") {
    return null;
  }

  const parts = phrase.display.split(PARTS);
  const positions = parts.flatMap((part, index) =>
    index % 2 === 0 && letters(foldSearchText(part)) > 1 ? [index] : [],
  );

  return positions.length === 0 || positions.length > SEARCH_MAX_WORDS
    ? null
    : { parts, positions };
}

/** Cuts the texts of the entries into words once, so comparing a phrase stays cheap. */
export function prepareSuggestionList(entries: readonly SuggestionEntry[]): SuggestionList {
  return entries.map((entry) => ({
    texts: entry.texts.map(normalizeSearchText),
    words: entry.texts
      .flatMap((text) => text.normalize("NFC").split(WORD_SEPARATORS))
      .map((word) => word.replace(EDGES, ""))
      .filter((word) => letters(word) > 1)
      .map((shown) => ({ shown, folded: foldSearchText(shown) })),
    regions: new Set(entry.regions),
  }));
}

/**
 * One mistake between two folded words, by the length of the typed one: up to 3 letters none,
 * 4-5 letters only two neighbours swapped, from 6 letters also one letter missing, added or
 * different. The first letter has to agree.
 */
export function isOneMistake(typed: string, known: string): boolean {
  const a = Array.from(typed);
  const b = Array.from(known);

  if (typed === known || a.length < 4 || a[0] !== b[0] || Math.abs(a.length - b.length) > 1) {
    return false;
  }

  let i = 0;

  while (i < a.length && a[i] === b[i]) {
    i += 1;
  }

  const same = (fromA: number, fromB: number) =>
    a.slice(fromA).join("") === b.slice(fromB).join("");

  if (a.length === b.length && a[i] === b[i + 1] && a[i + 1] === b[i] && same(i + 2, i + 2)) {
    return true;
  }

  if (a.length < 6) {
    return false;
  }

  if (a.length === b.length) {
    return same(i + 1, i + 1);
  }

  return a.length < b.length ? same(i, i + 1) : same(i + 1, i);
}

/** The word lies in one of the texts, or its stem starts a word there (as the ordinary search). */
function isMet(texts: readonly string[], word: string): boolean {
  const folded = foldSearchText(word);
  const stem = stemOf(folded);

  return texts.some(
    (text) => text.includes(folded) || (stem !== null && text.includes(` ${stem}`)),
  );
}

/** The words of an entry that can stand for a typed word, one for each spelling. */
function replacements(item: SuggestionList[number], typed: string): readonly string[] {
  const core = typed.replace(EDGES, "");
  const folded = foldSearchText(core);
  const start = typed.indexOf(core);
  const found = new Map<string, string>();

  for (const word of item.words) {
    if (!isOneMistake(folded, word.folded)) {
      continue;
    }

    // Punctuation typed around the word stays, unless the search would then miss the entry.
    const kept = `${typed.slice(0, start)}${word.shown}${typed.slice(start + core.length)}`;
    const replacement = isMet(item.texts, kept) ? kept : word.shown;

    found.set(replacement.toLocaleLowerCase("pl"), replacement);
  }

  return [...found.values()];
}

const capitals = (text: string) =>
  Array.from(text).filter((letter) => letter !== letter.toLocaleLowerCase("pl")).length;

type Candidate = Readonly<{ text: string; fixes: number; count: number }>;

/**
 * The phrase to suggest, or `null`. Only the wrong words change, to the spelling of the catalog.
 * The best one has the fewest changed words, then fits the most entries, then is first in the
 * alphabet. A phrase that already meets an entry without a change (in another voivodeship, say)
 * gets no suggestion.
 */
export function suggestPhrase(
  list: SuggestionList,
  query: SuggestionQuery,
  region: Region | null,
): string | null {
  const found = new Map<string, Candidate>();

  for (const item of list) {
    let phrases: (readonly string[])[] = [query.parts];
    let fixes = 0;

    for (const position of query.positions) {
      const typed = query.parts[position]!;

      if (isMet(item.texts, typed)) {
        continue;
      }

      const options = replacements(item, typed);

      fixes += 1;
      phrases = phrases.flatMap((parts) =>
        options.map((option) => parts.map((part, index) => (index === position ? option : part))),
      );
    }

    // A word that nothing can stand for leaves no phrase.
    if (phrases.length === 0) {
      continue;
    }

    if (fixes === 0) {
      return null;
    }

    if (region !== null && !item.regions.has(region)) {
      continue;
    }

    const texts = new Map(
      phrases.map((parts) => {
        const text = parts.join("");

        return [text.toLocaleLowerCase("pl"), text];
      }),
    );

    for (const [key, text] of texts) {
      const earlier = found.get(key);

      found.set(key, {
        text:
          earlier !== undefined && capitals(earlier.text) >= capitals(text) ? earlier.text : text,
        fixes,
        count: (earlier?.count ?? 0) + 1,
      });
    }
  }

  const [best] = [...found.values()].sort(
    (a, b) => a.fixes - b.fixes || b.count - a.count || collator.compare(a.text, b.text),
  );

  return best === undefined || letters(best.text) > SEARCH_MAX_LENGTH ? null : best.text;
}
