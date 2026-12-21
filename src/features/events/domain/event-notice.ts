import type { EventExclusion } from "@/features/catalog/domain/place";

import { coversDaytime, coversNight, eventPhase, type EventWindow } from "./event-window";
import { EVENT_TIME_ZONE } from "./limits";
import { toWarsawWallTime } from "./polish-time";

// What a visitor reads about an event on the collection page, the place page and the home page
// (E6-2, spec E6 sections 2 (E6-S5) and 5.4). Pure functions: the texts, the choice of the
// sentences and the time in Polish time. Only public fields of an event come in.

/** The label of the bar, in its own line above the name (E6-S1, owner 2026-12-05). */
export const EVENT_BAR_LABEL = "Wydarzenie z kartą specjalną";
/** The label while `EVENTS_ANNOUNCE_ENABLED` is off: it promises no card (review E6-2). */
export const EVENT_BAR_LABEL_NO_CARD = "Wydarzenie";
export const EVENT_CANCELLED_LABEL = "Wydarzenie odwołane";
/** Said only while `EVENTS_ANNOUNCE_ENABLED` is on (E6-Q15). */
export const EVENT_CARD_SENTENCE = "Wizyta na miejscu w tym czasie daje kartę legendarną.";
/** One card per person and event (P-2, T-05): follows the sentence about the card. */
export const EVENT_ONE_CARD_SENTENCE = "Jedna karta na osobę.";
/** To the owner of the card of the event, instead of the sentences about the card (P-2, T-03). */
export const EVENT_HELD_SENTENCE = "Masz już kartę z tego wydarzenia.";
/** The link after `EVENT_HELD_SENTENCE` (T-03). */
export const EVENT_HELD_LINK_LABEL = "Zobacz kartę";
/** No place of the collection gives the card today (T-04). */
export const EVENT_NO_CARD_PLACE_SENTENCE = "Dziś żadne miejsce tej kolekcji nie daje karty.";
/** The mark on the tile of a place that gives the card of the leading event (T-08). */
export const EVENT_PLACE_CARD_MARK = "Daje kartę";

/**
 * Only some places of the collection give the card (T-01 for the leading event, T-02 for another
 * announced one): the number says how many, the leading bar also points at the marked tiles.
 */
export function eventCardPlacesSentence(count: number, total: number, leading: boolean): string {
  if (count === 1) {
    return leading
      ? "Kartę legendarną daje tylko jedno miejsce tej kolekcji, oznaczone niżej."
      : "Kartę legendarną daje tylko jedno miejsce tej kolekcji.";
  }

  return leading
    ? `Kartę legendarną dają tylko oznaczone niżej miejsca: ${count} z ${total}.`
    : `Kartę legendarną dają tylko wybrane miejsca tej kolekcji: ${count} z ${total}.`;
}

/** For a window that covers both night and day hours; follows the night sentence. */
export const EVENT_DAYLIGHT_SENTENCE = "Kartę dostaniesz też za dnia, w godzinach wydarzenia.";
/** The constant safety sentence of an event whose window touches 22:00-06:00 (E6-Q16). */
export const EVENT_NIGHT_SENTENCE =
  "Wydarzenie obejmuje godziny nocne. Odwiedzaj tylko miejsca otwarte dla zwiedzających i nie wchodź na teren zamknięty.";
/** A place of worship, memory or a military area, while an event of the collection runs (E6-P1 A). */
export const EVENT_PLACE_EXCLUDED_SENTENCE =
  "To miejsce nie bierze udziału w wydarzeniu z kartą specjalną.";
/** A place closed for a time (`unavailable_until`) while an event of its collection runs (D1a). */
export const EVENT_PLACE_CLOSED_SENTENCE = "To miejsce nie daje karty legendarnej.";
/** To a guest, from seven days before the start (E6-Q12). */
export const EVENT_GUEST_SIGNUP_SENTENCE =
  "Załóż konto przed wydarzeniem, żeby od razu potwierdzić wizytę.";
