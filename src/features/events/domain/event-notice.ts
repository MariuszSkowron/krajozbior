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
/** For a window that covers both night and day hours; follows the sentence about the card. */
export const EVENT_DAYLIGHT_SENTENCE = "Kartę dostaniesz za wizytę o dowolnej porze w tym czasie.";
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
  "Zaloguj się ponownie w tygodniu przed wydarzeniem, a wizytę potwierdzisz bez czekania na kod.";

export const HOME_EVENTS_HEADING = "Wydarzenia w Twoich kolekcjach";

/** The announcement shows events that run or start within seven days (E6-Q8 A). */
export const EVENT_ANNOUNCE_HORIZON_MS = 7 * 24 * 60 * 60 * 1000;

/** At most this many events are read for one collection or place, and for the home page. */
export const EVENT_BARS_LIMIT = 3;
export const HOME_EVENTS_LIMIT = 5;

export type PublicEventStatus = "announced" | "cancelled";

/** The public fields of an event: nothing of the organization, the version or the scope rows. */
export type PublicEvent = Readonly<{
  id: string;
  name: string;
  startsAt: Date;
  endsAt: Date;
  status: PublicEventStatus;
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
  /** Own sentences, in the order they are shown. */
  lines: readonly string[];
  cancelled: boolean;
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
    return { ...base, label: EVENT_CANCELLED_LABEL, lines: [], cancelled: true };
  }

  const lines: string[] = [];
  const night = coversNight(event);

  if (context.announceEnabled) {
    lines.push(EVENT_CARD_SENTENCE);

    if (night && coversDaytime(event)) {
      lines.push(EVENT_DAYLIGHT_SENTENCE);
    }
  }

  if (night) {
    lines.push(EVENT_NIGHT_SENTENCE);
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
    lines,
    cancelled: false,
  };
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
  }>,
  context: EventNoticeContext,
): PlaceEventNotice {
  const marked = place.exclusion !== "none";
  const closedUntil = place.closedUntil ?? null;

  if (marked || closedUntil !== null) {
    const announced = place.events.filter((event) => event.status === "announced");
    const running = announced.some((event) => eventPhase(event, context.now) === "running");
    const closedAtStart = announced.some((event) => {
      if (eventPhase(event, context.now) !== "upcoming") {
        return false;
      }

      const start = toWarsawWallTime(event.startsAt);
      const startDay = `${start.year}-${String(start.month).padStart(2, "0")}-${String(start.day).padStart(2, "0")}`;

      return closedUntil !== null && closedUntil >= startDay;
    });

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
    .map((event) => eventBarModel(event, context))
    .filter((bar): bar is EventBarModel => bar !== null)
    .slice(0, EVENT_BARS_LIMIT);

  return bars.length === 0 ? { kind: "none" } : { kind: "bars", bars };
}

/** The bars of a collection page. */
export function collectionEventBars(
  events: readonly PublicEvent[],
  context: EventNoticeContext,
): readonly EventBarModel[] {
  return events
    .map((event) => eventBarModel(event, context))
    .filter((bar): bar is EventBarModel => bar !== null)
    .slice(0, EVENT_BARS_LIMIT);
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
