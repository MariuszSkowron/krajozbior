// The window of the operator command that takes legendary cards back (spec E6, D-E6-9 point 3,
// audit S-4): the one place that turns the two moments given by the operator into `Date` objects,
// and into the text written to the audit. The command builds the parameters of both database
// functions and `after.from` / `after.to` of the entry from the same objects, so the window in the
// log is the window that was used, to the millisecond. A moment finer than a millisecond cannot be
// kept by a `Date`, so it is refused instead of being cut silently.

export type RevokeWindow = Readonly<{
  from: Date;
  to: Date;
  /** `toISOString()` of `from`, e.g. `2026-05-16T17:00:00.000Z`: what the audit stores. */
  fromIso: string;
  toIso: string;
}>;

export type RevokeWindowRefusal = "invalid_moment" | "sub_millisecond" | "not_ordered" | "future";

export type RevokeWindowResult =
  | Readonly<{ ok: true; window: RevokeWindow }>
  | Readonly<{ ok: false; reason: RevokeWindowRefusal }>;

// Date, time and a zone: a moment without a zone would depend on the computer of the operator.
const MOMENT =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

type Moment =
  | Readonly<{ ok: true; date: Date }>
  | Readonly<{ ok: false; reason: "invalid_moment" | "sub_millisecond" }>;

function parseMoment(text: string): Moment {
  const match = MOMENT.exec(text);

  if (match === null) {
    return { ok: false, reason: "invalid_moment" };
  }

  const [, year, month, day, , , , fraction] = match;
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));

  // 30 February would otherwise roll over to March.
  if (
    calendar.getUTCFullYear() !== Number(year) ||
    calendar.getUTCMonth() !== Number(month) - 1 ||
    calendar.getUTCDate() !== Number(day)
  ) {
    return { ok: false, reason: "invalid_moment" };
  }
  if (fraction !== undefined && /[1-9]/.test(fraction.slice(3))) {
    return { ok: false, reason: "sub_millisecond" };
  }

  return { ok: true, date: new Date(text) };
}

/**
 * Reads `from` and `to` (ISO 8601 with a zone; zeros after the third decimal are allowed) and
 * checks the order and that `to` is not in the future, as the database does (`from < to <= now`).
 */
export function parseRevokeWindow(from: string, to: string, now: Date): RevokeWindowResult {
  const start = parseMoment(from);

  if (!start.ok) {
    return start;
  }

  const end = parseMoment(to);

  if (!end.ok) {
    return end;
  }
  if (start.date.getTime() >= end.date.getTime()) {
    return { ok: false, reason: "not_ordered" };
  }
  if (end.date.getTime() > now.getTime()) {
    return { ok: false, reason: "future" };
  }

  return {
    ok: true,
    window: {
      from: start.date,
      to: end.date,
      fromIso: start.date.toISOString(),
      toIso: end.date.toISOString(),
    },
  };
}