/** To a signed-in explorer on the home page (E6-Q12); no word that assumes the gender. */
export const EVENT_STAY_SIGNED_IN_SENTENCE =
  "Przed wydarzeniem zaloguj się ponownie: na miejscu nie poczekasz na kod z e-maila.";

export const HOME_EVENTS_HEADING = "Wydarzenia w Twoich kolekcjach";

/** The announcement shows events that run or start within seven days (E6-Q8 A). */
export const EVENT_ANNOUNCE_HORIZON_MS = 7 * 24 * 60 * 60 * 1000;

/** At most this many events are read for one collection or place, and for the home page. */
export const EVENT_BARS_LIMIT = 3;
export const HOME_EVENTS_LIMIT = 5;
/** A bar names the places that give the card when there are at most this many (T-22, PW-2). */
export const EVENT_CARD_PLACES_LISTED = 5;

/** The line with the names of the places that give the card (T-22); the names are links. */
export function cardPlacesLabel(count: number): string {
  return count === 1 ? "Miejsce z kartą:" : "Miejsca z kartą:";
}

/** What stands before the item of a Polish list: nothing, a comma, or "i" before the last one. */
export function listSeparator(index: number, length: number): string {
  if (index === 0) {
    return "";
  }

  return index === length - 1 ? " i " : ", ";
}

/** "A", "A i B", "A, B i C". */
export function joinPolish(items: readonly string[]): string {
  return items.map((item, index) => `${listSeparator(index, items.length)}${item}`).join("");
}

export type PublicEventStatus = "announced" | "cancelled";

/** The public fields of an event: nothing of the organization, the version or the scope rows. */
export type PublicEvent = Readonly<{
  id: string;
  name: string;
  startsAt: Date;
  endsAt: Date;
  status: PublicEventStatus;
}>;

/**
 * An event of the collection page (D-W11-1, D-W11-2). Only an announced event of a published
 * collection carries the description and `cardPlaceIds`: the places of the collection that give
 * its card (in the scope, still in the collection, not marked). A cancelled event carries neither
 * (it gives no card and shows no description).
 */
export type CollectionEvent = PublicEvent &
  Readonly<{
    scope: "all_places" | "selected_places" | null;
    description: string | null;
    cardPlaceIds: readonly string[] | null;
  }>;

/** A place of the collection page as the card marks need it. */
export type CardPlace = Readonly<{
  id: string;
  name: string;
  /** The last day of the closure ("YYYY-MM-DD", Polish day) when the place is closed today. */
  closedUntil: string | null;
}>;

export type EventAudience = "guest" | "signed_in" | "unknown";

export type EventNoticeContext = Readonly<{
  now: Date;
  /** `EVENTS_ANNOUNCE_ENABLED`: the sentences about the card are said only when it is on. */
  announceEnabled: boolean;
  audience: EventAudience;
}>;

export type EventBarModel = Readonly<{
  id: string;
  label: string;
  name: string;
  when: string;
  /** The text of the curator under the name and the time (P-4); only an announced event has it. */
  description: string | null;
  /** Own sentences, in the order they are shown. */
  lines: readonly string[];
  /**
   * The explorer has the card of this event: the first line is `EVENT_HELD_SENTENCE` and the page
   * adds the link `EVENT_HELD_LINK_LABEL` after it (D-W11-6).
   */
  held: boolean;
  cancelled: boolean;
  /**
   * The places that give the card, named in a line right after the first sentence (T-22, PW-2):
   * only when 1 to `EVENT_CARD_PLACES_LISTED` of them are a part of the collection.
   */
  cardPlaces: readonly PlaceName[] | null;
}>;

/** A place that gives the card, as a bar names it; the page links it with `placeHref`. */
export type PlaceName = Readonly<{ id: string; name: string }>;

/**
 * How many places of the collection give the card of an event: `matching` of `total`. `leading`
 * is the first announced event of the page (D-W11-3): only its bar points at the marked tiles.
 * `places` are the matching ones in the order of the page, when the bar may name them.
 */
type CardPlaceCount = Readonly<{
  matching: number;
  total: number;
  leading: boolean;
  places?: readonly PlaceName[];
}>;

