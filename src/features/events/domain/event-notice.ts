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

/** The bar of an event on the page of a place outside its scope (T-23, PW-1). */
export const EVENT_PLACE_NOT_GIVING_SENTENCE = "To miejsce nie daje karty.";
/** Before and after the title of the collection, which is a link (T-24, more than five places). */
export const EVENT_CARD_PLACES_IN_COLLECTION = {
  before: "Miejsca z kartą znajdziesz w kolekcji ",
  after: ".",
} as const;
/** After a visit that gave no card while an event runs (T-25) and its link (T-26). */
export function eventNoCardLine(eventName: string): string {
  return `To miejsce nie daje karty z wydarzenia ${eventName}.`;
}
export const EVENT_NO_CARD_LINK_LABEL = "Miejsca z kartą";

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
/** To a guest while the event runs: "before the event" is too late then. */
export const EVENT_GUEST_SIGNUP_RUNNING_SENTENCE = "Załóż konto, żeby od razu potwierdzić wizytę.";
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
  /**
   * More than `EVENT_CARD_PLACES_LISTED` places give the card: the bar of a place outside the
   * scope sends to the collection (T-24, PW-1). `null` everywhere else.
   */
  collection: Readonly<{ slug: string; title: string }> | null;
  /** The collection the names of `cardPlaces` are links in (the bar of a place outside the scope). */
  linkSlug: string | null;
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
      collection: null,
      linkSlug: null,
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

  if (context.audience === "guest" && isInAnnounceHorizon(event, context.now)) {
    lines.push(
      phase === "upcoming" ? EVENT_GUEST_SIGNUP_SENTENCE : EVENT_GUEST_SIGNUP_RUNNING_SENTENCE,
    );
  }

  return {
    ...base,
    label: context.announceEnabled ? EVENT_BAR_LABEL : EVENT_BAR_LABEL_NO_CARD,
    description: options.description ?? null,
    lines,
    held,
    cancelled: false,
    cardPlaces,
    collection: null,
    linkSlug: null,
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

/**
 * An announced event whose card the place does not give (outside the scope, or marked), with the
 * places of its collection that do (PW-1, D-K5-4); `closedUntil` is as on the collection page.
 */
export type OtherPlaceEvent = PublicEvent &
  Readonly<{
    collectionSlug: string;
    collectionTitle: string;
    cardPlaces: readonly CardPlace[];
  }>;

/** A running event whose card the place does not give: the line after a visit says so (T-25). */
export type NoCardEvent = Readonly<{ eventName: string; collectionSlug: string }>;

/**
 * What a marked place says under its sentence while an event runs (R14): the owner of the card
 * is told so (R13), the others where the card is given (T-22 or T-24, as in `EventBarModel`).
 */
export type ExcludedFollowUp = Readonly<{
  /** The event the lines are about: the page asks whether the explorer holds its card. */
  eventId: string;
  held: boolean;
  cardPlaces: readonly PlaceName[] | null;
  collection: Readonly<{ slug: string; title: string }> | null;
  linkSlug: string;
}>;

export type PlaceEventNotice =
  | Readonly<{ kind: "none" }>
  | Readonly<{
      kind: "excluded";
      sentence: string;
      followUp: ExcludedFollowUp | null;
      noCard: NoCardEvent | null;
    }>
  | Readonly<{
      kind: "bars";
      bars: readonly EventBarModel[];
      noCard: NoCardEvent | null;
    }>;

/** The places of an event that give its card now (closures counted, as on the collection page). */
function givingPlaces(event: OtherPlaceEvent, now: Date): readonly CardPlace[] {
  return event.cardPlaces.filter((place) => givesCardDuring(event, place.closedUntil, now));
}

/**
 * The bar of an announced event whose card the place does not give (R10, T-23): no sentence about
 * a card, "one card", the night or signing up (it is no promise of a card), only where it is
 * given: up to five names (T-22), a link to the collection (T-24), or T-04 when no place gives it
 * today. The explorer who holds the card is told so instead (R13, T-03).
 */
function otherEventBar(
  event: OtherPlaceEvent,
  context: EventNoticeContext,
  held: boolean,
): EventBarModel | null {
  if (
    !context.announceEnabled ||
    event.status !== "announced" ||
    eventPhase(event, context.now) === "ended"
  ) {
    return null;
  }

  return {
    id: event.id,
    label: EVENT_BAR_LABEL,
    name: event.name,
    when: formatEventWhen(event, context.now),
    description: null,
    lines: [
      held
        ? EVENT_HELD_SENTENCE
        : givingPlaces(event, context.now).length === 0
          ? EVENT_NO_CARD_PLACE_SENTENCE
          : EVENT_PLACE_NOT_GIVING_SENTENCE,
    ],
    held,
    cancelled: false,
    ...whereIsTheCard(event, context.now, held),
    linkSlug: event.collectionSlug,
  };
}

/**
 * Where the card of the event is given, for someone who has not got it: the names of up to five
 * places (T-22) or the collection when there are more (T-24). The owner gets neither (R13).
 */
function whereIsTheCard(
  event: OtherPlaceEvent,
  now: Date,
  held: boolean,
): Pick<EventBarModel, "cardPlaces" | "collection"> {
  const giving = givingPlaces(event, now);

  if (held || giving.length === 0) {
    return { cardPlaces: null, collection: null };
  }

  return giving.length <= EVENT_CARD_PLACES_LISTED
    ? { cardPlaces: giving.map(({ id, name }) => ({ id, name })), collection: null }
    : {
        cardPlaces: null,
        collection: { slug: event.collectionSlug, title: event.collectionTitle },
      };
}

/**
 * The first running event among `candidates` that the explorer does not hold and whose card some
 * place gives today: after a visit that gave no card the page says where the card is (R11). An
 * event with no giving place would send to a collection where nothing gives it (review, finding 2).
 */
function runningNoCard(
  candidates: readonly OtherPlaceEvent[],
  held: ReadonlySet<string>,
  context: EventNoticeContext,
): NoCardEvent | null {
  const event = candidates.find(
    (candidate) =>
      candidate.status === "announced" &&
      eventPhase(candidate, context.now) === "running" &&
      !held.has(candidate.id) &&
      givingPlaces(candidate, context.now).length > 0,
  );

  return event === undefined
    ? null
    : { eventName: event.name, collectionSlug: event.collectionSlug };
}

/** What a marked place adds under its sentence (R14), from the first running event with a giving place. */
function excludedFollowUp(
  others: readonly OtherPlaceEvent[],
  held: ReadonlySet<string>,
  context: EventNoticeContext,
): ExcludedFollowUp | null {
  const event = others.find(
    (candidate) =>
      candidate.status === "announced" &&
      eventPhase(candidate, context.now) === "running" &&
      givingPlaces(candidate, context.now).length > 0,
  );

  if (event === undefined) {
    return null;
  }

  const isHeld = held.has(event.id);

  return {
    eventId: event.id,
    held: isHeld,
    ...whereIsTheCard(event, context.now, isHeld),
    linkSlug: event.collectionSlug,
  };
}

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
    /** The events whose card the place does not give (PW-1); absent when they were not read. */
    others?: readonly OtherPlaceEvent[];
    /** Ids of the events whose card the signed-in explorer has (P-2): their bar says so. */
    held?: ReadonlySet<string>;
  }>,
  context: EventNoticeContext,
): PlaceEventNotice {
  const marked = place.exclusion !== "none";
  const closedUntil = place.closedUntil ?? null;
  const others = place.others ?? [];
  const held = place.held ?? new Set<string>();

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
        ? {
            kind: "excluded",
            sentence: EVENT_PLACE_EXCLUDED_SENTENCE,
            followUp: excludedFollowUp(others, held, context),
            noCard: runningNoCard(others, held, context),
          }
        : { kind: "none" };
    }

    // A closed place is the reason there is no card, not the scope: no line about it after a visit.
    if ((running || closedAtStart) && context.announceEnabled) {
      return {
        kind: "excluded",
        sentence: EVENT_PLACE_CLOSED_SENTENCE,
        followUp: null,
        noCard: null,
      };
    }

    if (running) {
      return { kind: "none" };
    }
  }

  // Announced events: first those that give the card here, then those that do not (R12).
  // A cancelled event stands under all of them.
  const ownBars = place.events
    .filter((event) => event.includesPlace)
    .map((event) => eventBarModel(event, context, { held: held.has(event.id) }))
    .filter((bar): bar is EventBarModel => bar !== null);
  const otherBars = others
    .map((event) => ({ event, bar: otherEventBar(event, context, held.has(event.id)) }))
    .filter((item): item is { event: OtherPlaceEvent; bar: EventBarModel } => item.bar !== null);
  const bars = [
    ...ownBars.filter((bar) => !bar.cancelled),
    ...otherBars.map((item) => item.bar),
    ...ownBars.filter((bar) => bar.cancelled),
  ].slice(0, EVENT_BARS_LIMIT);
  const shownIds = new Set(bars.map((bar) => bar.id));

  return bars.length === 0
    ? { kind: "none" }
    : {
        kind: "bars",
        bars,
        noCard: runningNoCard(
          otherBars.filter((item) => shownIds.has(item.event.id)).map((item) => item.event),
          held,
          context,
        ),
      };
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
