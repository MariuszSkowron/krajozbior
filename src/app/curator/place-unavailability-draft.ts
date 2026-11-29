// The "Stan miejsca" part of the place form: what the curator typed and what is sent. The request
// carries the state fields only after a deliberate change (a key with `null` takes the state away,
// no key leaves it), so a plain edit of the description never touches a stored state, expired or not.

import {
  closedUntil,
  type StoredUnavailability,
} from "@/features/catalog/domain/place-availability";

export type UnavailabilityDraft = Readonly<{
  /** The switch "Miejsce jest tymczasowo niedostępne". */
  on: boolean;
  until: string;
  reason: string;
  message: string;
  /** The curator changed the switch or a field since the form was opened. */
  touched: boolean;
}>;

/** The form opens with the stored state when it lasts today; an expired or empty state is blank. */
export function initialDraft(stored: StoredUnavailability, today: string): UnavailabilityDraft {
  const active = closedUntil(stored.until, today) !== null;

  return {
    on: active,
    until: active ? (stored.until ?? "") : "",
    reason: active ? (stored.reason ?? "") : "",
    message: active ? (stored.message ?? "") : "",
    touched: false,
  };
}

/**
 * The state fields of the save request. Nothing untouched is sent. A switched-off state is taken
 * away only when it lasted at the opening of the form: an expired state stays as stored.
 */
export function draftBody(
  draft: UnavailabilityDraft,
  wasActive: boolean,
): Readonly<Record<string, string | null>> {
  if (!draft.touched) {
    return {};
  }

  if (draft.on) {
    return {
      unavailableUntil: draft.until,
      unavailableReason: draft.reason,
      unavailableMessage: draft.message,
    };
  }

  return wasActive
    ? { unavailableUntil: null, unavailableReason: null, unavailableMessage: null }
    : {};
}

/** The whole body of the request that takes the state away at once ("Miejsce znów dostępne"). */
export const CLEAR_STATE_BODY = {
  unavailableUntil: null,
  unavailableReason: null,
  unavailableMessage: null,
} as const;

/** Said by a polite live region only when it changes: at the minimum and at the limit. */
export function counterAnnouncement(length: number, min: number, max: number): string {
  if (length >= max) {
    return `Osiągnięto limit ${max} znaków.`;
  }

  return length >= min ? "Komunikat ma wystarczającą długość." : "";
}
