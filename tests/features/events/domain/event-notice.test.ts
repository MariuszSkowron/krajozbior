import { describe, expect, it } from "vitest";

import {
  EVENT_ANNOUNCE_HORIZON_MS,
  EVENT_BARS_LIMIT,
  EVENT_BAR_LABEL,
  EVENT_BAR_LABEL_NO_CARD,
  EVENT_CANCELLED_LABEL,
  EVENT_CARD_SENTENCE,
  EVENT_DAYLIGHT_SENTENCE,
  EVENT_GUEST_SIGNUP_SENTENCE,
  EVENT_HELD_SENTENCE,
  EVENT_NIGHT_SENTENCE,
  EVENT_NO_CARD_PLACE_SENTENCE,
  EVENT_ONE_CARD_SENTENCE,
  EVENT_PLACE_CLOSED_SENTENCE,
  EVENT_PLACE_EXCLUDED_SENTENCE,
  EVENT_CARD_PLACES_LISTED,
  HOME_EVENTS_LIMIT,
  cardPlacesLabel,
  collectionCardPlaceIds,
  collectionEventBars,
  eventBarModel,
  formatEventWhen,
  givesCardDuring,
  homeEventItems,
  isInAnnounceHorizon,
  joinPolish,
  listSeparator,
  placeEventNotice,
  type CardPlace,
  type CollectionEvent,
  type EventNoticeContext,
  type PlaceEvent,
  type PublicEvent,
} from "@/features/events/domain/event-notice";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
// 2026-12-06 12:00 in Poland (winter, UTC+1).
const NOW = new Date("2026-12-06T11:00:00Z");

const at = (iso: string) => new Date(iso);

function event(startsAt: string, endsAt: string, extra: Partial<PublicEvent> = {}): PublicEvent {
  return {
    id: extra.id ?? "e1",
    name: "Noc Muzeów",
    startsAt: at(startsAt),
    endsAt: at(endsAt),
    status: "announced",
    ...extra,
  };
}

const context = (extra: Partial<EventNoticeContext> = {}): EventNoticeContext => ({
  now: NOW,
  announceEnabled: true,
  audience: "signed_in",
  ...extra,
});

// 10:00-18:00 Polish time on Saturday 12 December: by day only.
const DAY_EVENT = event("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z");
// 22:00 on the 12th to 06:00 on the 13th: only by night.
const NIGHT_EVENT = event("2026-12-12T21:00:00Z", "2026-12-13T05:00:00Z");
// 18:00 on the 12th to 02:00 on the 13th: both.
const MIXED_EVENT = event("2026-12-12T17:00:00Z", "2026-12-13T01:00:00Z");

describe("formatEventWhen", () => {
  it("gives the day and the hours on one Polish day", () => {
    expect(formatEventWhen(DAY_EVENT, NOW)).toBe("sobota, 12 grudnia, 10:00–18:00");
  });

  it("gives both days over midnight", () => {
    expect(formatEventWhen(NIGHT_EVENT, NOW)).toBe("12 grudnia, 22:00 – 13 grudnia, 06:00");
  });

  it("goes by the Polish day, not by the UTC day", () => {
    // 23:30 UTC on the 12th is 00:30 on the 13th in Poland.
    const lateNight = event("2026-12-12T23:30:00Z", "2026-12-13T02:00:00Z");

    expect(formatEventWhen(lateNight, NOW)).toBe("niedziela, 13 grudnia, 00:30–03:00");
  });

  it("adds the year when the start is not in the current year", () => {
    expect(formatEventWhen(DAY_EVENT, new Date("2025-12-06T11:00:00Z"))).toBe(
      "sobota, 12 grudnia 2026, 10:00–18:00",
    );
    expect(formatEventWhen(NIGHT_EVENT, new Date("2025-12-06T11:00:00Z"))).toBe(
      "12 grudnia 2026, 22:00 – 13 grudnia 2026, 06:00",
    );
  });

  it("adds the year of the end only when it differs from the current year", () => {
    const overNewYear = event("2026-12-31T21:00:00Z", "2027-01-01T05:00:00Z");

    expect(formatEventWhen(overNewYear, NOW)).toBe("31 grudnia, 22:00 – 1 stycznia 2027, 06:00");
  });
});

