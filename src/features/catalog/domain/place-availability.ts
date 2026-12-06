// A place that is temporarily closed (a last day, a reason and a message for explorers). Pure rules,
// no database. Dates are calendar days as "YYYY-MM-DD"; "today" is always the day in Poland
// (`warsawToday` in `src/lib/time/warsaw-today.ts`), never the clock of the browser.
//
// The state is not switched off by a job: a place counts as closed while its last day is not
// before today. After that the stored columns stay (the curator sees that the state expired), but
// nothing is shown to explorers.

import { visibleLength } from "@/lib/text/forbidden-characters";

export const UNAVAILABLE_REASONS = ["works", "seasonal", "hazard", "other"] as const;

export type UnavailableReason = (typeof UNAVAILABLE_REASONS)[number];

export const UNAVAILABLE_REASON_LABELS: Readonly<Record<UnavailableReason, string>> = {
  works: "Remont lub prace",
  seasonal: "Poza sezonem",
  hazard: "Zagrożenie",
  other: "Inny powód",
};

export const UNAVAILABLE_MESSAGE_MIN_LENGTH = 10;
export const UNAVAILABLE_MESSAGE_MAX_LENGTH = 280;

export function isUnavailableReason(value: unknown): value is UnavailableReason {
  return UNAVAILABLE_REASONS.some((item) => item === value);
}

export type Unavailability = Readonly<{
  /** The last day of the closure, inclusive ("YYYY-MM-DD"). */
  until: string;
  reason: UnavailableReason;
  message: string;
}>;

/** The three stored columns; all empty or all set. */
export type StoredUnavailability = Readonly<{
  until: string | null;
  reason: UnavailableReason | null;
  message: string | null;
}>;

export type UnavailabilityField = "unavailableUntil" | "unavailableReason" | "unavailableMessage";

export type PlaceAvailability = "none" | "closed" | "expired";

/** `closed` while the last day is today or later, `expired` after it, `none` without a state. */
export function placeAvailability(until: string | null, today: string): PlaceAvailability {
  if (until === null) {
    return "none";
  }

  return until >= today ? "closed" : "expired";
}

/** The last day of the closure when the place is closed today, else `null`. */
export function closedUntil(until: string | null, today: string): string | null {
  return placeAvailability(until, today) === "closed" ? until : null;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function parseDay(value: string): Readonly<{ year: number; month: number; day: number }> | null {
  const match = DAY.exec(value);

  if (match === null) {
    return null;
  }

  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];

  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
    ? { year, month, day }
    : null;
}

/**
 * The latest allowed last day: the same day a year later; a day that year does not have
 * (29 February) becomes the last day of that month (28 February). The same rule as the trigger
 * of the database (`today + interval '12 months'`).
 */
