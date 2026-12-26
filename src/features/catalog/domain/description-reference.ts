// Sources of the description of a place (D-79): a web page or a book with a page number.
// One list per place, in the order of importance (the first one is the source of the main
// story). Pure functions.

import { hasForbiddenCharacter, visibleLength } from "@/lib/text/forbidden-characters";

export const MAX_DESCRIPTION_REFERENCES = 10;
export const REFERENCE_TEXT_MAX_LENGTH = 300;
export const REFERENCE_URL_MAX_LENGTH = 500;

/** Languages of a source other than Polish. */
export const REFERENCE_LANGS = [
  "en",
  "de",
  "cs",
  "sk",
  "uk",
  "be",
  "lt",
  "ru",
  "fr",
  "la",
] as const;

export type ReferenceLang = (typeof REFERENCE_LANGS)[number];

export const REFERENCE_LANG_NOTES: Readonly<Record<ReferenceLang, string>> = {
  en: "po angielsku",
  de: "po niemiecku",
  cs: "po czesku",
  sk: "po słowacku",
  uk: "po ukraińsku",
  be: "po białorusku",
  lt: "po litewsku",
  ru: "po rosyjsku",
  fr: "po francusku",
  la: "po łacinie",
};

export type DescriptionReference = Readonly<{ text: string; url?: string; lang?: ReferenceLang }>;

export function isReferenceLang(value: unknown): value is ReferenceLang {
  return REFERENCE_LANGS.some((item) => item === value);
}

/** One line of 1 to 300 characters, with the same forbidden characters as the name of a place. */
export function isReferenceText(value: string): boolean {
  const text = value.trim();

  return (
    text.length >= 1 &&
    text.length <= REFERENCE_TEXT_MAX_LENGTH &&
    !hasForbiddenCharacter(text, false, true) &&
    visibleLength(text) > 0
  );
}

/**
 * Stricter than the other addresses of the file: it starts literally with "https://" (the
 * database checks the same), has no spaces and no user name or password.
 */
export function isReferenceUrl(value: string): boolean {
  if (
    !value.startsWith("https://") ||
    value.length > REFERENCE_URL_MAX_LENGTH ||
    /\s/u.test(value) ||
    hasForbiddenCharacter(value, false, true)
  ) {
    return false;
  }

  try {
    const url = new URL(value);

    return url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

/** The entry with a trimmed text and only the known fields, or `null` when it is not acceptable. */
export function normalizeReference(value: unknown): DescriptionReference | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }

  const { text, url, lang } = value as Record<string, unknown>;

  if (
    typeof text !== "string" ||
    !isReferenceText(text) ||
    (url !== undefined && (typeof url !== "string" || !isReferenceUrl(url))) ||
    (lang !== undefined && !isReferenceLang(lang))
  ) {
    return null;
  }

  return {
    text: text.trim(),
    ...(url === undefined ? {} : { url }),
    ...(lang === undefined ? {} : { lang }),
  };
}

const identityOf = (reference: DescriptionReference): string =>
  JSON.stringify([reference.text, reference.url ?? null, reference.lang ?? null]);

export function hasRepeatedReference(references: readonly DescriptionReference[]): boolean {
  return new Set(references.map(identityOf)).size !== references.length;
}

/** The whole list: at most 10 acceptable entries without repetitions, or `null`. */
export function validateReferences(value: unknown): readonly DescriptionReference[] | null {
  if (!Array.isArray(value) || value.length > MAX_DESCRIPTION_REFERENCES) {
    return null;
  }

  const references = value.map(normalizeReference);

  if (references.some((reference) => reference === null)) {
    return null;
  }

  const list = references as DescriptionReference[];

  return hasRepeatedReference(list) ? null : list;
}

/** What was stored, on the way out of the database: an entry that is not acceptable is dropped. */
export function knownReferences(raw: unknown): DescriptionReference[] {
  return Array.isArray(raw)
    ? raw.flatMap((item) => {
        const reference = normalizeReference(item);

        return reference === null ? [] : [reference];
      })
    : [];
}

/** Compared field by field and in order: the database does not keep the order of the keys. */
export function sameReferences(
  a: readonly DescriptionReference[],
  b: readonly DescriptionReference[],
): boolean {
  return (
    a.length === b.length && a.every((item, index) => identityOf(item) === identityOf(b[index]!))
  );
}

/**
 * The panel removes entries by their positions (0-based) in the list the curator saw. `null`
 * when the positions are not a list of different whole numbers within that list.
 */
export function removeReferences(
  references: readonly DescriptionReference[],
  positions: unknown,
): readonly DescriptionReference[] | null {
  if (
    !Array.isArray(positions) ||
    !positions.every(
      (position) =>
        typeof position === "number" &&
        Number.isInteger(position) &&
        position >= 0 &&
        position < references.length,
    ) ||
    new Set(positions).size !== positions.length
  ) {
    return null;
  }

  return references.filter((_, index) => !positions.includes(index));
}

/**
 * An empty line (also one with white space only, a no-break space included) starts a new
 * paragraph; a single line break stays inside one.
 */
export function descriptionParagraphs(description: string): readonly string[] {
  return description
    .replace(/\r\n?/g, "\n")
    .split(/\n[^\S\n]*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph !== "");
}