describe("isInAnnounceHorizon", () => {
  it("accepts a running event and one that starts within seven days", () => {
    expect(isInAnnounceHorizon(event("2026-12-06T10:00:00Z", "2026-12-06T12:00:00Z"), NOW)).toBe(
      true,
    );
    expect(
      isInAnnounceHorizon(
        event(
          new Date(NOW.getTime() + EVENT_ANNOUNCE_HORIZON_MS).toISOString(),
          new Date(NOW.getTime() + EVENT_ANNOUNCE_HORIZON_MS + 2 * HOUR).toISOString(),
        ),
        NOW,
      ),
    ).toBe(true);
  });

  it("refuses an event that starts later and one that has ended", () => {
    expect(
      isInAnnounceHorizon(
        event(
          new Date(NOW.getTime() + EVENT_ANNOUNCE_HORIZON_MS + 1).toISOString(),
          new Date(NOW.getTime() + 8 * DAY).toISOString(),
        ),
        NOW,
      ),
    ).toBe(false);
    expect(isInAnnounceHorizon(event("2026-12-06T08:00:00Z", "2026-12-06T11:00:00Z"), NOW)).toBe(
      false,
    );
  });
});

describe("eventBarModel", () => {
  it("names the event with the label, the time and the card sentence", () => {
    const bar = eventBarModel(DAY_EVENT, context());

    expect(bar).toEqual({
      id: "e1",
      label: EVENT_BAR_LABEL,
      name: "Noc Muzeów",
      when: "sobota, 12 grudnia, 10:00–18:00",
      description: null,
      lines: [EVENT_CARD_SENTENCE, EVENT_ONE_CARD_SENTENCE],
      held: false,
      cancelled: false,
      cardPlaces: null,
    });
  });

  it("leaves out every sentence about the card while the switch is off", () => {
    expect(eventBarModel(DAY_EVENT, context({ announceEnabled: false }))?.lines).toEqual([]);
    // The safety sentence at night stays: it is not about the card.
    expect(eventBarModel(NIGHT_EVENT, context({ announceEnabled: false }))?.lines).toEqual([
      EVENT_NIGHT_SENTENCE,
    ]);
    expect(eventBarModel(MIXED_EVENT, context({ announceEnabled: false }))?.lines).toEqual([
      EVENT_NIGHT_SENTENCE,
    ]);
  });

  it("adds the safety sentence for an event that touches the night", () => {
    expect(eventBarModel(NIGHT_EVENT, context())?.lines).toEqual([
      EVENT_CARD_SENTENCE,
      EVENT_ONE_CARD_SENTENCE,
      EVENT_NIGHT_SENTENCE,
    ]);
  });

  it("adds the daylight sentence when the night event also covers the day", () => {
    // After the night sentence it refers to ("też za dnia"), not right after "one card" (N1).
    expect(eventBarModel(MIXED_EVENT, context())?.lines).toEqual([
      EVENT_CARD_SENTENCE,
      EVENT_ONE_CARD_SENTENCE,
      EVENT_NIGHT_SENTENCE,
      EVENT_DAYLIGHT_SENTENCE,
    ]);
  });

  it("promises no card in the label while the switch is off", () => {
    expect(eventBarModel(DAY_EVENT, context({ announceEnabled: false }))?.label).toBe(
      EVENT_BAR_LABEL_NO_CARD,
    );
    expect(eventBarModel(DAY_EVENT, context())?.label).toBe(EVENT_BAR_LABEL);
  });

  it("says the safety sentence on the exact edge of the night", () => {
    // 21:59 -> 22:01 Polish time touches the night; 21:00 -> 22:00 does not.
    expect(
      eventBarModel(event("2026-12-12T20:59:00Z", "2026-12-12T21:01:00Z"), context())?.lines,
    ).toContain(EVENT_NIGHT_SENTENCE);
    expect(
      eventBarModel(event("2026-12-12T20:00:00Z", "2026-12-12T21:00:00Z"), context())?.lines,
    ).not.toContain(EVENT_NIGHT_SENTENCE);
  });

  it("invites a guest to sign up only before the start and within seven days", () => {
    const guest = context({ audience: "guest" });

    expect(eventBarModel(DAY_EVENT, guest)?.lines).toContain(EVENT_GUEST_SIGNUP_SENTENCE);
    // Running: no invitation to do it "before the event".
    expect(
      eventBarModel(event("2026-12-06T10:00:00Z", "2026-12-06T14:00:00Z"), guest)?.lines,
    ).not.toContain(EVENT_GUEST_SIGNUP_SENTENCE);
    // Further than seven days.
    expect(
      eventBarModel(event("2026-12-20T09:00:00Z", "2026-12-20T17:00:00Z"), guest)?.lines,
    ).not.toContain(EVENT_GUEST_SIGNUP_SENTENCE);
    // A signed-in explorer and an unknown audience get no invitation.
    expect(eventBarModel(DAY_EVENT, context())?.lines).not.toContain(EVENT_GUEST_SIGNUP_SENTENCE);
    expect(eventBarModel(DAY_EVENT, context({ audience: "unknown" }))?.lines).not.toContain(
      EVENT_GUEST_SIGNUP_SENTENCE,
    );
  });

  it("says a cancelled event is cancelled and adds nothing else", () => {
    const bar = eventBarModel(NIGHT_EVENT, context({ audience: "guest" }));
    const cancelled = eventBarModel({ ...NIGHT_EVENT, status: "cancelled" }, context());

    expect(bar?.cancelled).toBe(false);
    expect(cancelled).toMatchObject({
      label: EVENT_CANCELLED_LABEL,
      description: null,
      lines: [],
      held: false,
      cancelled: true,
    });
  });

  it("says the sentence of the owner of the card instead of the sentences about the card", () => {
    const bar = eventBarModel(MIXED_EVENT, context(), { held: true });

    expect(bar?.held).toBe(true);
    expect(bar?.lines).toEqual([EVENT_HELD_SENTENCE, EVENT_NIGHT_SENTENCE]);
    // The state of the owner is part of the promise of a card: nothing with the switch off.
    expect(
      eventBarModel(DAY_EVENT, context({ announceEnabled: false }), { held: true }),
    ).toMatchObject({ held: false, lines: [] });
  });

  it("gives the description of an announced event and never that of a cancelled one", () => {
    expect(
      eventBarModel(DAY_EVENT, context(), { description: "Spacer z latarnią" })?.description,
    ).toBe("Spacer z latarnią");
    expect(
      eventBarModel({ ...DAY_EVENT, status: "cancelled" }, context(), { description: "x" })
        ?.description,
    ).toBeNull();
  });

  it("says how many places give the card when only some do (T-01, T-02)", () => {
    const some = (matching: number, leading: boolean) =>
      eventBarModel(DAY_EVENT, context(), { count: { matching, total: 10, leading } })?.lines;

    expect(some(2, true)).toEqual([
      "Kartę legendarną dają tylko oznaczone niżej miejsca: 2 z 10.",
      EVENT_ONE_CARD_SENTENCE,
    ]);
    expect(some(1, true)).toEqual([
      "Kartę legendarną daje tylko jedno miejsce tej kolekcji, oznaczone niżej.",
      EVENT_ONE_CARD_SENTENCE,
    ]);
    expect(some(2, false)).toEqual([
      "Kartę legendarną dają tylko wybrane miejsca tej kolekcji: 2 z 10.",
      EVENT_ONE_CARD_SENTENCE,
    ]);
    expect(some(1, false)).toEqual([
      "Kartę legendarną daje tylko jedno miejsce tej kolekcji.",
      EVENT_ONE_CARD_SENTENCE,
    ]);
    // Every place gives it: the plain sentence about a visit, no number.
    expect(some(10, true)).toEqual([EVENT_CARD_SENTENCE, EVENT_ONE_CARD_SENTENCE]);
  });

  it("says that no place gives the card today, without the sentence about one card (T-04)", () => {
    expect(
      eventBarModel(MIXED_EVENT, context(), { count: { matching: 0, total: 10, leading: true } })
        ?.lines,
    ).toEqual([EVENT_NO_CARD_PLACE_SENTENCE, EVENT_NIGHT_SENTENCE]);
  });

  it("shows nothing once the event is over", () => {
    expect(eventBarModel(event("2026-12-06T08:00:00Z", "2026-12-06T11:00:00Z"), context())).toBe(
      null,
    );
  });
});

