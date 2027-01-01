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
  // The way out for almost every pair, before the words are cut into letters. A letter takes one
  // or two code units, so words a letter apart never differ by more than two.
  if (typed[0] !== known[0] || Math.abs(typed.length - known.length) > 2) {
    return false;
  }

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

/** What the texts are searched for: the folded word and its stem at the start of a word. */
type Needle = Readonly<{ folded: string; stemAtWord: string | null }>;

function needleOf(word: string): Needle {
  const folded = foldSearchText(word);
  const stem = stemOf(folded);

  return { folded, stemAtWord: stem === null ? null : ` ${stem}` };
}

/** The word lies in one of the texts, or its stem starts a word there (as the ordinary search). */
function isMet(texts: readonly string[], { folded, stemAtWord }: Needle): boolean {
  return texts.some(
    (text) => text.includes(folded) || (stemAtWord !== null && text.includes(stemAtWord)),
  );
}

/** A typed word with all that every entry is asked about, worked out once for a phrase. */
type TypedWord = Readonly<{
  position: number;
  typed: string;
  needle: Needle;
  /** The word without the punctuation around it, as typed and folded, and where it starts. */
  core: string;
  foldedCore: string;
  start: number;
  /** The needle of the core when punctuation was cut from the word, `null` otherwise. */
  bare: Needle | null;
}>;

function toTypedWord(typed: string, position: number): TypedWord {
  const core = typed.replace(EDGES, "");

  return {
    position,
    typed,
    needle: needleOf(typed),
    core,
    foldedCore: foldSearchText(core),
    start: typed.indexOf(core),
    bare: core === "" || core === typed ? null : needleOf(core),
  };
}

/** Keeps the answers of a pure function, so entries with the same word do not ask again. */
function remembered<T>(work: (text: string) => T): (text: string) => T {
  const answers = new Map<string, T>();

  return (text) => {
    const known = answers.get(text) ?? work(text);

    answers.set(text, known);

    return known;
  };
}

/** The same for every entry, remembered while one phrase is compared. */
type Memory = Readonly<{
  needle: (word: string) => Needle;
  lower: (text: string) => string;
}>;

const capitals = (text: string) =>
  Array.from(text).filter((letter) => letter !== letter.toLocaleLowerCase("pl")).length;

/** The words of an entry that can stand for a typed word, one for each spelling. */
function replacements(
  item: SuggestionList[number],
  word: TypedWord,
  memory: Memory,
): readonly string[] {
  const { typed, core, foldedCore, start } = word;
  const found = new Map<string, string>();

  for (const known of item.words) {
    if (!isOneMistake(foldedCore, known.folded)) {
      continue;
    }

    // Punctuation typed around the word stays, unless the search would then miss the entry.
    const kept = `${typed.slice(0, start)}${known.shown}${typed.slice(start + core.length)}`;
    const replacement = isMet(item.texts, memory.needle(kept)) ? kept : known.shown;
    const key = memory.lower(replacement);
    const earlier = found.get(key);

    // Of spellings that differ only by capitals the capital one is shown.
    if (
      earlier === undefined ||
      (earlier !== replacement && capitals(earlier) <= capitals(replacement))
    ) {
      found.set(key, replacement);
    }
  }

  return [...found.values()];
}

type Candidate = Readonly<{ text: string; fixes: number; count: number }>;

/**
 * The phrase to suggest, or `null`. Only the wrong words change, to the spelling of the catalog.
 * The best one has the fewest changed words, then fits the most entries, then is first in the
 * alphabet. A phrase that already meets an entry without a change (in another voivodeship, say)
 * gets no suggestion. One that is met with only the punctuation around its words dropped is
 * suggested without it, never with other words.
 */
export function suggestPhrase(
  list: SuggestionList,
  query: SuggestionQuery,
  region: Region | null,
): string | null {
  const found = new Map<string, Candidate>();
  const words = query.positions.map((position) => toTypedWord(query.parts[position]!, position));
  const memory: Memory = {
    needle: remembered(needleOf),
    lower: remembered((text) => text.toLocaleLowerCase("pl")),
  };

  // Some entry meets the phrase once only the punctuation is dropped.
  let cleanMet = false;

  for (const item of list) {
    let phrases: (readonly string[])[] = [query.parts];
    let fixes = 0;

    for (const word of words) {
      if (isMet(item.texts, word.needle)) {
        continue;
      }

      // Correct but for the punctuation around it: no mistake, only the marks are dropped.
      const marked = word.bare !== null && isMet(item.texts, word.bare);
      const options = marked ? [word.core] : replacements(item, word, memory);

      if (!marked) {
        fixes += 1;
      }

      phrases = phrases.flatMap((parts) =>
        options.map((option) =>
          parts.map((part, index) => (index === word.position ? option : part)),
        ),
      );
    }

    // A word that nothing can stand for leaves no phrase.
    if (phrases.length === 0) {
      continue;
    }

    if (fixes === 0) {
      // Met exactly as typed (no word replaced, so still the typed parts): nothing to suggest.
      if (phrases[0] === query.parts) {
        return null;
      }

      cleanMet = true;
    }

    if (region !== null && !item.regions.has(region)) {
      continue;
    }

    const texts = new Map(
      phrases.map((parts) => {
        const text = parts.join("");

        return [memory.lower(text), text];
      }),
    );

    for (const [key, text] of texts) {
      const earlier = found.get(key);

      found.set(key, {
        text:
          earlier !== undefined &&
          (earlier.text === text || capitals(earlier.text) >= capitals(text))
            ? earlier.text
            : text,
        fixes,
        count: (earlier?.count ?? 0) + 1,
      });
    }
  }

  const [best] = [...found.values()].sort(
    (a, b) => a.fixes - b.fixes || b.count - a.count || collator.compare(a.text, b.text),
  );

  // A clean phrase that lies only in another voivodeship must not turn into other words here.
  if (best === undefined || (cleanMet && best.fixes > 0)) {
    return null;
  }

  return letters(best.text) > SEARCH_MAX_LENGTH ? null : best.text;
}
