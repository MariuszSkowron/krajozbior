import { describe, expect, it } from "vitest";

import { isEventExclusion, validatePlaceInput } from "@/features/catalog/domain/place";

const valid = { name: " Wieża ", latitude: 54.09, longitude: 18.78 };

describe("validatePlaceInput", () => {
  it("accepts the minimum and applies defaults (radius 200 m)", () => {
    expect(validatePlaceInput(valid)).toEqual({
      ok: true,
      value: {
        name: "Wieża",
        description: "",
        address: "",
        accessInfo: "",
        accessRestriction: "none",
        latitude: 54.09,
        longitude: 18.78,
        visitRadiusM: 200,
      },
    });
  });

  it("accepts texts and the radius limits 50 m and 2 km", () => {
    const full = {
      ...valid,
      description: "Opis\r\nlinia",
      address: "ul. Długa 1",
      accessInfo: "Wejście od podwórza",
    };

    expect(validatePlaceInput({ ...full, visitRadiusM: 50 }).ok).toBe(true);
    expect(validatePlaceInput({ ...full, visitRadiusM: 2000 })).toMatchObject({
      ok: true,
      value: { description: "Opis\nlinia", visitRadiusM: 2000 },
    });
  });

  it.each(["none", "private", "fenced", "ruin"] as const)(
    "accepts the access restriction %s",
    (accessRestriction) => {
      expect(validatePlaceInput({ ...valid, accessRestriction })).toMatchObject({
        ok: true,
        value: { accessRestriction },
      });
    },
  );

  it("leaves the mark for events out when it is not named, and keeps a named one", () => {
    expect(validatePlaceInput(valid)).not.toHaveProperty("value.eventExclusion");

    for (const eventExclusion of ["none", "worship", "memorial", "military"] as const) {
      expect(validatePlaceInput({ ...valid, eventExclusion })).toMatchObject({
        ok: true,
        value: { eventExclusion },
      });
    }
  });

  it.each(["church", "", null, 3])("rejects the mark for events %j", (eventExclusion) => {
    expect(validatePlaceInput({ ...valid, eventExclusion })).toEqual({
      ok: false,
      errors: ["eventExclusion"],
    });
  });

  it("tells a value from the list apart from any other", () => {
    expect(isEventExclusion("military")).toBe(true);
    expect(isEventExclusion("church")).toBe(false);
  });

  it.each([
    [{ visitRadiusM: 49 }, "visitRadiusM"],
    [{ visitRadiusM: 2001 }, "visitRadiusM"],
    [{ visitRadiusM: 100.5 }, "visitRadiusM"],
    [{ visitRadiusM: "200" }, "visitRadiusM"],
    [{ latitude: 90.1 }, "latitude"],
    [{ latitude: Number.NaN }, "latitude"],
    [{ latitude: "54" }, "latitude"],
    [{ longitude: -180.5 }, "longitude"],
    [{ longitude: Number.POSITIVE_INFINITY }, "longitude"],
    [{ name: "" }, "name"],
    [{ name: 5 }, "name"],
    [{ name: "x".repeat(121) }, "name"],
    [{ description: "x".repeat(4001) }, "description"],
    [{ address: "x".repeat(201) }, "address"],
    [{ accessInfo: "x".repeat(1001) }, "accessInfo"],
    [{ accessInfo: 7 }, "accessInfo"],
    [{ accessRestriction: "closed" }, "accessRestriction"],
    [{ accessRestriction: null }, "accessRestriction"],
    [{ name: "a\u0000b" }, "name"],
    [{ description: "a\u0000b" }, "description"],
  ])("rejects %j", (patch, field) => {
    expect(validatePlaceInput({ ...valid, ...patch })).toEqual({ ok: false, errors: [field] });
  });

  // The shared rule of own collections: control, format (zero width, direction), lone surrogate.
  it.each([
    ["a​b", "a zero width space"],
    ["a‍b", "a lone zero width joiner"],
    ["‮abc", "a right-to-left override"],
    ["a‪b", "a left-to-right embedding"],
    ["a⁦b", "a direction isolate"],
    ["a­b", "a soft hyphen"],
    ["a﻿b", "a byte order mark"],
    ["a\u0007b", "a control character"],
    ["a\uD800b", "a lone surrogate"],
  ])("rejects %j in the name (%s) and in every text", (bad) => {
    expect(validatePlaceInput({ ...valid, name: bad })).toEqual({ ok: false, errors: ["name"] });
    expect(validatePlaceInput({ ...valid, description: bad })).toEqual({
      ok: false,
      errors: ["description"],
    });
    expect(validatePlaceInput({ ...valid, address: bad })).toEqual({
      ok: false,
      errors: ["address"],
    });
    expect(validatePlaceInput({ ...valid, accessInfo: bad })).toEqual({
      ok: false,
      errors: ["accessInfo"],
    });
  });

  it("allows a line break in a description but not in a name", () => {
    expect(validatePlaceInput({ ...valid, name: "a\nb" }).ok).toBe(false);
    expect(validatePlaceInput({ ...valid, description: "a\nb" }).ok).toBe(true);
  });

  it("refuses a line or paragraph separator in the one-line name", () => {
    for (const separator of ["\u{2028}", "\u{2029}"]) {
      expect(validatePlaceInput({ ...valid, name: `a${separator}b` })).toEqual({
        ok: false,
        errors: ["name"],
      });
    }
  });

  it("refuses a name or a text made only of invisible characters", () => {
    for (const hidden of ["⠀", "ㅤ", "ᅟᅠ", "⠀ㅤ͏", "ﾠ"]) {
      expect(validatePlaceInput({ ...valid, name: hidden })).toEqual({
        ok: false,
        errors: ["name"],
      });
      expect(validatePlaceInput({ ...valid, description: hidden })).toEqual({
        ok: false,
        errors: ["description"],
      });
    }
    expect(validatePlaceInput({ ...valid, name: "​​" }).ok).toBe(false);
  });

  it("keeps masked addresses, full width, Polish letters, emoji and line breaks in texts", () => {
    const value = validatePlaceInput({
      name: "Zamek 🏰 Łódź ａｂｃ x[.]pl hxxp://x",
      description: "Pierwszy wiersz\r\nDrugi\twiersz 👨‍👩‍👧 hxxp://adres",
      address: "ul. Żółta 1\nx[.]pl",
      accessInfo: "ｗｗｗ",
      latitude: 54,
      longitude: 18,
    });

    expect(value.ok).toBe(true);
    expect(validatePlaceInput({ ...valid, name: "Rodzina 👨‍👩‍👧" }).ok).toBe(true);
  });

  it("names every missing required field", () => {
    expect(validatePlaceInput({})).toEqual({
      ok: false,
      errors: ["name", "latitude", "longitude"],
    });
  });
});