const collectionEvent = (
  startsAt: string,
  endsAt: string,
  extra: Partial<CollectionEvent> = {},
): CollectionEvent => ({
  ...event(startsAt, endsAt, extra),
  scope: "selected_places",
  description: null,
  cardPlaceIds: null,
  ...extra,
});

// Ten places of a collection; `p0`… `p9`, none closed.
const TEN_PLACES: CardPlace[] = Array.from({ length: 10 }, (_, index) => ({
  id: `p${index}`,
  name: `Miejsce ${index}`,
  closedUntil: null,
}));

describe("the Polish list of names (T-22)", () => {
  it("joins one, two and three names with a comma and an 'i' before the last one", () => {
    expect(joinPolish(["A"])).toBe("A");
    expect(joinPolish(["A", "B"])).toBe("A i B");
    expect(joinPolish(["A", "B", "C"])).toBe("A, B i C");
    expect(joinPolish([])).toBe("");
    expect(listSeparator(0, 3)).toBe("");
    expect(listSeparator(1, 3)).toBe(", ");
    expect(listSeparator(2, 3)).toBe(" i ");
  });

  it("says Miejsce for one place and Miejsca for more", () => {
    expect(cardPlacesLabel(1)).toBe("Miejsce z kartą:");
    expect(cardPlacesLabel(3)).toBe("Miejsca z kartą:");
  });
});

