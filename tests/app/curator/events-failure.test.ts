import { describe, expect, it } from "vitest";

import { describeAnnounceFailure, describeEventFailure } from "@/app/curator/events-failure";
import { fieldHints } from "@/app/curator/failure-message";

describe("describeAnnounceFailure", () => {
  it("names the number of participants, which a draft may leave empty", () => {
    expect(
      describeAnnounceFailure(400, { error: "invalid", fields: ["expectedAttendance"] }),
    ).toEqual({
      message: "Zapisz liczbę uczestników, zanim ogłosisz wydarzenie.",
      fields: ["expectedAttendance"],
      hints: { expectedAttendance: "Wybierz przedział i zapisz zmiany." },
      stale: false,
    });
  });

  it("says every other refusal the same way as a save", () => {
    for (const [status, body] of [
      [400, { error: "invalid", fields: ["name"] }],
      [409, { error: "conflict", reason: "overlapping_event" }],
      [500, {}],
    ] as const) {
      expect(describeAnnounceFailure(status, body)).toEqual(describeEventFailure(status, body));
    }
  });
});

describe("fieldHints of the event (one source for the form and the answer of the server)", () => {
  it("takes the limits from the domain", () => {
    expect(fieldHints.eventName).toBe("Wpisz nazwę wydarzenia (od 3 do 80 znaków, bez znaku „<”).");
    expect(fieldHints.eventDescription).toBe("Opis może mieć najwyżej 280 znaków, bez znaku „<”.");
    // The wording ("1 godziny", "14 dni") fits these limits; a new limit needs a new sentence.
    expect(fieldHints.endsAt).toBe("Koniec: od 1 godziny do 14 dni po początku.");
    expect(fieldHints.startsAt).toBe("Początek: w przyszłości, najpóźniej za rok.");
  });
});

describe("describeEventFailure", () => {
  it("says a started draft can only be deleted, not that the event is running (M4)", () => {
    const failure = describeEventFailure(409, { error: "conflict", reason: "draft_started" });

    expect(failure.message).toBe("Początek szkicu już minął. Szkic możesz tylko usunąć.");
    expect(failure.stale).toBe(false);
  });

  it("does not tell a draft owner to cancel an event that cannot be cancelled (N5)", () => {
    const failure = describeEventFailure(409, { error: "conflict", reason: "scope_empty" });

    expect(failure.message).toBe(
      "Wydarzenie musi mieć co najmniej jedno miejsce. Wybierz miejsca.",
    );
  });

  it("asks to refresh the page when the state of the event changed, and marks the view stale", () => {
    const failure = describeEventFailure(409, { error: "conflict", reason: "event_state_changed" });

    expect(failure.message).toBe("Stan wydarzenia się zmienił. Odśwież stronę.");
    expect(failure.stale).toBe(true);
  });

  it.each([
    [5, "A, B, C, D, E"],
    [6, "A, B, C, D, E i jeszcze 1 miejsce"],
    [7, "A, B, C, D, E i jeszcze 2 miejsca"],
    [10, "A, B, C, D, E i jeszcze 5 miejsc"],
    [17, "A, B, C, D, E i jeszcze 12 miejsc"],
  ])("declines the number of the other places (%i places)", (count, shown) => {
    const places = Array.from({ length: count }, (_, index) => String.fromCharCode(65 + index));
    const failure = describeEventFailure(409, { reason: "place_excluded", places });

    expect(failure.message).toBe(
      `Te miejsca nie dają kart: ${shown}. Odznacz je i zapisz jeszcze raz.`,
    );
  });

  it("says that an announced event can only be cancelled when a delete is refused", () => {
    expect(describeEventFailure(409, { reason: "event_not_draft" }).message).toBe(
      "Ogłoszone wydarzenie możesz tylko odwołać.",
    );
  });

  it("keeps the text of a running event for an announced one", () => {
    expect(describeEventFailure(409, { reason: "event_started" }).message).toContain("trwa");
  });
});
