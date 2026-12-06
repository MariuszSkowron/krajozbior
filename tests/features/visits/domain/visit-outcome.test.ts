import { describe, expect, it } from "vitest";

import {
  CARD_WITHHELD_REASONS,
  DATE_PRECISIONS,
  NO_CARDS,
  VISIT_KINDS,
  formatDistance,
  geolocationProblemMessage,
  toVisitCards,
  toVisitOutcome,
  visitCardLines,
  visitOutcomeMessage,
} from "@/features/visits/domain/visit-outcome";

describe("formatDistance", () => {
  it("writes metres below a kilometre", () => {
    // A no-break space (U+00A0) keeps the number and the unit on one line.
    expect(formatDistance(0)).toBe("0 m");
    expect(formatDistance(201)).toBe("201 m");
    expect(formatDistance(350)).toBe("350 m");
    expect(formatDistance(999)).toBe("999 m");
    expect(formatDistance(999.6)).toBe("1 km");
  });

  it("writes kilometres with one decimal and a comma", () => {
    expect(formatDistance(1234)).toBe("1,2 km");
    expect(formatDistance(6200)).toBe("6,2 km");
    expect(formatDistance(12_340)).toBe("12,3 km");
  });

  it("drops a zero decimal", () => {
    expect(formatDistance(1000)).toBe("1 km");
    expect(formatDistance(2040)).toBe("2 km");
  });

  it("refuses a value that is not a distance", () => {
    expect(() => formatDistance(-1)).toThrow(RangeError);
    expect(() => formatDistance(Number.NaN)).toThrow(RangeError);
    expect(() => formatDistance(Number.POSITIVE_INFINITY)).toThrow(RangeError);
  });
});

const EMPTY_LIST = { granted: [], already_held: [] };
const row = (
  result: string,
  distance_m: number | null,
  cards: unknown = null,
  withheld = null,
) => ({
  result,
  distance_m,
  cards,
  cards_withheld: withheld as string | null,
});

describe("toVisitOutcome", () => {
  it("maps every result of the database function", () => {
    expect(toVisitOutcome(row("recorded", 12, EMPTY_LIST), 30)).toEqual({
      result: "recorded",
      distanceM: 12,
      cards: NO_CARDS,
    });
    expect(toVisitOutcome(row("out_of_range", 6200), 30)).toEqual({
      result: "out_of_range",
      distanceM: 6200,
    });
    expect(toVisitOutcome(row("inaccurate", null), 151.6)).toEqual({
      result: "inaccurate",
      accuracyM: 152,
    });
    expect(toVisitOutcome(row("not_found", null), 30)).toEqual({ result: "not_found" });
  });

  it("refuses an answer without a distance and an unknown result", () => {
    expect(() => toVisitOutcome(row("recorded", null, EMPTY_LIST), 1)).toThrow(/distance/);
    expect(() => toVisitOutcome(row("out_of_range", null), 1)).toThrow(/distance/);
    expect(() => toVisitOutcome(row("maybe", 1), 1)).toThrow(/unknown/);
  });

  it("carries the cards of a recorded visit", () => {
    const cards = {
      granted: [{ card_id: "c1", event_name: "Noc Muzeów" }],
      already_held: [{ event_name: "Dni Wieżyc" }],
    };

    expect(toVisitOutcome(row("recorded", 12, cards), 30)).toEqual({
      result: "recorded",
      distanceM: 12,
      cards: {
        granted: [{ id: "c1", eventName: "Noc Muzeów" }],
        alreadyHeld: [{ eventName: "Dni Wieżyc" }],
        withheld: null,
      },
    });
  });
});