describe("collectionEventBars names the places that give the card (PW-2, R15, R16)", () => {
  const bar = (
    cardPlaceIds: string[],
    options: { scope?: CollectionEvent["scope"]; context?: Partial<EventNoticeContext> } = {},
    held?: ReadonlySet<string>,
  ) =>
    collectionEventBars(
      [
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          id: "a",
          cardPlaceIds,
          scope: options.scope ?? "selected_places",
        }),
      ],
      context(options.context),
      { places: TEN_PLACES, held },
    )[0];

  it("lists three places of ten in the order of the page", () => {
    expect(bar(["p7", "p2", "p5"])?.cardPlaces).toEqual([
      { id: "p2", name: "Miejsce 2" },
      { id: "p5", name: "Miejsce 5" },
      { id: "p7", name: "Miejsce 7" },
    ]);
  });

  it("lists one place, and at most the limit", () => {
    expect(bar(["p3"])?.cardPlaces).toEqual([{ id: "p3", name: "Miejsce 3" }]);
    expect(bar(["p0", "p1", "p2", "p3", "p4"])?.cardPlaces).toHaveLength(EVENT_CARD_PLACES_LISTED);
    expect(bar(["p0", "p1", "p2", "p3", "p4", "p5"])?.cardPlaces).toBeNull();
  });

  it("lists nothing when all, none, the owner, the switch off or the count is unknown", () => {
    expect(
      bar(
        TEN_PLACES.map((place) => place.id),
        { scope: "all_places" },
      )?.cardPlaces,
    ).toBeNull();
    expect(bar([])?.cardPlaces).toBeNull();
    expect(bar(["p1", "p2"], {}, new Set(["a"]))?.cardPlaces).toBeNull();
    expect(bar(["p1", "p2"], { context: { announceEnabled: false } })?.cardPlaces).toBeNull();

    const unknown = collectionEventBars(
      [collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", { cardPlaceIds: ["p1"] })],
      context(),
    );

    expect(unknown[0]?.cardPlaces).toBeNull();
  });

  it("names the places of an event that is not the leading one too (R16)", () => {
    const bars = collectionEventBars(
      [
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          id: "first",
          cardPlaceIds: ["p1"],
        }),
        collectionEvent("2026-12-19T09:00:00Z", "2026-12-19T17:00:00Z", {
          id: "second",
          cardPlaceIds: ["p3", "p4"],
        }),
      ],
      context(),
      { places: TEN_PLACES },
    );

    expect(bars[1]?.cardPlaces?.map((place) => place.name)).toEqual(["Miejsce 3", "Miejsce 4"]);
  });

  it("does not name a place whose closure takes the card", () => {
    const places: CardPlace[] = [
      { id: "p0", name: "A", closedUntil: "2026-12-12" },
      { id: "p1", name: "B", closedUntil: null },
      { id: "p2", name: "C", closedUntil: null },
    ];
    const bars = collectionEventBars(
      [
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          cardPlaceIds: ["p0", "p1"],
        }),
      ],
      context(),
      { places },
    );

    expect(bars[0]?.cardPlaces).toEqual([{ id: "p1", name: "B" }]);
  });
});

