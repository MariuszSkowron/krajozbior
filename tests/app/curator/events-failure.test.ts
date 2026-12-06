import { describe, expect, it } from "vitest";

import { describeEventFailure } from "@/app/curator/events-failure";
import { fieldHints } from "@/app/curator/failure-message";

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

  it("asks to refresh the page when the state of the event changed, and marks the view stale", () => {
    const failure = describeEventFailure(409, { error: "conflict", reason: "event_state_changed" });

    expect(failure.message).toBe("Stan wydarzenia się zmienił. Odśwież stronę.");
    expect(failure.stale).toBe(true);
  });

  it("keeps the text of a running event for an announced one", () => {
    expect(describeEventFailure(409, { reason: "event_started" }).message).toContain("trwa");
  });
});
