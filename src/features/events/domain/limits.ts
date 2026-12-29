import { MAX_PLACES_PER_COLLECTION } from "@/features/catalog/domain/limits";

// Frozen rules of an event with a legendary card (spec E6, E6-Q6, E6-Q7, D-E6-6).
// The database repeats them in triggers (E6-1a) and in record_on_site_visit() (E6-3).

/**
 * The scope "selected places" of one event has at most as many places as a collection (D-E6-12).
 * The trigger `collection_event_places_scope_check` holds the same number (500).
 */
export const MAX_EVENT_PLACES = MAX_PLACES_PER_COLLECTION;

/**
 * Largest body of `PUT .../events/{id}/places` (D-E6-12): 500 identifiers are about 20 KB of JSON,
 * more than the 16 KiB of the other curator routes. Only this route has the larger limit.
 */
export const EVENT_PLACES_BODY_MAX_BYTES = 32 * 1024;

/**
 * The public reading shows at most this many cancelled events next to the announced ones (D-W11-10):
 * the nearest one. Announced events always come first, so no number of cancelled events can push
 * an announced event out of a bar list.
 */
export const CANCELLED_BARS_LIMIT = 1;

/** Events are given and shown in Polish time (E6-Q6). */
export const EVENT_TIME_ZONE = "Europe/Warsaw";

export const EVENT_MIN_DURATION_MS = 60 * 60 * 1000;
export const EVENT_MAX_DURATION_MS = 14 * 24 * 60 * 60 * 1000;

/** A new event may be announced at most one year ahead (E6-Q7). */
export const EVENT_MAX_YEARS_AHEAD = 1;

/** Night hours in Polish time: from 22:00 to 06:00 the next morning (E6-Q16). */
export const EVENT_NIGHT_START_HOUR = 22;
export const EVENT_NIGHT_END_HOUR = 6;

/** D-E6-6: 250 km/h expressed in metres per second. The database holds the same constant. */
export const MAX_TRAVEL_SPEED_MPS = 69.44;

/**
 * E6-Q2 A, D-E6-6: the most legendary cards one person gets in a Polish day. The visit gives all
 * the cards of the visit or none of them. `grant_event_cards()` holds a frozen copy of this value;
 * an integration test compares the two.
 */
export const MAX_CARDS_PER_DAY = 10;