describe("collectionEventBars", () => {
  it("skips ended events and keeps at most the limit", () => {
    const events = [
      collectionEvent("2026-12-06T08:00:00Z", "2026-12-06T10:00:00Z", { id: "old" }),
      ...Array.from({ length: EVENT_BARS_LIMIT + 2 }, (_, index) =>
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", { id: `e${index}` }),
      ),
    ];

    const bars = collectionEventBars(events, context());

    expect(bars).toHaveLength(EVENT_BARS_LIMIT);
    expect(bars.map((bar) => bar.id)).not.toContain("old");
  });

  it("puts the description under the name of an announced event only", () => {
    const bars = collectionEventBars(
      [
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          id: "a",
          description: "Spacer z latarnią\nZbiórka przy bramie",
        }),
        collectionEvent("2026-12-13T09:00:00Z", "2026-12-13T17:00:00Z", {
          id: "c",
          status: "cancelled",
          description: "Ukryty",
        }),
      ],
      context(),
    );

    expect(bars.map((bar) => bar.description)).toEqual([
      "Spacer z latarnią\nZbiórka przy bramie",
      null,
    ]);
  });

  it("counts the places that give the card: some, one, none, all (Q1, any scope)", () => {
    const bars = (cardPlaceIds: string[], scope: CollectionEvent["scope"]) =>
      collectionEventBars(
        [
          collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
            cardPlaceIds,
            scope,
          }),
        ],
        context(),
        { places: TEN_PLACES },
      )[0]?.lines;

    expect(bars(["p1", "p2"], "selected_places")?.[0]).toBe(
      "Kartę legendarną dają tylko oznaczone niżej miejsca: 2 z 10.",
    );
    // "All places" with a marked place (it is not in `cardPlaceIds`): 9 of 10.
    expect(
      bars(
        TEN_PLACES.slice(1).map((place) => place.id),
        "all_places",
      )?.[0],
    ).toBe("Kartę legendarną dają tylko oznaczone niżej miejsca: 9 z 10.");
    expect(bars(["p3"], "selected_places")?.[0]).toBe(
      "Kartę legendarną daje tylko jedno miejsce tej kolekcji, oznaczone niżej.",
    );
    expect(bars([], "selected_places")).toEqual([EVENT_NO_CARD_PLACE_SENTENCE]);
    expect(
      bars(
        TEN_PLACES.map((place) => place.id),
        "all_places",
      ),
    ).toEqual([EVENT_CARD_SENTENCE, EVENT_ONE_CARD_SENTENCE]);
    expect(
      bars(
        TEN_PLACES.map((place) => place.id),
        "selected_places",
      ),
    ).toEqual([EVENT_CARD_SENTENCE, EVENT_ONE_CARD_SENTENCE]);
  });

  it("does not count a place whose closure takes the card, and counts one that reopens in time", () => {
    const places: CardPlace[] = [
      { id: "p0", name: "A", closedUntil: "2026-12-12" },
      { id: "p1", name: "B", closedUntil: "2026-12-11" },
      { id: "p2", name: "C", closedUntil: null },
    ];
    const lines = collectionEventBars(
      [
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          cardPlaceIds: ["p0", "p1", "p2"],
        }),
      ],
      context(),
      { places },
    )[0]?.lines;

    expect(lines?.[0]).toBe("Kartę legendarną dają tylko oznaczone niżej miejsca: 2 z 3.");
  });

  it("gives the second announced event the plain number and the leading one the pointer", () => {
    const bars = collectionEventBars(
      [
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          id: "first",
          cardPlaceIds: ["p1", "p2"],
        }),
        collectionEvent("2026-12-19T09:00:00Z", "2026-12-19T17:00:00Z", {
          id: "second",
          cardPlaceIds: ["p3", "p4", "p5"],
        }),
      ],
      context(),
      { places: TEN_PLACES },
    );

    expect(bars.map((bar) => bar.lines[0])).toEqual([
      "Kartę legendarną dają tylko oznaczone niżej miejsca: 2 z 10.",
      "Kartę legendarną dają tylko wybrane miejsca tej kolekcji: 3 z 10.",
    ]);
  });

  it("does not take a cancelled event for the leading one", () => {
    const bars = collectionEventBars(
      [
        collectionEvent("2026-12-11T09:00:00Z", "2026-12-11T17:00:00Z", {
          id: "c",
          status: "cancelled",
        }),
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          id: "a",
          cardPlaceIds: ["p1"],
        }),
      ],
      context(),
      { places: TEN_PLACES },
    );

    expect(bars[1]?.lines[0]).toBe(
      "Kartę legendarną daje tylko jedno miejsce tej kolekcji, oznaczone niżej.",
    );
  });

  it("says the sentence of the owner for the event whose card is held", () => {
    const bars = collectionEventBars(
      [
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          id: "a",
          cardPlaceIds: ["p1"],
        }),
        collectionEvent("2026-12-19T09:00:00Z", "2026-12-19T17:00:00Z", {
          id: "b",
          cardPlaceIds: ["p2", "p3"],
        }),
      ],
      context(),
      { places: TEN_PLACES, held: new Set(["a"]) },
    );

    expect(bars[0]).toMatchObject({ held: true, lines: [EVENT_HELD_SENTENCE] });
    expect(bars[1]?.held).toBe(false);
    expect(bars[1]?.lines).toContain(EVENT_ONE_CARD_SENTENCE);
  });

  it("says nothing about the card, the count or the owner with the switch off", () => {
    const bars = collectionEventBars(
      [
        collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
          description: "Opis",
          cardPlaceIds: ["p1"],
        }),
      ],
      context({ announceEnabled: false }),
      { places: TEN_PLACES, held: new Set(["e1"]) },
    );

    expect(bars[0]).toMatchObject({
      label: EVENT_BAR_LABEL_NO_CARD,
      description: "Opis",
      held: false,
      lines: [],
    });
  });
});