describe("toVisitCards", () => {
  it("accepts the three reasons to withhold and null", () => {
    for (const reason of CARD_WITHHELD_REASONS) {
      expect(toVisitCards(EMPTY_LIST, reason)).toEqual({ ...NO_CARDS, withheld: reason });
    }
    expect(toVisitCards(EMPTY_LIST, null)).toEqual(NO_CARDS);
  });

  it("lists the reasons the function can return", () => {
    expect([...CARD_WITHHELD_REASONS]).toEqual(["daily_limit", "implausible_travel", "error"]);
  });

  it("refuses an unknown reason and a shape other than the function's", () => {
    expect(() => toVisitCards(EMPTY_LIST, "other")).toThrow(/reason/);
    expect(() => toVisitCards(null, null)).toThrow(/no card list/);
    expect(() => toVisitCards([], null)).toThrow(/no card list/);
    expect(() => toVisitCards("x", null)).toThrow(/no card list/);
    expect(() => toVisitCards({ granted: [], already_held: "x" }, null)).toThrow(/malformed/);
    expect(() => toVisitCards({ granted: ["x"], already_held: [] }, null)).toThrow(/malformed/);
    expect(() => toVisitCards({ already_held: [] }, null)).toThrow(/malformed/);
    expect(() =>
      toVisitCards({ granted: [{ card_id: "", event_name: "A" }], already_held: [] }, null),
    ).toThrow(/malformed/);
    expect(() => toVisitCards({ granted: [], already_held: [{ event_name: 5 }] }, null)).toThrow(
      /malformed/,
    );
  });
});

describe("visitCardLines", () => {
  const card = { id: "c1", eventName: "Noc Muzeów" };

  it("says nothing when there is nothing to say", () => {
    expect(visitCardLines(NO_CARDS)).toEqual([]);
  });

  it("names every new card, without a link to the stash (W5)", () => {
    expect(
      visitCardLines({ ...NO_CARDS, granted: [card, { id: "c2", eventName: "Dni Wieżyc" }] }),
    ).toEqual(["Nowa karta w skrytce: Noc Muzeów", "Nowa karta w skrytce: Dni Wieżyc"]);
  });

  it("says a card of the event is already held (D2) and keeps the new ones", () => {
    expect(
      visitCardLines({ ...NO_CARDS, granted: [card], alreadyHeld: [{ eventName: "Dni Wieżyc" }] }),
    ).toEqual(["Nowa karta w skrytce: Noc Muzeów", "Masz już kartę tego wydarzenia: Dni Wieżyc"]);
  });

  it("gives a clear reason for each way the card is withheld", () => {
    expect(visitCardLines({ ...NO_CARDS, withheld: "implausible_travel" })).toEqual([
      "Karty tym razem nie ma: ta wizyta jest za daleko od poprzedniej jak na tak krótki czas.",
    ]);
    expect(visitCardLines({ ...NO_CARDS, withheld: "daily_limit" })).toEqual([
      "Dzisiejszy limit kart legendarnych się wyczerpał. Kolejne możesz dostać jutro.",
    ]);
    expect(visitCardLines({ ...NO_CARDS, withheld: "error" })).toEqual([
      "Karty nie udało się teraz przyznać.",
    ]);
  });
});

describe("visitOutcomeMessage", () => {
  it("says what happened in Polish", () => {
    expect(visitOutcomeMessage({ result: "recorded", distanceM: 10, cards: NO_CARDS })).toBe(
      "To miejsce jest w Twoim albumie.",
    );
    expect(visitOutcomeMessage({ result: "out_of_range", distanceM: 6200 })).toBe(
      "Jesteś 6,2 km od miejsca.",
    );
    expect(visitOutcomeMessage({ result: "out_of_range", distanceM: 6200 }, 150)).toBe(
      "Jesteś 6,2 km od miejsca. Wizytę potwierdzisz w promieniu 150 m od niego.",
    );
    expect(visitOutcomeMessage({ result: "inaccurate", accuracyM: 180 })).toBe(
      "Lokalizacja jest zbyt niedokładna (±180 m). Spróbuj na zewnątrz albo zaznacz wcześniejszą wizytę.",
    );
    expect(visitOutcomeMessage({ result: "not_found" })).toBe("Nie znaleziono tego miejsca.");
  });
});

describe("geolocationProblemMessage", () => {
  it("has a text for every problem, each telling what to do", () => {
    const problems = ["denied", "unavailable", "unsupported", "timeout"] as const;
    const messages = problems.map(geolocationProblemMessage);

    expect(new Set(messages).size).toBe(4);
    expect(messages.every((message) => message.length > 10)).toBe(true);
    expect(geolocationProblemMessage("denied")).toContain("dostępu do lokalizacji");
  });
});

describe("frozen lists", () => {
  it("lists the kinds and precisions the migration copies", () => {
    expect([...VISIT_KINDS]).toEqual(["on_site", "past"]);
    expect([...DATE_PRECISIONS]).toEqual(["day", "month", "year", "unknown"]);
  });
});
