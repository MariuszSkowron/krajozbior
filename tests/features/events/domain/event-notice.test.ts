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
  EVENT_NIGHT_SENTENCE,
  EVENT_PLACE_CLOSED_SENTENCE,
  EVENT_PLACE_EXCLUDED_SENTENCE,
  HOME_EVENTS_LIMIT,
  collectionEventBars,
  eventBarModel,
  formatEventWhen,
  homeEventItems,
  isInAnnounceHorizon,
  placeEventNotice,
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
      lines: [EVENT_CARD_SENTENCE],
      cancelled: false,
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
      EVENT_NIGHT_SENTENCE,
    ]);
  });

  it("adds the daylight sentence when the night event also covers the day", () => {
    // Right after the card sentence it refers to; the safety sentence closes the list.
    expect(eventBarModel(MIXED_EVENT, context())?.lines).toEqual([
      EVENT_CARD_SENTENCE,
      EVENT_DAYLIGHT_SENTENCE,
      EVENT_NIGHT_SENTENCE,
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
    expect(cancelled).toMatchObject({ label: EVENT_CANCELLED_LABEL, lines: [], cancelled: true });
  });

  it("shows nothing once the event is over", () => {
    expect(eventBarModel(event("2026-12-06T08:00:00Z", "2026-12-06T11:00:00Z"), context())).toBe(
      null,
    );
  });
});

describe("collectionEventBars", () => {
  it("skips ended events and keeps at most the limit", () => {
    const events = [
      event("2026-12-06T08:00:00Z", "2026-12-06T10:00:00Z", { id: "old" }),
      ...Array.from({ length: EVENT_BARS_LIMIT + 2 }, (_, index) =>
        event("2026-12-12T09:00:00Z", "2026-12-12T17:00:00Z", { id: `e${index}` }),
      ),
    ];

    const bars = collectionEventBars(events, context());

    expect(bars).toHaveLength(EVENT_BARS_LIMIT);
    expect(bars.map((bar) => bar.id)).not.toContain("old");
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