describe("givesCardDuring", () => {
  const upcoming = event("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z");
  const running = event("2026-12-06T10:00:00Z", "2026-12-06T14:00:00Z");

  it("gives the card to a place that is open", () => {
    expect(givesCardDuring(upcoming, null, NOW)).toBe(true);
    expect(givesCardDuring(running, null, NOW)).toBe(true);
  });

  it("refuses it while the event runs and the place is closed today", () => {
    expect(givesCardDuring(running, "2026-12-07", NOW)).toBe(false);
  });

  it("asks nothing of a place for an event that is over", () => {
    const over = event("2026-12-06T08:00:00Z", "2026-12-06T10:00:00Z");

    expect(givesCardDuring(over, "2026-12-20", NOW)).toBe(true);
  });

  it("refuses it before the start only when the closure reaches the day of the start", () => {
    expect(givesCardDuring(upcoming, "2026-12-12", NOW)).toBe(false);
    expect(givesCardDuring(upcoming, "2026-12-20", NOW)).toBe(false);
    expect(givesCardDuring(upcoming, "2026-12-11", NOW)).toBe(true);
  });
});

describe("collectionCardPlaceIds", () => {
  const leading = (cardPlaceIds: string[] | null, extra: Partial<CollectionEvent> = {}) =>
    collectionEvent("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", {
      id: "lead",
      cardPlaceIds,
      ...extra,
    });
  const ids = (set: ReadonlySet<string>) => [...set].sort();

  it("marks the places of the leading event when only some give the card", () => {
    expect(ids(collectionCardPlaceIds([leading(["p1", "p2"])], TEN_PLACES, context()))).toEqual([
      "p1",
      "p2",
    ]);
  });

  it("marks nothing when every place gives the card, none does or the list is unknown", () => {
    const all = TEN_PLACES.map((place) => place.id);

    expect(collectionCardPlaceIds([leading(all)], TEN_PLACES, context()).size).toBe(0);
    expect(collectionCardPlaceIds([leading([])], TEN_PLACES, context()).size).toBe(0);
    expect(collectionCardPlaceIds([leading(null)], TEN_PLACES, context()).size).toBe(0);
    expect(collectionCardPlaceIds([], TEN_PLACES, context()).size).toBe(0);
  });

  it("leaves out a place closed through the start and marks the rest (Q1)", () => {
    const places: CardPlace[] = [
      { id: "p0", name: "A", closedUntil: "2026-12-12" },
      { id: "p1", name: "B", closedUntil: null },
      { id: "p2", name: "C", closedUntil: null },
    ];

    expect(ids(collectionCardPlaceIds([leading(["p0", "p1", "p2"])], places, context()))).toEqual([
      "p1",
      "p2",
    ]);
  });

  it("goes by the leading event only: the first announced one, not a cancelled one before it", () => {
    const events = [
      collectionEvent("2026-12-11T09:00:00Z", "2026-12-11T17:00:00Z", {
        id: "c",
        status: "cancelled",
        cardPlaceIds: null,
      }),
      leading(["p1"]),
      collectionEvent("2026-12-19T09:00:00Z", "2026-12-19T17:00:00Z", {
        id: "later",
        cardPlaceIds: ["p5", "p6"],
      }),
    ];

    expect(ids(collectionCardPlaceIds(events, TEN_PLACES, context()))).toEqual(["p1"]);
  });

  it("marks nothing for the owner of the leading card and with the switch off", () => {
    expect(
      collectionCardPlaceIds([leading(["p1"])], TEN_PLACES, context(), new Set(["lead"])).size,
    ).toBe(0);
    expect(
      collectionCardPlaceIds([leading(["p1"])], TEN_PLACES, context({ announceEnabled: false }))
        .size,
    ).toBe(0);
  });
});

