import { EVENT_TIME_ZONE } from "./limits";
import { toWarsawWallTime, warsawWallTimeToInstant } from "./polish-time";

// The times of an event in a form and on a screen, always in Polish time (spec E6, E6-Q6):
// the field `datetime-local` holds a wall-clock reading ("2027-05-15T19:00"), the database an
// instant. Pure functions, tested on the clock changes.

const two = (value: number) => String(value).padStart(2, "0");

/** The value of a `datetime-local` field for an instant: its wall-clock reading in Warsaw. */
export function instantToInput(instant: Date): string {
  const wall = toWarsawWallTime(instant);

  return `${String(wall.year).padStart(4, "0")}-${two(wall.month)}-${two(wall.day)}T${two(wall.hour)}:${two(wall.minute)}`;
}

export type InputTime =
  | Readonly<{ ok: true; instant: Date; ambiguous: boolean }>
  | Readonly<{ ok: false; reason: "empty" | "invalid" | "nonexistent" }>;

const INPUT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;

/**
 * The instant of a `datetime-local` value read as Polish time. A reading that does not exist
 * (the hour skipped in March) is refused; one that happens twice (October) means its first
 * occurrence and says so (`ambiguous`), so the form can add a note.
 */
export function inputToInstant(text: string): InputTime {
  const match = INPUT.exec(text);

  if (match === null) {
    return { ok: false, reason: text.trim() === "" ? "empty" : "invalid" };
  }

  const [year, month, day, hour, minute] = match.slice(1).map(Number);
  const result = warsawWallTimeToInstant({ year, month, day, hour, minute });

  return result.ok
    ? { ok: true, instant: result.instant, ambiguous: result.ambiguous }
    : { ok: false, reason: result.reason };
}

const dateTime = new Intl.DateTimeFormat("pl-PL", {
  timeZone: EVENT_TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const dateOnly = new Intl.DateTimeFormat("pl-PL", {
  timeZone: EVENT_TIME_ZONE,
  day: "numeric",
  month: "long",
  year: "numeric",
});

/** "15 maja 2027 19:00" in Polish time. */
export function formatEventInstant(instant: Date): string {
  return dateTime.format(instant);
}

/** "15 maja 2027": the date on a card (Polish time). */
export function formatEventDate(instant: Date): string {
  return dateOnly.format(instant);
}

/** "15 maja 2027 19:00 – 16 maja 2027 02:00"; the same day is not repeated. */
export function formatEventRange(startsAt: Date, endsAt: Date): string {
  const sameDay = formatEventDate(startsAt) === formatEventDate(endsAt);
  const end = sameDay
    ? dateTime.format(endsAt).slice(formatEventDate(endsAt).length).trim()
    : formatEventInstant(endsAt);

  return `${formatEventInstant(startsAt)} – ${end}`;
}
