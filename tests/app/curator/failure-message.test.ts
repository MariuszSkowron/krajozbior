import { describe, expect, it } from "vitest";

import {
  describeFailure,
  fieldHint,
  fieldHints,
  HIDDEN_FIELD_HINT,
  parseNumberField,
  withHints,
} from "@/app/curator/failure-message";

describe("describeFailure of the cover choice (E4-3)", () => {
  it("explains a photo that cannot be the cover and offers a reload", () => {
    expect(describeFailure(422, { reason: "cover_not_allowed" }, "collection")).toMatchObject({
      message: expect.stringContaining("nie można już ustawić jako okładki"),
      stale: true,
    });
  });
});

describe("describeFailure", () => {
  it("lists the fields the server refused", () => {
    expect(describeFailure(400, { fields: ["title", 5, "summary"] }, "collection")).toEqual({
      message: "Popraw zaznaczone pola i zapisz jeszcze raz.",
      fields: ["title", "summary"],
      stale: false,
    });
    expect(describeFailure(400, {}, "place").fields).toEqual([]);
  });

  it("offers a reload for a stale version, with text for the subject", () => {
    const collection = describeFailure(409, { reason: "stale_version" }, "collection");
    const place = describeFailure(409, { reason: "stale_version" }, "place");

    expect(collection).toMatchObject({
      message: "Ktoś zmienił tę kolekcję. Odśwież stronę.",
      stale: true,
    });
    expect(place).toMatchObject({
      message: "Ktoś zmienił to miejsce. Odśwież stronę.",
      stale: true,
    });
  });

  it("explains the other conflicts", () => {
    expect(describeFailure(409, { reason: "was_published" }, "collection").message).toContain(
      "Wycofaj jej publikację",
    );
    expect(
      describeFailure(409, { reason: "last_place_of_published_collection" }, "collection").message,
    ).toBe("To ostatnie miejsce opublikowanej kolekcji. Najpierw wycofaj publikację.");
    expect(describeFailure(409, { reason: "already_in_collection" }, "place").message).toBe(
      "To miejsce jest już w kolekcji.",
    );
    expect(describeFailure(409, { reason: "too_many_places" }, "place").message).toBe(
      "Kolekcja ma już 500 miejsc. Usuń któreś, żeby dodać nowe.",
    );
    expect(describeFailure(409, { reason: "too_many_collections" }, "collection").message).toBe(
      "Organizacja ma już 200 kolekcji. Kolejnej nie utworzysz.",
    );
    expect(describeFailure(409, { reason: "other" }, "place").message).toContain(
      "Spróbuj ponownie",
    );
  });

  it("tells a refused terms gate apart from a missing permission", () => {
    expect(describeFailure(403, { error: "terms_required" }, "collection").message).toBe(
      "Najpierw zaakceptuj regulamin. Odśwież stronę, a zobaczysz ekran „Zanim zaczniesz”.",
    );
    expect(describeFailure(403, { error: "forbidden" }, "collection").message).toBe(
      "Nie masz uprawnień do tej zmiany.",
    );
  });

  it("tells why a publication was refused", () => {
    expect(describeFailure(422, { reason: "no_places" }, "collection").message).toContain(
      "co najmniej jedno miejsce",
    );
    expect(describeFailure(422, { reason: "already_published" }, "collection")).toMatchObject({
      stale: true,
    });
  });

  it.each([
    [401, "Zaloguj się ponownie"],
    [403, "Nie masz uprawnień"],
    [404, "Nie znaleziono"],
    [413, "za długi"],
    [429, "Za dużo zapisów"],
    [503, "Nie udało się zapisać"],
  ])("maps status %i to a Polish message", (status, text) => {
    expect(describeFailure(status, {}, "collection").message).toContain(text);
  });
});

describe("fieldHints", () => {
  it("has a hint for every field of the two forms", () => {
    for (const name of [
      "title",
      "summary",
      "region",
      "name",
      "description",
      "address",
      "accessInfo",
      "accessRestriction",
      "unavailableUntil",
      "unavailableReason",
      "unavailableMessage",
      "latitude",
      "longitude",
      "visitRadiusM",
    ]) {
      expect(fieldHints[name]).toBeTruthy();
    }
  });
});

describe("fieldHint", () => {
  const SENTENCE = "Usuń niewidoczne znaki skopiowane razem z tekstem.";

  it("replaces the hint with the hidden-character cause only when the sent value holds one", () => {
    expect(fieldHint("name", { name: "Zamek​Stary" })).toBe(HIDDEN_FIELD_HINT);
    expect(fieldHint("title", { title: "Nazwa‮" })).toBe(HIDDEN_FIELD_HINT);
    expect(fieldHint("title", { title: "Wiersz\u{2028}drugi" })).toBe(HIDDEN_FIELD_HINT);
    expect(fieldHint("unavailableMessage", { unavailableMessage: "Remont​ trwa" })).toBe(
      HIDDEN_FIELD_HINT,
    );
    expect(fieldHint("name", { name: "⠀ㅤ" })).toBe(HIDDEN_FIELD_HINT);
  });

  it("leaves the short hint for an empty, a too long or a plain text", () => {
    expect(fieldHint("name", { name: "" })).toBe(fieldHints.name);
    expect(fieldHint("name", { name: "x".repeat(500) })).toBe(fieldHints.name);
    expect(fieldHint("description", { description: "Wiersz\r\ndrugi\twiersz" })).toBe(
      fieldHints.description,
    );
    expect(fieldHint("name", null)).toBe(fieldHints.name);
    expect(fieldHint("region", { region: "a​" })).toBe(fieldHints.region);
  });

  it("keeps the base hints short", () => {
    for (const hint of Object.values(fieldHints)) {
      expect(hint).not.toContain(SENTENCE);
    }
  });

  it("names a hidden character as the cause, in the hint and in the summary", () => {
    const failure = withHints(describeFailure(400, { fields: ["title"] }, "collection"), {
      title: "Zamek​",
    });

    expect(failure.hints?.title).toBe(HIDDEN_FIELD_HINT);
    expect(HIDDEN_FIELD_HINT).toBe(
      "W tekście są niewidoczne znaki, zwykle z kopiowania. Usuń je albo wpisz tekst ręcznie.",
    );
    expect(failure.hints?.title).not.toContain("Wpisz nazwę");
    expect(failure.hints?.title).not.toContain("znaków)");
  });

  it("keeps the plain hint in the summary when nothing hidden was sent", () => {
    const failure = withHints(describeFailure(400, { fields: ["title", "region"] }, "collection"), {
      title: "",
      region: "",
    });

    expect(failure.hints).toEqual({ title: fieldHints.title, region: fieldHints.region });
  });
});

describe("hints of the coordinate fields", () => {
  it("give the examples with a comma, like the fields", () => {
    expect(fieldHints.latitude).toContain("54,0928");
    expect(fieldHints.longitude).toContain("18,7919");
  });
});

describe("parseNumberField", () => {
  it("accepts a comma or a dot as the decimal mark", () => {
    expect(parseNumberField("54,0928")).toBe(54.0928);
    expect(parseNumberField(" -18.79 ")).toBe(-18.79);
    expect(parseNumberField("200")).toBe(200);
  });

  it("leaves text that is not a number as typed, for the server to refuse", () => {
    expect(parseNumberField("")).toBe("");
    expect(parseNumberField("abc")).toBe("abc");
    expect(parseNumberField("1e5")).toBe("1e5");
  });
});
