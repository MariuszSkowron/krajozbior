import { describe, expect, it } from "vitest";

import {
  closedBadge,
  closedHeading,
  closedUntil,
  formatUnavailableDay,
  isUnavailableReason,
  maxUnavailableUntil,
  mergeUnavailability,
  normalizeUnavailableMessage,
  placeAvailability,
  unavailableMessageLength,
  UNAVAILABLE_REASON_LABELS,
  validateUnavailability,
} from "@/features/catalog/domain/place-availability";
import { warsawToday } from "@/lib/time/warsaw-today";

describe("UNAVAILABLE_REASON_LABELS", () => {
  it("names the reasons as short nouns, stored values unchanged", () => {
    expect(UNAVAILABLE_REASON_LABELS).toEqual({
      works: "Remont lub prace",
      seasonal: "Poza sezonem",
      hazard: "Zagrożenie",
      other: "Inny powód",
    });
  });
});

const TODAY = "2026-12-10";
const MESSAGE = "Trwa remont dachu wieży.";

describe("placeAvailability and closedUntil", () => {
  it("is none without a state", () => {
    expect(placeAvailability(null, TODAY)).toBe("none");
    expect(closedUntil(null, TODAY)).toBeNull();
  });

  it("is closed through the last day and expired from the next day on", () => {
    expect(placeAvailability("2026-12-11", TODAY)).toBe("closed");
    expect(placeAvailability(TODAY, TODAY)).toBe("closed");
    expect(placeAvailability("2026-12-09", TODAY)).toBe("expired");
    expect(closedUntil(TODAY, TODAY)).toBe(TODAY);
    expect(closedUntil("2026-12-09", TODAY)).toBeNull();
  });

  it("switches off at midnight in Poland, not at midnight UTC", () => {
    // Winter: 23:59:59 on the 10th in Warsaw is 22:59:59 UTC, 00:00 on the 11th is 23:00 UTC.
    const lastSecond = warsawToday(new Date("2026-12-10T22:59:59Z"));
    const nextDay = warsawToday(new Date("2026-12-10T23:00:00Z"));

    expect(closedUntil("2026-12-10", lastSecond)).toBe("2026-12-10");
    expect(closedUntil("2026-12-10", nextDay)).toBeNull();
    // Summer: 22:00 UTC is already the next day in Warsaw.
    expect(warsawToday(new Date("2026-07-10T21:59:59Z"))).toBe("2026-07-10");
    expect(warsawToday(new Date("2026-07-10T22:00:00Z"))).toBe("2026-07-11");
  });
});

describe("maxUnavailableUntil", () => {
  it("is the same day a year later", () => {
    expect(maxUnavailableUntil("2026-12-10")).toBe("2027-12-10");
    expect(maxUnavailableUntil("2026-01-01")).toBe("2027-01-01");
  });

  it("turns 29 February into 28 February of the next year, as the database does", () => {
    expect(maxUnavailableUntil("2028-02-29")).toBe("2029-02-28");
    // A leap day one year later exists: no shift.
    expect(maxUnavailableUntil("2027-02-28")).toBe("2028-02-28");
    expect(maxUnavailableUntil("2031-03-31")).toBe("2032-03-31");
  });

  it("refuses a value that is not a calendar day", () => {
    expect(() => maxUnavailableUntil("2026-13-01")).toThrow(RangeError);
    expect(() => maxUnavailableUntil("jutro")).toThrow(RangeError);
  });
});

describe("texts of the dates", () => {
  it("writes a day in words", () => {
    expect(formatUnavailableDay("2027-03-15")).toBe("15 marca 2027");
    expect(formatUnavailableDay("2027-01-02")).toBe("2 stycznia 2027");
    expect(closedHeading("2027-03-15")).toBe("Tymczasowo zamknięte do 15 marca 2027");
    expect(closedBadge("2027-03-15")).toBe("Zamknięte do 15 marca 2027");
  });

  it("refuses a value that is not a calendar day", () => {
    expect(() => formatUnavailableDay("2027-02-30")).toThrow(RangeError);
    expect(() => formatUnavailableDay("2027-00-10")).toThrow(RangeError);
  });
});

describe("normalizeUnavailableMessage", () => {
  it("makes one paragraph", () => {
    expect(normalizeUnavailableMessage("  Pierwsze.\r\n\r\n  Drugie.\rTrzecie. ")).toBe(
      "Pierwsze. Drugie. Trzecie.",
    );
  });
});

describe("isUnavailableReason", () => {
  it("knows the four reasons", () => {
    for (const reason of ["works", "seasonal", "hazard", "other"]) {
      expect(isUnavailableReason(reason)).toBe(true);
    }

    expect(isUnavailableReason("closed")).toBe(false);
    expect(isUnavailableReason(null)).toBe(false);
  });
});