describe("placeEventNotice", () => {
  const placeEvent = (extra: Partial<PlaceEvent> = {}): PlaceEvent => ({
    ...DAY_EVENT,
    includesPlace: true,
    ...extra,
  });
  const running = placeEvent({
    id: "run",
    startsAt: at("2026-12-06T10:00:00Z"),
    endsAt: at("2026-12-06T14:00:00Z"),
  });

  it("shows the bars of the events whose scope includes the place", () => {
    const notice = placeEventNotice(
      {
        exclusion: "none",
        events: [placeEvent({ id: "in" }), placeEvent({ id: "out", includesPlace: false })],
      },
      context(),
    );

    expect(notice.kind).toBe("bars");
    expect(notice.kind === "bars" ? notice.bars.map((bar) => bar.id) : []).toEqual(["in"]);
  });

  it("shows nothing for a place outside every scope and for ended events", () => {
    expect(
      placeEventNotice(
        { exclusion: "none", events: [placeEvent({ includesPlace: false })] },
        context(),
      ),
    ).toEqual({ kind: "none" });
    expect(
      placeEventNotice(
        {
          exclusion: "none",
          events: [
            placeEvent({
              startsAt: at("2026-12-06T08:00:00Z"),
              endsAt: at("2026-12-06T10:00:00Z"),
            }),
          ],
        },
        context(),
      ),
    ).toEqual({ kind: "none" });
  });

  it("gives a marked place no bar, even when the scope would include it", () => {
    for (const exclusion of ["worship", "memorial", "military"] as const) {
      const notice = placeEventNotice({ exclusion, events: [placeEvent()] }, context());

      expect(notice).toEqual({ kind: "none" });
    }
  });

  it("tells a marked place that it gives no card while an event of the collection runs", () => {
    expect(placeEventNotice({ exclusion: "worship", events: [running] }, context())).toEqual({
      kind: "excluded",
      sentence: EVENT_PLACE_EXCLUDED_SENTENCE,
    });
  });

  it("tells a place closed for a time that it gives no card while an event runs (D1a)", () => {
    expect(
      placeEventNotice(
        { exclusion: "none", closedUntil: "2026-12-20", events: [running] },
        context(),
      ),
    ).toEqual({ kind: "excluded", sentence: EVENT_PLACE_CLOSED_SENTENCE });
    expect(EVENT_PLACE_CLOSED_SENTENCE).toBe("To miejsce nie daje karty legendarnej.");
    // A marked place keeps its own sentence, also when it is closed.
    expect(
      placeEventNotice(
        { exclusion: "worship", closedUntil: "2026-12-20", events: [running] },
        context(),
      ),
    ).toEqual({ kind: "excluded", sentence: EVENT_PLACE_EXCLUDED_SENTENCE });
  });

  it("gives a place closed through the start of an event the same sentence, not a bar with a card", () => {
    // The event starts on 12 December; the closure lasts to the 12th (the start day included).
    expect(
      placeEventNotice(
        { exclusion: "none", closedUntil: "2026-12-12", events: [placeEvent()] },
        context(),
      ),
    ).toEqual({ kind: "excluded", sentence: EVENT_PLACE_CLOSED_SENTENCE });
    // A cancelled event is not an event to promise a card for.
    expect(
      placeEventNotice(
        {
          exclusion: "none",
          closedUntil: "2026-12-12",
          events: [placeEvent({ status: "cancelled" })],
        },
        context(),
      ).kind,
    ).toBe("bars");
  });

  it("keeps the bar of a place that reopens before the event starts", () => {
    expect(
      placeEventNotice(
        { exclusion: "none", closedUntil: "2026-12-11", events: [placeEvent()] },
        context(),
      ).kind,
    ).toBe("bars");
  });

  it("gives a closed place no sentence while an event runs with the switch off, a marked one none before the start", () => {
    expect(
      placeEventNotice(
        { exclusion: "none", closedUntil: "2026-12-20", events: [running] },
        context({ announceEnabled: false }),
      ),
    ).toEqual({ kind: "none" });
    expect(placeEventNotice({ exclusion: "worship", events: [placeEvent()] }, context())).toEqual({
      kind: "none",
    });
  });

  it("shows the bars of an open place as before", () => {
    expect(
      placeEventNotice({ exclusion: "none", closedUntil: null, events: [running] }, context()).kind,
    ).toBe("bars");
  });

  it("gives the bar of the event whose card is held the sentence of the owner", () => {
    const notice = placeEventNotice(
      {
        exclusion: "none",
        events: [placeEvent({ id: "mine" }), placeEvent({ id: "other" })],
        held: new Set(["mine"]),
      },
      context(),
    );
    const bars = notice.kind === "bars" ? notice.bars : [];

    expect(bars.map((bar) => bar.held)).toEqual([true, false]);
    expect(bars[0]?.lines[0]).toBe(EVENT_HELD_SENTENCE);
    expect(bars[1]?.lines).toEqual([EVENT_CARD_SENTENCE, EVENT_ONE_CARD_SENTENCE]);
  });

  it("does not tell it with the switch off, before the start or for a cancelled event", () => {
    expect(
      placeEventNotice(
        { exclusion: "worship", events: [running] },
        context({ announceEnabled: false }),
      ),
    ).toEqual({ kind: "none" });
    expect(placeEventNotice({ exclusion: "worship", events: [placeEvent()] }, context())).toEqual({
      kind: "none",
    });
    expect(
      placeEventNotice(
        { exclusion: "worship", events: [{ ...running, status: "cancelled" }] },
        context(),
      ),
    ).toEqual({ kind: "none" });
  });
});

