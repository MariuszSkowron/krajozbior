import "server-only";

import hyphenator from "hyphen/pl";

// Soft hyphens for the justified description of a place (D-79). Server only: the Polish patterns
// must not reach the files the browser downloads. The result is for display only, never stored.

export const SOFT_HYPHEN = "\u00ad";
const MIN_WORD_LENGTH = 6;
const MIN_SIDE_LENGTH = 3;

// A part of the text with a digit or that looks like an address stays whole.
const KEPT_WHOLE = /\p{N}|:\/\/|@|^www\.|\p{L}\.\p{L}{2}/u;

/** The patterns give the places of a break; those too close to an end of the word are dropped. */
function hyphenateWord(word: string): string {
  const parts = hyphenator
    .hyphenateSync(word, { minWordLength: MIN_WORD_LENGTH, html: false })
    .split(SOFT_HYPHEN);
  let before = 0;

  return parts.reduce((result, part) => {
    const allowed = before >= MIN_SIDE_LENGTH && word.length - before >= MIN_SIDE_LENGTH;

    before += part.length;

    return `${result}${allowed ? SOFT_HYPHEN : ""}${part}`;
  }, "");
}

export function hyphenatePolish(text: string): string {
  return text.replace(/\S+/g, (token) =>
    KEPT_WHOLE.test(token)
      ? token
      : token.replace(new RegExp(`\\p{L}{${MIN_WORD_LENGTH},}`, "gu"), hyphenateWord),
  );
}
