// Place rules that need no database (E1).

import { hasForbiddenCharacter, visibleLength } from "@/lib/text/forbidden-characters";

export const PLACE_NAME_MAX_LENGTH = 120;
export const PLACE_DESCRIPTION_MAX_LENGTH = 4000;
export const PLACE_ADDRESS_MAX_LENGTH = 200;
export const PLACE_ACCESS_MAX_LENGTH = 1000;
export const VISIT_RADIUS_MIN_M = 50;
export const VISIT_RADIUS_MAX_M = 2000;
export const VISIT_RADIUS_DEFAULT_M = 200;

// E1-S11 (R-14): whether the grounds of a place may be entered. `none` is the default.
export const ACCESS_RESTRICTIONS = ["none", "private", "fenced", "ruin"] as const;

export type AccessRestriction = (typeof ACCESS_RESTRICTIONS)[number];

export function isAccessRestriction(value: unknown): value is AccessRestriction {
  return ACCESS_RESTRICTIONS.some((item) => item === value);
}

// E6 (D-E6-11, [P] E6-P1 A): a place of worship, memory or a military area never takes part in an
// event with a special card. `none` is the default. Unlike `access_restriction` it is independent
// of whether the grounds may be entered.
export const EVENT_EXCLUSIONS = ["none", "worship", "memorial", "military"] as const;

export type EventExclusion = (typeof EVENT_EXCLUSIONS)[number];

export function isEventExclusion(value: unknown): value is EventExclusion {
  return EVENT_EXCLUSIONS.some((item) => item === value);
}

export type PlaceField =
  | "name"
  | "description"
  | "address"
  | "accessInfo"
  | "accessRestriction"
  | "eventExclusion"
  | "latitude"
  | "longitude"
  | "visitRadiusM";

export type PlaceInput = Readonly<{
  name: string;
  description: string;
  address: string;
  accessInfo: string;
  accessRestriction: AccessRestriction;
  /**
   * `undefined` means "the form or the file did not name it": a new place gets `none`, an
   * existing one keeps its value (D-E6-11 pkt 6). A stored place always has a value.
   */
  eventExclusion?: EventExclusion;
  latitude: number;
  longitude: number;
  visitRadiusM: number;
}>;

export type PlaceValidation =
  | Readonly<{ ok: true; value: PlaceInput }>
  | Readonly<{ ok: false; errors: readonly PlaceField[] }>;

// A text refused for a control, invisible or direction character (the shared rule of own
// collections; it also covers the NUL that PostgreSQL cannot store). The name is one line; the
// other texts may have line breaks and tabs. A text made only of invisible characters is refused.
function text(value: unknown, max: number, required: boolean, multiline = true): string | null {
  if (value === undefined && !required) {
    return "";
  }

  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.replace(/\r\n?/g, "\n").trim();

  if (
    normalized.length > max ||
    (required && normalized.length < 1) ||
    hasForbiddenCharacter(normalized, multiline, true) ||
    (normalized.length > 0 && visibleLength(normalized) === 0)
  ) {
    return null;
  }

  return normalized;
}

function coordinate(value: unknown, limit: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit
    ? value
    : null;
}

// Validates the whole place form. The radius is an integer from 50 m to 2 km
// and defaults to 200 m; coordinates are typed in by hand (no map yet).
export function validatePlaceInput(input: Record<string, unknown>): PlaceValidation {
  const errors: PlaceField[] = [];
  const name = text(input.name, PLACE_NAME_MAX_LENGTH, true, false);
  const description = text(input.description, PLACE_DESCRIPTION_MAX_LENGTH, false);
  const address = text(input.address, PLACE_ADDRESS_MAX_LENGTH, false);
  const accessInfo = text(input.accessInfo, PLACE_ACCESS_MAX_LENGTH, false);
  const restriction = input.accessRestriction === undefined ? "none" : input.accessRestriction;
  const latitude = coordinate(input.latitude, 90);
  const longitude = coordinate(input.longitude, 180);
  const radius = input.visitRadiusM === undefined ? VISIT_RADIUS_DEFAULT_M : input.visitRadiusM;

  if (name === null) errors.push("name");
  if (description === null) errors.push("description");
  if (address === null) errors.push("address");
  if (accessInfo === null) errors.push("accessInfo");
  if (!isAccessRestriction(restriction)) errors.push("accessRestriction");
  if (input.eventExclusion !== undefined && !isEventExclusion(input.eventExclusion)) {
    errors.push("eventExclusion");
  }
  if (latitude === null) errors.push("latitude");
  if (longitude === null) errors.push("longitude");

  const radiusOk =
    typeof radius === "number" &&
    Number.isInteger(radius) &&
    radius >= VISIT_RADIUS_MIN_M &&
    radius <= VISIT_RADIUS_MAX_M;

  if (!radiusOk) errors.push("visitRadiusM");

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      name: name as string,
      description: description as string,
      address: address as string,
      accessInfo: accessInfo as string,
      accessRestriction: restriction as AccessRestriction,
      ...(input.eventExclusion === undefined
        ? {}
        : { eventExclusion: input.eventExclusion as EventExclusion }),
      latitude: latitude as number,
      longitude: longitude as number,
      visitRadiusM: radius as number,
    },
  };
}