describe("homeEventItems", () => {
  const home = (extra: Partial<PublicEvent> = {}) => ({
    ...event("2026-12-08T09:00:00Z", "2026-12-08T17:00:00Z", extra),
    collectionSlug: "gdansk",
    collectionTitle: "Gdańsk",
  });

  it("lists announced events within the horizon with the collection", () => {
    expect(homeEventItems([home()], NOW, true)).toEqual([
      {
        id: "e1",
        label: EVENT_BAR_LABEL,
        upcoming: true,
        name: "Noc Muzeów",
        when: "wtorek, 8 grudnia, 10:00–18:00",
        collectionSlug: "gdansk",
        collectionTitle: "Gdańsk",
      },
    ]);
  });

  it("skips a cancelled event, a far one and an ended one", () => {
    expect(
      homeEventItems(
        [
          home({ id: "c", status: "cancelled" }),
          home({
            id: "far",
            startsAt: at("2026-12-20T09:00:00Z"),
            endsAt: at("2026-12-20T17:00:00Z"),
          }),
          home({
            id: "old",
            startsAt: at("2026-12-06T08:00:00Z"),
            endsAt: at("2026-12-06T10:00:00Z"),
          }),
        ],
        NOW,
        true,
      ),
    ).toEqual([]);
  });

  it("keeps at most the home limit", () => {
    const many = Array.from({ length: HOME_EVENTS_LIMIT + 3 }, (_, index) =>
      home({ id: `e${index}` }),
    );

    expect(homeEventItems(many, NOW, true)).toHaveLength(HOME_EVENTS_LIMIT);
  });

  it("does not let cancelled events take places in the limit", () => {
    const cancelled = Array.from({ length: HOME_EVENTS_LIMIT }, (_, index) =>
      home({ id: `c${index}`, status: "cancelled" }),
    );

    expect(homeEventItems([...cancelled, home({ id: "ok" })], NOW, true).map((i) => i.id)).toEqual([
      "ok",
    ]);
  });

  it("names the event without a card while the announcement switch is off", () => {
    expect(homeEventItems([home()], NOW, false)[0]?.label).toBe(EVENT_BAR_LABEL_NO_CARD);
  });

  it("marks a running event as not upcoming", () => {
    const running = home({
      startsAt: at("2026-12-06T10:00:00Z"),
      endsAt: at("2026-12-06T14:00:00Z"),
    });

    expect(homeEventItems([running], NOW, true)[0]?.upcoming).toBe(false);
  });
});
