// Outcome of confirming a visit on site, and the texts the person sees
// (E2; spec D-T3, R-01, R-02, D-14). The decision itself (distance against the
// radius, accuracy against the larger of 150 m and the radius) is made only by record_on_site_visit() in
// the database; this module only turns its answer into a typed value and text.

/** Frozen lists: the migration copies them into CHECK constraints (an integration test compares them). */
export const VISIT_KINDS = ["on_site", "past"] as const;
export const DATE_PRECISIONS = ["day", "month", "year", "unknown"] as const;

/** Why the cards of a saved visit were held back (the visit itself is saved); frozen with the function. */
export const CARD_WITHHELD_REASONS = ["daily_limit", "implausible_travel", "error"] as const;
export type CardWithheldReason = (typeof CARD_WITHHELD_REASONS)[number];

/** The cards of a saved visit (PRIV: the explorer's own): new ones, held ones and the reason to hold. */
export type VisitCards = Readonly<{
  granted: readonly Readonly<{ id: string; eventName: string }>[];
  alreadyHeld: readonly Readonly<{ eventName: string }>[];
  withheld: CardWithheldReason | null;
}>;

export type VisitOutcome =
  | Readonly<{ result: "recorded"; distanceM: number; cards: VisitCards }>
  | Readonly<{ result: "out_of_range"; distanceM: number }>
  | Readonly<{ result: "inaccurate"; accuracyM: number }>
  | Readonly<{ result: "not_found" }>;

/**
 * Distance as text: "350 m" below a kilometre, otherwise kilometres with one
 * decimal and a comma ("6,2 km"); a whole number of kilometres has no decimal.
 */
export function formatDistance(distanceM: number): string {
  if (!Number.isFinite(distanceM) || distanceM < 0) {
    throw new RangeError("A distance is a finite number of metres, 0 or more");
  }
  const metres = Math.round(distanceM);

  if (metres < 1000) {
    return `${metres} m`;
  }

  const kilometres = (Math.round(metres / 100) / 10).toFixed(1).replace(".", ",");

  return `${kilometres.replace(/,0$/, "")} km`;
}

/**
 * Turns the row of record_on_site_visit() into a typed outcome. The accuracy
 * of the reading never comes back from the database (it stores none): the
 * caller passes the value it just sent, and it is only shown in the answer.
 */
export function toVisitOutcome(
  row: Readonly<{
    result: string;
    distance_m: number | null;
    cards: unknown;
    cards_withheld: string | null;
  }>,
  accuracyM: number,
): VisitOutcome {
  switch (row.result) {
    case "recorded":
      if (row.distance_m === null) {
        throw new Error("The visit function returned no distance");
      }

      return {
        result: "recorded",
        distanceM: row.distance_m,
        cards: toVisitCards(row.cards, row.cards_withheld),
      };
    case "out_of_range":
      if (row.distance_m === null) {
        throw new Error("The visit function returned no distance");
      }

      return { result: "out_of_range", distanceM: row.distance_m };
    case "inaccurate":
      return { result: "inaccurate", accuracyM: Math.round(accuracyM) };
    case "not_found":
      return { result: "not_found" };
    default:
      throw new Error("The visit function returned an unknown result");
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string => {
  if (typeof value !== "string" || value === "") {
    throw new Error("The visit function returned a malformed card list");
  }

  return value;
};

const entriesOf = (value: unknown): readonly Record<string, unknown>[] => {
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw new Error("The visit function returned a malformed card list");
  }

  return value;
};

/**
 * Turns the `cards` and `cards_withheld` columns of a recorded visit into the typed value: the
 * shape is `{ granted: [{ card_id, event_name }], already_held: [{ event_name }] }`. Anything else
 * is a fault of the function, not of the person, so it throws (the visit then rolls back and the
 * same client id can be sent again).
 */
export function toVisitCards(cards: unknown, withheld: string | null): VisitCards {
  if (withheld !== null && !(CARD_WITHHELD_REASONS as readonly string[]).includes(withheld)) {
    throw new Error("The visit function returned an unknown card reason");
  }

  if (!isRecord(cards)) {
    throw new Error("The visit function returned no card list");
  }

  return {
    granted: entriesOf(cards.granted).map((entry) => ({
      id: textOf(entry.card_id),
      eventName: textOf(entry.event_name),
    })),
    alreadyHeld: entriesOf(cards.already_held).map((entry) => ({
      eventName: textOf(entry.event_name),
    })),
    withheld: withheld as CardWithheldReason | null,
  };
}

/** No cards from this visit: a repeated request (the card is in the stash, not a second time as new). */
export const NO_CARDS: VisitCards = { granted: [], alreadyHeld: [], withheld: null };

/**
 * What the explorer reads about the cards right after a saved visit, one line each. The link to
 * the stash (E6-4) is added by the screen when the visit gave a new card. The name of the event is
 * the name the curator gave it.
 */
export function visitCardLines(cards: VisitCards): readonly string[] {
  const lines = [
    ...cards.granted.map((card) => `Masz nową kartę: ${card.eventName}`),
    ...cards.alreadyHeld.map((card) => `Masz już kartę tego wydarzenia: ${card.eventName}`),
  ];

  switch (cards.withheld) {
    case "implausible_travel":
      return [
        ...lines,
        "Tym razem bez karty: poprzednie miejsce jest za daleko jak na tak krótki czas.",
      ];
    case "daily_limit":
      return [...lines, "Dziś nie dostaniesz już więcej kart legendarnych."];
    case "error":
      // The visit is saved and a new request with the same id never grants a card, so no promise.
      return [...lines, "Wizyta jest zapisana, ale karty nie udało się dodać."];
    case null:
      return lines;
  }
}

/** The sentence after a saved visit (it needs no distance). */
export const VISIT_RECORDED_MESSAGE = "To miejsce jest w Twoim albumie.";

/**
 * The message under the "Potwierdzam wizytę" button for every outcome. The radius
 * of the place (public data) tells how close the person has to come; without it
 * the message only gives the distance.
 */
export function visitOutcomeMessage(outcome: VisitOutcome, radiusM?: number): string {
  switch (outcome.result) {
    case "recorded":
      return VISIT_RECORDED_MESSAGE;
    case "out_of_range": {
      const distance = `Jesteś ${formatDistance(outcome.distanceM)} od miejsca.`;

      return radiusM === undefined
        ? distance
        : `${distance} Wizytę potwierdzisz w promieniu ${formatDistance(radiusM)} od niego.`;
    }
    case "inaccurate":
      return `Lokalizacja jest zbyt niedokładna (±${outcome.accuracyM} m). Spróbuj na zewnątrz albo zaznacz wcześniejszą wizytę.`;
    case "not_found":
      return "Nie znaleziono tego miejsca.";
  }
}

/** Messages for a refusal or a failure of the geolocation of the browser (no visit is created). */
export type GeolocationProblem = "denied" | "unavailable" | "unsupported" | "timeout";

export function geolocationProblemMessage(problem: GeolocationProblem): string {
  switch (problem) {
    case "denied":
      return "Nie mamy dostępu do lokalizacji. Zezwól na niego w ustawieniach przeglądarki albo zaznacz wcześniejszą wizytę.";
    case "unavailable":
      return "Nie udało się ustalić Twojego położenia. Spróbuj na zewnątrz albo zaznacz wcześniejszą wizytę.";
    case "timeout":
      return "Ustalanie położenia trwało zbyt długo. Spróbuj ponownie.";
    case "unsupported":
      return "Ta przeglądarka nie obsługuje lokalizacji. Zaznacz wcześniejszą wizytę.";
  }
}
