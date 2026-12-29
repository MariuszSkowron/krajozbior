import { describe, expect, it } from "vitest";

import { formatNewReports, REPORT_DIGEST_DAILY_MAX } from "@/features/reports/domain/digest";

describe("formatNewReports", () => {
  it.each([
    [1, "1 nowe zgłoszenie"],
    [2, "2 nowe zgłoszenia"],
    [4, "4 nowe zgłoszenia"],
    [5, "5 nowych zgłoszeń"],
    [12, "12 nowych zgłoszeń"],
    [22, "22 nowe zgłoszenia"],
    [25, "25 nowych zgłoszeń"],
    [101, "101 nowych zgłoszeń"],
  ])("%i -> %s", (count, text) => {
    expect(formatNewReports(count)).toBe(text);
  });
});

describe("REPORT_DIGEST_DAILY_MAX", () => {
  it("is a positive whole number", () => {
    expect(Number.isInteger(REPORT_DIGEST_DAILY_MAX)).toBe(true);
    expect(REPORT_DIGEST_DAILY_MAX).toBeGreaterThan(0);
  });
});
