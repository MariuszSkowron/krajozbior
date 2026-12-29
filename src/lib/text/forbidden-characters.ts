// Characters that never belong in text typed or imported by a person: control characters (Unicode
// Cc) and format characters (Cf: direction marks and overrides, zero-width spaces and joiners,
// the byte order mark, a soft hyphen). They are invisible, so they can disguise a name or an
// address, and they are what rides along when a text is copied from a web page. A lone surrogate
// is refused too (the database would store it as U+FFFD). One shared rule for news, own
// collections and the catalog import.

// A single line also refuses the line and paragraph separators (U+2028, U+2029): they break a
// line like a line feed does, but are not control characters.
const FORBIDDEN_SINGLE_LINE = /[\p{Cc}\p{Cf}\p{Cs}\u{2028}\u{2029}]/u;
const FORBIDDEN_MULTILINE = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\p{Cf}\p{Cs}]/u;
// Own collection descriptions keep their tab (a text pasted from a sheet).
const FORBIDDEN_MULTILINE_KEEP_TAB = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Cf}\p{Cs}]/u;

// The allowed format characters: a zero width joiner between two pictographs (an emoji sequence
// such as a family), also after a variation selector or a skin tone modifier, and the tag
// characters of the flags of England, Scotland and Wales (a black flag, tags, a cancel tag).
const EMOJI_JOINER =
  /(?<=\p{Extended_Pictographic}(?:️|\p{Emoji_Modifier})?)‍(?=\p{Extended_Pictographic})/gu;
const FLAG_TAGS =
  /(?<=\u{1F3F4})\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F}/gu;

/** True when the text holds a forbidden character; a line feed is allowed only when `allowLineFeed`. */
export function hasForbiddenCharacter(
  text: string,
  allowLineFeed: boolean,
  allowTab = false,
): boolean {
  const rule = !allowLineFeed
    ? FORBIDDEN_SINGLE_LINE
    : allowTab
      ? FORBIDDEN_MULTILINE_KEEP_TAB
      : FORBIDDEN_MULTILINE;

  return rule.test(text.replace(EMOJI_JOINER, "").replace(FLAG_TAGS, ""));
}

// Characters with no visible shape: zero-width spaces and joiners, the word joiner, the byte
// order mark, a soft hyphen, invisible operators, fillers (Hangul, the empty Braille pattern),
// line and paragraph separators. A title made only of them would show as an empty card.
function isInvisible(code: number): boolean {
  return (
    code === 0x00ad ||
    code === 0x034f ||
    code === 0x115f ||
    code === 0x1160 ||
    code === 0x180e ||
    (code >= 0x200b && code <= 0x200d) ||
    code === 0x2028 ||
    code === 0x2029 ||
    (code >= 0x2060 && code <= 0x2064) ||
    code === 0x2800 ||
    code === 0x3164 ||
    code === 0xfeff ||
    code === 0xffa0
  );
}

/** Length in characters without the invisible ones. */
export function visibleLength(text: string): number {
  let length = 0;

  for (const char of text) {
    if (!isInvisible(char.codePointAt(0) as number)) {
      length += 1;
    }
  }

  return length;
}

/** The one sentence every form and message uses for a text holding hidden characters. */
export const HIDDEN_CHARACTERS_MESSAGE =
  "W tekście są niewidoczne znaki, zwykle z kopiowania. Usuń je albo wpisz tekst ręcznie.";

/** The same sentence after a label ("Nazwa: w tekście…"): what follows a colon starts small. */
export const HIDDEN_CHARACTERS_AFTER_LABEL = `${HIDDEN_CHARACTERS_MESSAGE.charAt(0).toLowerCase()}${HIDDEN_CHARACTERS_MESSAGE.slice(1)}`;