describe("validateUnavailability", () => {
  const input = (until: unknown, reason: unknown = "works", message: unknown = MESSAGE) => ({
    until,
    reason,
    message,
  });

  it("accepts today, a year ahead and anything between", () => {
    for (const day of [TODAY, "2027-03-15", "2027-12-10"]) {
      expect(validateUnavailability(input(day), TODAY, null)).toEqual({
        ok: true,
        value: { until: day, reason: "works", message: MESSAGE },
      });
    }
  });

  it("refuses yesterday and a day beyond a year, naming the date", () => {
    for (const day of ["2026-12-09", "2027-12-11"]) {
      expect(validateUnavailability(input(day), TODAY, null)).toEqual({
        ok: false,
        errors: ["unavailableUntil"],
      });
    }
  });

  it("refuses a date that is missing, not a text or not a calendar day", () => {
    for (const day of [null, undefined, 5, "", "2027-02-30", "15.03.2027"]) {
      expect(validateUnavailability(input(day), TODAY, null)).toEqual({
        ok: false,
        errors: ["unavailableUntil"],
      });
    }
  });

  it("lets a stored day that has expired stay while the text changes", () => {
    expect(validateUnavailability(input("2026-11-01"), TODAY, "2026-11-01").ok).toBe(true);
    expect(validateUnavailability(input("2026-11-01"), TODAY, "2026-11-02").ok).toBe(false);
  });

  it("refuses an unknown reason", () => {
    expect(validateUnavailability(input(TODAY, "closed"), TODAY, null)).toEqual({
      ok: false,
      errors: ["unavailableReason"],
    });
    expect(validateUnavailability(input(TODAY, null), TODAY, null).ok).toBe(false);
  });

  it("checks the length of the message after normalizing it", () => {
    const text = (length: number) => "a".repeat(length);

    expect(validateUnavailability(input(TODAY, "works", text(9)), TODAY, null).ok).toBe(false);
    expect(validateUnavailability(input(TODAY, "works", text(10)), TODAY, null).ok).toBe(true);
    expect(validateUnavailability(input(TODAY, "works", text(280)), TODAY, null).ok).toBe(true);
    expect(validateUnavailability(input(TODAY, "works", text(281)), TODAY, null).ok).toBe(false);
    // Blanks around the text do not count.
    expect(validateUnavailability(input(TODAY, "works", `  ${text(9)}  `), TODAY, null).ok).toBe(
      false,
    );
    expect(validateUnavailability(input(TODAY, "works", 7), TODAY, null)).toEqual({
      ok: false,
      errors: ["unavailableMessage"],
    });
    expect(validateUnavailability(input(TODAY, "works", `${text(12)}\u0000`), TODAY, null).ok).toBe(
      false,
    );
  });

  it("refuses invisible formatting and control characters in the message", () => {
    for (const mark of ["​", "‮", "⁦", "﻿", "\u0007", "\u0085", "­", "\uD800"]) {
      expect(
        validateUnavailability(input(TODAY, "works", `Remont${mark} potrwa dłużej.`), TODAY, null),
      ).toEqual({ ok: false, errors: ["unavailableMessage"] });
    }

    // Line breaks stay (they become one space).
    expect(
      validateUnavailability(input(TODAY, "works", "Remont\r\npotrwa dłużej."), TODAY, null).ok,
    ).toBe(true);
  });

  it("does not count fillers and the empty Braille pattern as characters of the message", () => {
    for (const hidden of ["⠀", "ㅤ", "ᅟᅠ", "ﾠ", "͏"]) {
      // Long enough to pass the length alone, but nothing visible.
      expect(validateUnavailability(input(TODAY, "works", hidden.repeat(20)), TODAY, null)).toEqual(
        {
          ok: false,
          errors: ["unavailableMessage"],
        },
      );
      expect(
        validateUnavailability(input(TODAY, "works", `Remont${hidden.repeat(10)}`), TODAY, null).ok,
      ).toBe(false);
    }
    // Masked addresses, full width letters and emoji stay allowed (plain text, no link).
    for (const plain of [
      "Pisz: x[.]pl lub hxxp://x",
      "ａｂｃｄｅｆｇｈｉｊｋ",
      "Remont 🏗️ do wiosny",
    ]) {
      expect(validateUnavailability(input(TODAY, "works", plain), TODAY, null).ok).toBe(true);
    }
  });

  it("counts characters, not UTF-16 units, as the database does", () => {
    // Five emoji are ten UTF-16 units but five characters: too short for the database check.
    expect(validateUnavailability(input(TODAY, "works", "😀".repeat(5)), TODAY, null)).toEqual({
      ok: false,
      errors: ["unavailableMessage"],
    });
    expect(validateUnavailability(input(TODAY, "works", "😀".repeat(10)), TODAY, null).ok).toBe(
      true,
    );
    // 280 emoji are 560 units but exactly the limit; 281 is over it.
    expect(validateUnavailability(input(TODAY, "works", "😀".repeat(280)), TODAY, null).ok).toBe(
      true,
    );
    expect(validateUnavailability(input(TODAY, "works", "😀".repeat(281)), TODAY, null).ok).toBe(
      false,
    );
    expect(unavailableMessageLength("  😀😀\n\n😀  ")).toBe(4);
  });

  it("refuses links and e-mail addresses in the message", () => {
    for (const message of [
      "Szczegóły: http://example.org/remont",
      "Szczegóły: HTTPS://example.org/remont",
      "Szczegóły na www.example.org prosimy",
      "Pytania: jan.kowalski@example.org prosimy",
    ]) {
      expect(validateUnavailability(input(TODAY, "works", message), TODAY, null)).toEqual({
        ok: false,
        errors: ["unavailableMessage"],
      });
    }

    // An at sign without a name on both sides is not an address.
    expect(
      validateUnavailability(input(TODAY, "works", "Zamknięte @ do odwołania"), TODAY, null).ok,
    ).toBe(true);
  });

  it("collects every refused field", () => {
    expect(validateUnavailability(input(null, "x", "krótki"), TODAY, null)).toEqual({
      ok: false,
      errors: ["unavailableUntil", "unavailableReason", "unavailableMessage"],
    });
  });
});