type BarOptions = Readonly<{
  description?: string | null;
  held?: boolean;
  /** Absent on the place page and when the places are unknown: the plain sentence about a visit. */
  count?: CardPlaceCount | null;
}>;

const dayFormat = (withYear: boolean) =>
  new Intl.DateTimeFormat("pl-PL", {
    timeZone: EVENT_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" as const } : {}),
  });

const shortDayFormat = (withYear: boolean) =>
  new Intl.DateTimeFormat("pl-PL", {
    timeZone: EVENT_TIME_ZONE,
    day: "numeric",
    month: "long",
    ...(withYear ? { year: "numeric" as const } : {}),
  });

const timeFormat = new Intl.DateTimeFormat("pl-PL", {
  timeZone: EVENT_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/**
 * "sobota, 12 grudnia, 10:00–18:00" on one Polish day, "12 grudnia, 22:00 – 13 grudnia, 06:00"
 * over midnight. The year is added when the start is not in the current year (Polish clock).
 */
export function formatEventWhen(window: EventWindow, now: Date): string {
  const start = toWarsawWallTime(window.startsAt);
  const end = toWarsawWallTime(window.endsAt);
  const withYear = start.year !== toWarsawWallTime(now).year;
  const sameDay = start.year === end.year && start.month === end.month && start.day === end.day;

  if (sameDay) {
    return `${dayFormat(withYear).format(window.startsAt)}, ${timeFormat.format(window.startsAt)}–${timeFormat.format(window.endsAt)}`;
  }

  const endWithYear = end.year !== toWarsawWallTime(now).year;
  const from = `${shortDayFormat(withYear).format(window.startsAt)}, ${timeFormat.format(window.startsAt)}`;
  const to = `${shortDayFormat(endWithYear).format(window.endsAt)}, ${timeFormat.format(window.endsAt)}`;

  return `${from} – ${to}`;
}

/** A window that has not ended and starts at most seven days from now (running ones included). */
export function isInAnnounceHorizon(window: EventWindow, now: Date): boolean {
  return (
    eventPhase(window, now) !== "ended" &&
    window.startsAt.getTime() <= now.getTime() + EVENT_ANNOUNCE_HORIZON_MS
  );
}

/** The bar of one event, or `null` once the event is over (an ended event is not shown). */
export function eventBarModel(
  event: PublicEvent,
  context: EventNoticeContext,
  options: BarOptions = {},
): EventBarModel | null {
  const phase = eventPhase(event, context.now);

  if (phase === "ended") {
    return null;
  }

  const base = {
    id: event.id,
    name: event.name,
    when: formatEventWhen(event, context.now),
  };

  if (event.status === "cancelled") {
    return {
      ...base,
      label: EVENT_CANCELLED_LABEL,
      description: null,
      lines: [],
      held: false,
      cancelled: true,
      cardPlaces: null,
    };
  }

  const lines: string[] = [];
  let cardPlaces: readonly PlaceName[] | null = null;
  const night = coversNight(event);
  // The sentences about the card (and the state of its owner) are said only with the switch on.
  const held = context.announceEnabled && options.held === true;
  const count = options.count ?? null;

  if (held) {
    lines.push(EVENT_HELD_SENTENCE);
  } else if (context.announceEnabled) {
    if (count !== null && count.matching === 0) {
      lines.push(EVENT_NO_CARD_PLACE_SENTENCE);
    } else {
      const some = count !== null && count.matching < count.total;

      lines.push(
        count === null || !some
          ? EVENT_CARD_SENTENCE
          : eventCardPlacesSentence(count.matching, count.total, count.leading),
        EVENT_ONE_CARD_SENTENCE,
      );

      if (some && count.matching <= EVENT_CARD_PLACES_LISTED && count.places !== undefined) {
        cardPlaces = count.places;
      }
    }
  }

  if (night) {
    lines.push(EVENT_NIGHT_SENTENCE);
  }

  // "Też za dnia" refers to the night sentence, so it stands after it (N1); not for the owner
  // of the card, not without a card sentence.
  if (
    night &&
    coversDaytime(event) &&
    context.announceEnabled &&
    !held &&
    !(count !== null && count.matching === 0)
  ) {
    lines.push(EVENT_DAYLIGHT_SENTENCE);
  }

  if (
    context.audience === "guest" &&
    isInAnnounceHorizon(event, context.now) &&
    phase === "upcoming"
  ) {
    lines.push(EVENT_GUEST_SIGNUP_SENTENCE);
  }

  return {
    ...base,
    label: context.announceEnabled ? EVENT_BAR_LABEL : EVENT_BAR_LABEL_NO_CARD,
    description: options.description ?? null,
    lines,
    held,
    cancelled: false,
    cardPlaces,
  };
}

/** "YYYY-MM-DD" of an instant on the Polish clock. */
function warsawDayOf(instant: Date): string {
  const wall = toWarsawWallTime(instant);

  return `${wall.year}-${String(wall.month).padStart(2, "0")}-${String(wall.day).padStart(2, "0")}`;
}

/**
 * Whether a place gives the card of an announced event that runs or has not started (D1a): not
 * while the place is closed today and the event runs, and not when the closure lasts to the day
 * of the start or later. `closedUntil` is the last day of a closure that lasts today. Shared by
 * the place page and the collection page, so the two cannot drift apart.
 */
export function givesCardDuring(
  event: EventWindow,
  closedUntil: string | null,
  now: Date,
): boolean {
  if (closedUntil === null) {
    return true;
  }

  const phase = eventPhase(event, now);

  if (phase === "running") {
    return false;
  }

  return phase === "upcoming" ? closedUntil < warsawDayOf(event.startsAt) : true;
}

export type PlaceEvent = PublicEvent & Readonly<{ includesPlace: boolean }>;

export type PlaceEventNotice =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "excluded"; sentence: string }>
  | Readonly<{ kind: "bars"; bars: readonly EventBarModel[] }>;

/**
 * What the place page says about events (E6-S5, E6-P1 A). A marked place never has a bar with a
 * card; while an announced event of its collection runs, it says so (only with the card switch
 * on, since the sentence is about the card). A place closed today (`closed`) is the same while an
 * event runs, with its own sentence (owner D1a: the function gives no card for it). The same
 * sentence stands on a bar-less place whose closure reaches the start of an announced event, so
 * the promise of a card is never made for it. An unmarked place that is open (or reopens before
 * the start) shows the events whose scope includes it.
 */
export function placeEventNotice(
  place: Readonly<{
    exclusion: EventExclusion;
    /** The last day of the closure ("YYYY-MM-DD", Polish day) when the place is closed today. */
    closedUntil?: string | null;
    events: readonly PlaceEvent[];
    /** Ids of the events whose card the signed-in explorer has (P-2): their bar says so. */
    held?: ReadonlySet<string>;
  }>,
  context: EventNoticeContext,
): PlaceEventNotice {
  const marked = place.exclusion !== "none";
  const closedUntil = place.closedUntil ?? null;

  if (marked || closedUntil !== null) {
    const announced = place.events.filter((event) => event.status === "announced");
    const running = announced.some((event) => eventPhase(event, context.now) === "running");
    const closedAtStart = announced.some(
      (event) =>
        eventPhase(event, context.now) === "upcoming" &&
        !givesCardDuring(event, closedUntil, context.now),
    );

    if (marked) {
      return running && context.announceEnabled
        ? { kind: "excluded", sentence: EVENT_PLACE_EXCLUDED_SENTENCE }
        : { kind: "none" };
    }

    if ((running || closedAtStart) && context.announceEnabled) {
      return { kind: "excluded", sentence: EVENT_PLACE_CLOSED_SENTENCE };
    }

    if (running) {
      return { kind: "none" };
    }
  }

  const bars = place.events
    .filter((event) => event.includesPlace)
    .map((event) => eventBarModel(event, context, { held: place.held?.has(event.id) === true }))
    .filter((bar): bar is EventBarModel => bar !== null)
    .slice(0, EVENT_BARS_LIMIT);

  return bars.length === 0 ? { kind: "none" } : { kind: "bars", bars };
}

/** The announced events of a collection page that have not ended, in the order of the page. */
function liveAnnounced(events: readonly CollectionEvent[], now: Date): readonly CollectionEvent[] {
  return events.filter(
    (event) => event.status === "announced" && eventPhase(event, now) !== "ended",
  );
}

/** The places of the page that give the card of the event (D-W11-2, R4), in the order of the page. */
function cardPlacesOf(
  event: CollectionEvent,
  places: readonly CardPlace[],
  now: Date,
): readonly CardPlace[] | null {
  if (event.cardPlaceIds === null) {
    return null;
  }

  const inScope = new Set(event.cardPlaceIds);

  return places.filter(
    (place) => inScope.has(place.id) && givesCardDuring(event, place.closedUntil, now),
  );
}

/**
 * The bars of a collection page. `places` are all the places the page lists (M); `held` are the
 * events whose card the signed-in explorer has. A bar says how many places give the card when only
 * some do (R2, Q1): with any scope, and also when no place does.
 */
export function collectionEventBars(
  events: readonly CollectionEvent[],
  context: EventNoticeContext,
  extra: Readonly<{ held?: ReadonlySet<string>; places?: readonly CardPlace[] }> = {},
): readonly EventBarModel[] {
  const leading = liveAnnounced(events, context.now)[0];
  const places = extra.places ?? null;

  return events
    .map((event) => {
      const matching = places === null ? null : cardPlacesOf(event, places, context.now);

      return eventBarModel(event, context, {
        description: event.status === "announced" ? event.description : null,
        held: extra.held?.has(event.id) === true,
        count:
          places === null || matching === null
            ? null
            : {
                matching: matching.length,
                total: places.length,
                leading: event === leading,
                places: matching.map(({ id, name }) => ({ id, name })),
              },
      });
    })
    .filter((bar): bar is EventBarModel => bar !== null)
    .slice(0, EVENT_BARS_LIMIT);
}

/**
 * The places whose tile says "Daje kartę" (P-1, D-W11-3): those that give the card of the leading
 * event, and only when that is a part of the page (N < M, with any scope) and the explorer does
 * not hold that card yet. Empty with the card switch off.
 */
export function collectionCardPlaceIds(
  events: readonly CollectionEvent[],
  places: readonly CardPlace[],
  context: EventNoticeContext,
  held: ReadonlySet<string> = new Set(),
): ReadonlySet<string> {
  const leading = liveAnnounced(events, context.now)[0];

  if (!context.announceEnabled || leading === undefined || held.has(leading.id)) {
    return new Set();
  }

  const matching = cardPlacesOf(leading, places, context.now);

  return matching === null || matching.length === 0 || matching.length >= places.length
    ? new Set()
    : new Set(matching.map((place) => place.id));
}

export type HomeEventItem = Readonly<{
  id: string;
  label: string;
  name: string;
  when: string;
  collectionSlug: string;
  collectionTitle: string;
  /** The event has not started yet: only then the home page invites to sign in again. */
  upcoming: boolean;
}>;

export type HomeEvent = PublicEvent & Readonly<{ collectionSlug: string; collectionTitle: string }>;

/** The announcement on the home page: announced events that run or start within seven days. */
export function homeEventItems(
  events: readonly HomeEvent[],
  now: Date,
  announceEnabled: boolean,
): readonly HomeEventItem[] {
  return events
    .filter((event) => event.status === "announced" && isInAnnounceHorizon(event, now))
    .slice(0, HOME_EVENTS_LIMIT)
    .map((event) => ({
      id: event.id,
      label: announceEnabled ? EVENT_BAR_LABEL : EVENT_BAR_LABEL_NO_CARD,
      upcoming: eventPhase(event, now) === "upcoming",
      name: event.name,
      when: formatEventWhen(event, now),
      collectionSlug: event.collectionSlug,
      collectionTitle: event.collectionTitle,
    }));
}
