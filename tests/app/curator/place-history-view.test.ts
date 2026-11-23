import { describe, expect, it } from "vitest";

import {
  changeLines,
  EMPTY_VALUE,
  formatHistoryTime,
  PREVIEW_LENGTH,
  preview,
  valueText,
} from "@/app/curator/place-history-view";

describe("valueText", () => {
  it("names an empty value", () => {
    expect(valueText("address", "")).toBe(EMPTY_VALUE);
    expect(valueText("address", null)).toBe(EMPTY_VALUE);
    expect(valueText("address", undefined)).toBe(EMPTY_VALUE);
  });

  it("writes coordinates with a comma, the radius in metres and the kind of grounds in words", () => {
    expect(valueText("latitude", 54.0928)).toBe("54,0928");
    expect(valueText("longitude", 18.7919)).toBe("18,7919");
    expect(valueText("visit_radius_m", 200)).toBe("200 m");
    expect(valueText("access_restriction", "ruin")).toBe("Ruina");
    expect(valueText("access_restriction", "none")).toBe("Brak ograniczeń (zwykły dostęp)");
  });

  it("leaves other values as text", () => {
    expect(valueText("name", "Stary młyn")).toBe("Stary młyn");
    // A value of an unexpected kind is shown as it is, not dropped.
    expect(valueText("access_restriction", "inne")).toBe("inne");
    expect(valueText("latitude", "54")).toBe("54");
    expect(valueText("visit_radius_m", true)).toBe("true");
  });
});

describe("preview", () => {
  it("keeps a short text and cuts a long one at 200 characters", () => {
    expect(preview("krótki")).toEqual({ short: "krótki", truncated: false });
    expect(preview("a".repeat(PREVIEW_LENGTH))).toEqual({
      short: "a".repeat(PREVIEW_LENGTH),
      truncated: false,
    });
    expect(preview("b".repeat(PREVIEW_LENGTH + 1))).toEqual({
      short: `${"b".repeat(PREVIEW_LENGTH)}…`,
      truncated: true,
    });
  });

  it("does not split a pair of code units", () => {
    const cut = preview("😀".repeat(PREVIEW_LENGTH + 5));

    expect(Array.from(cut.short)).toHaveLength(PREVIEW_LENGTH + 1);
    expect(cut.short.endsWith("😀…")).toBe(true);
  });
});

describe("changeLines", () => {
  it("lists the changed fields in the order of the form, with before and after", () => {
    expect(
      changeLines({
        kind: "update",
        changes: {
          address: { before: "Ul. Stara 1", after: "Ul. Nowa 2" },
          name: { before: "Młyn", after: "Stary młyn" },
          latitude: { before: 54.1, after: 54.2 },
          unknown_field: { before: 1, after: 2 },
        },
      }),
    ).toEqual([
      { field: "name", label: "Nazwa", before: "Młyn", after: "Stary młyn" },
      { field: "address", label: "Adres", before: "Ul. Stara 1", after: "Ul. Nowa 2" },
      { field: "latitude", label: "Szerokość geograficzna", before: "54,1", after: "54,2" },
    ]);
  });

  it("gives an entry of creation no 'before'", () => {
    expect(
      changeLines({
        kind: "create",
        changes: { name: { before: null, after: "Stary młyn" } },
      }),
    ).toEqual([{ field: "name", label: "Nazwa", before: null, after: "Stary młyn" }]);
  });
});

describe("formatHistoryTime", () => {
  it("writes the date in Polish time, in words, with the hour", () => {
    // 13:05 UTC in March is 14:05 in Poland (winter time), 11:05 UTC in July is 13:05 (summer time).
    expect(formatHistoryTime(new Date("2027-03-12T13:05:00Z"))).toBe("12 marca 2027, 14:05");
    expect(formatHistoryTime(new Date("2027-07-01T11:05:00Z"))).toBe("1 lipca 2027, 13:05");
  });
});