export function maxUnavailableUntil(today: string): string {
  const parsed = parseDay(today);

  if (parsed === null) {
    throw new RangeError("Today must be a calendar day (YYYY-MM-DD)");
  }

  const year = parsed.year + 1;
  const day = Math.min(parsed.day, daysInMonth(year, parsed.month));

  return `${String(year).padStart(4, "0")}-${String(parsed.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const dateFormat = new Intl.DateTimeFormat("pl-PL", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** A calendar day in words: "15 marca 2027". */
export function formatUnavailableDay(day: string): string {
  const parsed = parseDay(day);

  if (parsed === null) {
    throw new RangeError("A day must be a calendar day (YYYY-MM-DD)");
  }

  return dateFormat.format(new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)));
}

/** Heading of the notice for explorers: "Tymczasowo zamknięte do 15 marca 2027". */
export function closedHeading(until: string): string {
  return `Tymczasowo zamknięte do ${formatUnavailableDay(until)}`;
}

/** The short mark on a tile: "Zamknięte do 15 marca 2027". */
export function closedBadge(until: string): string {
  return `Zamknięte do ${formatUnavailableDay(until)}`;
}

/** Normalizes a message: line breaks and runs of blanks become one space (one paragraph). */
export function normalizeUnavailableMessage(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/\s*\n\s*/g, " ")
    .trim();
}

const LINK_OR_ADDRESS = /https?:\/\/|www\.|\S@\S/i;

// Control characters (tab, line feed and carriage return stay) and invisible formatting characters
// (zero width, direction marks): they could reorder the text or hide a link from the filter above.
// A lone surrogate is refused too. Fillers and the empty Braille pattern are not refused, but they
// do not count towards the minimum length (`visibleLength`), the same as in the other texts of the
// curator.
const FORBIDDEN_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}\p{Cs}]/u;

/**
 * The length of a message the way the database counts it: in characters (code points) of the
 * normalized text, not in UTF-16 units. The counter of the form uses the same function.
 */
export function unavailableMessageLength(value: string): number {
  return [...normalizeUnavailableMessage(value)].length;
}

export type UnavailabilityValidation =
  | Readonly<{ ok: true; value: Unavailability }>
  | Readonly<{ ok: false; errors: readonly UnavailabilityField[] }>;

/**
 * Checks a state to be saved. The day must be today or later and at most a year ahead, but only
 * when it differs from `previousUntil` (a stored, expired day may stay while only the text
 * changes, as in the database). The message is plain text of 10 to 280 characters, without
 * links and e-mail addresses.
 */
export function validateUnavailability(
  input: Readonly<{ until: unknown; reason: unknown; message: unknown }>,
  today: string,
  previousUntil: string | null,
): UnavailabilityValidation {
  const errors: UnavailabilityField[] = [];
  const until =
    typeof input.until === "string" && parseDay(input.until) !== null ? input.until : null;

  if (
    until === null ||
    (until !== previousUntil && (until < today || until > maxUnavailableUntil(today)))
  ) {
    errors.push("unavailableUntil");
  }

  if (!isUnavailableReason(input.reason)) {
    errors.push("unavailableReason");
  }

  const message =
    typeof input.message === "string" && !FORBIDDEN_CHARACTER.test(input.message)
      ? normalizeUnavailableMessage(input.message)
      : null;
  const length = message === null ? 0 : [...message].length;
  const visible = message === null ? 0 : visibleLength(message);

  if (
    message === null ||
    visible < UNAVAILABLE_MESSAGE_MIN_LENGTH ||
    length > UNAVAILABLE_MESSAGE_MAX_LENGTH ||
    LINK_OR_ADDRESS.test(message)
  ) {
    errors.push("unavailableMessage");
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      until: until as string,
      reason: input.reason as UnavailableReason,
      message: message as string,
    },
  };
}

export type UnavailabilityChange =
  | Readonly<{ kind: "unchanged" }>
  | Readonly<{ kind: "clear" }>
  | Readonly<{ kind: "set"; value: Unavailability }>
  | Readonly<{ kind: "invalid"; errors: readonly UnavailabilityField[] }>;

const KEYS = {
  until: "unavailableUntil",
  reason: "unavailableReason",
  message: "unavailableMessage",
} as const;

/**
 * Merges the state fields of a request with the stored ones by the presence of the key, not by
 * `??`: no key keeps the stored value, and a key with `null` takes it away, so "no longer
 * closed" can be saved. All three empty after the merge clears the state.
 */
export function mergeUnavailability(
  input: Readonly<Record<string, unknown>>,
  current: StoredUnavailability,
  today: string,
): UnavailabilityChange {
  const present = [KEYS.until, KEYS.reason, KEYS.message].some((key) => key in input);

  if (!present) {
    return { kind: "unchanged" };
  }

  const merged = {
    until: KEYS.until in input ? input[KEYS.until] : current.until,
    reason: KEYS.reason in input ? input[KEYS.reason] : current.reason,
    message: KEYS.message in input ? input[KEYS.message] : current.message,
  };

  if (merged.until === null && merged.reason === null && merged.message === null) {
    return current.until === null ? { kind: "unchanged" } : { kind: "clear" };
  }

  const checked = validateUnavailability(merged, today, current.until);

  return checked.ok
    ? { kind: "set", value: checked.value }
    : { kind: "invalid", errors: checked.errors };
}