describe("mergeUnavailability", () => {
  const NONE = { until: null, reason: null, message: null } as const;
  const STORED = { until: "2027-01-15", reason: "works", message: MESSAGE } as const;
  const EXPIRED = { until: "2026-11-01", reason: "works", message: MESSAGE } as const;

  it("changes nothing when the request has no closure key", () => {
    expect(mergeUnavailability({ name: "Zamek" }, STORED, TODAY)).toEqual({ kind: "unchanged" });
    expect(mergeUnavailability({}, EXPIRED, TODAY)).toEqual({ kind: "unchanged" });
    expect(mergeUnavailability({}, NONE, TODAY)).toEqual({ kind: "unchanged" });
  });

  it("takes the closure away when every key is null (a key present with null is not 'absent')", () => {
    expect(
      mergeUnavailability(
        { unavailableUntil: null, unavailableReason: null, unavailableMessage: null },
        STORED,
        TODAY,
      ),
    ).toEqual({ kind: "clear" });
    // One null key is enough when the others are empty already, or are null as well.
    expect(
      mergeUnavailability(
        { unavailableUntil: null, unavailableReason: null, unavailableMessage: null },
        EXPIRED,
        TODAY,
      ),
    ).toEqual({ kind: "clear" });
  });

  it("changes nothing when an empty state is cleared again", () => {
    expect(
      mergeUnavailability(
        { unavailableUntil: null, unavailableReason: null, unavailableMessage: null },
        NONE,
        TODAY,
      ),
    ).toEqual({ kind: "unchanged" });
  });

  it("merges a single key with the stored values", () => {
    expect(
      mergeUnavailability({ unavailableMessage: "Remont potrwa dłużej." }, STORED, TODAY),
    ).toEqual({
      kind: "set",
      value: { until: "2027-01-15", reason: "works", message: "Remont potrwa dłużej." },
    });
    expect(mergeUnavailability({ unavailableUntil: "2027-02-01" }, STORED, TODAY)).toMatchObject({
      kind: "set",
      value: { until: "2027-02-01" },
    });
  });

  it("sets a closure on a place without one only when all parts are there", () => {
    expect(
      mergeUnavailability(
        {
          unavailableUntil: "2027-02-01",
          unavailableReason: "hazard",
          unavailableMessage: MESSAGE,
        },
        NONE,
        TODAY,
      ),
    ).toEqual({
      kind: "set",
      value: { until: "2027-02-01", reason: "hazard", message: MESSAGE },
    });
    expect(mergeUnavailability({ unavailableUntil: "2027-02-01" }, NONE, TODAY)).toEqual({
      kind: "invalid",
      errors: ["unavailableReason", "unavailableMessage"],
    });
  });

  it("reports an invalid day and keeps an expired day that is not changed", () => {
    expect(mergeUnavailability({ unavailableUntil: "2026-12-01" }, STORED, TODAY)).toEqual({
      kind: "invalid",
      errors: ["unavailableUntil"],
    });
    expect(
      mergeUnavailability({ unavailableMessage: "Remont potrwa dłużej." }, EXPIRED, TODAY),
    ).toMatchObject({
      kind: "set",
      value: { until: "2026-11-01" },
    });
  });
});
