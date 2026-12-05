import { hasForbiddenCharacter, visibleLength } from "@/lib/text/forbidden-characters";

import { isCardCategory, type CardCategory, DEFAULT_CARD_CATEGORY } from "./card-category";
import { validateEventWindow } from "./event-window";

// What a curator gives when setting an event (spec E6, E6-S1): the name, the times, the scope, the
// category of the card and the expected number of participants. Rules that need no database.
// Frozen copies of the lists stand in the CHECKs of `collection_events`
// (Migration20261205210000_collection_events).

export const EVENT_NAME_MIN_LENGTH = 3;
export const EVENT_NAME_MAX_LENGTH = 80;
export const EVENT_DESCRIPTION_MAX_LENGTH = 280;

export const EVENT_SCOPES = ["all_places", "selected_places"] as const;
export type EventScope = (typeof EVENT_SCOPES)[number];

export const EXPECTED_ATTENDANCES = ["up_to_100", "100_500", "over_500"] as const;
export type ExpectedAttendance = (typeof EXPECTED_ATTENDANCES)[number];

export const EXPECTED_ATTENDANCE_LABELS: Readonly<Record<ExpectedAttendance, string>> = {
  up_to_100: "do 100 osób",
  "100_500": "od 100 do 500 osób",
  over_500: "ponad 500 osób",
};

export function isEventScope(value: unknown): value is EventScope {
  return EVENT_SCOPES.some((item) => item === value);
}

export function isExpectedAttendance(value: unknown): value is ExpectedAttendance {
  return EXPECTED_ATTENDANCES.some((item) => item === value);
}

/** The two higher ranges ask the curator to write to the owner of the service (E6-Q12). */
export function attendanceNeedsContact(value: ExpectedAttendance | null): boolean {
  return value === "100_500" || value === "over_500";
}

export type EventInput = Readonly<{
  name: string;
  description: string | null;
  startsAt: Date;
  endsAt: Date;
  scope: EventScope;
  cardCategory: CardCategory;
  expectedAttendance: ExpectedAttendance | null;
}>;

export type EventRawInput = Readonly<{
  name?: unknown;
  description?: unknown;
  startsAt?: unknown;
  endsAt?: unknown;
  scope?: unknown;
  cardCategory?: unknown;
  expectedAttendance?: unknown;
}>;

export type EventInputResult =
  Readonly<{ ok: true; value: EventInput }> | Readonly<{ ok: false; errors: readonly string[] }>;

const lines = (text: string) => text.replace(/\r\n?/g, "\n");

function parseInstant(value: unknown): Date | null {
  if (typeof value !== "string" || value.trim() === "") {
    return null;
  }

  const instant = new Date(value);

  return Number.isNaN(instant.getTime()) ? null : instant;
}

function validName(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const name = value.trim();
  const length = visibleLength(name);

  return length >= EVENT_NAME_MIN_LENGTH &&
    length <= EVENT_NAME_MAX_LENGTH &&
    !name.includes("<") &&
    !hasForbiddenCharacter(name, false, true)
    ? name
    : null;
}

type Description = Readonly<{ ok: true; value: string | null }> | Readonly<{ ok: false }>;

function validDescription(value: unknown): Description {
  if (value === undefined || value === null) {
    return { ok: true, value: null };
  }

  if (typeof value !== "string") {
    return { ok: false };
  }

  const text = lines(value).trim();

  if (text === "") {
    return { ok: true, value: null };
  }

  return visibleLength(text) <= EVENT_DESCRIPTION_MAX_LENGTH &&
    !text.includes("<") &&
    !hasForbiddenCharacter(text, true, true)
    ? { ok: true, value: text }
    : { ok: false };
}

/**
 * Validates the whole input of an event. `now` decides the limit of one year ahead and refuses a
 * start that is not in the future (a new or changed event is set before it starts). A missing
 * category means the neutral one; a missing scope or range is an error of that field.
 */
export function validateEventInput(raw: EventRawInput, now: Date): EventInputResult {
  const errors: string[] = [];
  const name = validName(raw.name);
  const description = validDescription(raw.description);
  const startsAt = parseInstant(raw.startsAt);
  const endsAt = parseInstant(raw.endsAt);
  const cardCategory = raw.cardCategory ?? DEFAULT_CARD_CATEGORY;
  const expected = raw.expectedAttendance ?? null;

  if (name === null) {
    errors.push("name");
  }
  if (!description.ok) {
    errors.push("description");
  }
  if (startsAt === null) {
    errors.push("startsAt");
  }
  if (endsAt === null) {
    errors.push("endsAt");
  }
  if (!isEventScope(raw.scope)) {
    errors.push("scope");
  }
  if (!isCardCategory(cardCategory)) {
    errors.push("cardCategory");
  }
  if (expected !== null && !isExpectedAttendance(expected)) {
    errors.push("expectedAttendance");
  }

  if (startsAt !== null && endsAt !== null) {
    for (const violation of validateEventWindow({ startsAt, endsAt }, now)) {
      errors.push(violation === "too_far_ahead" ? "startsAt" : "endsAt");
    }

    if (startsAt.getTime() <= now.getTime() && !errors.includes("startsAt")) {
      errors.push("startsAt");
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors: [...new Set(errors)] };
  }

  // No error above means every part is of the right kind (the casts only tell the compiler).
  return {
    ok: true,
    value: {
      name: name as string,
      description: (description as { value: string | null }).value,
      startsAt: startsAt as Date,
      endsAt: endsAt as Date,
      scope: raw.scope as EventScope,
      cardCategory: cardCategory as CardCategory,
      expectedAttendance: expected as ExpectedAttendance | null,
    },
  };
}
