import { describe, expect, it } from "vitest";

import { closureRejectedField } from "@/features/catalog/infrastructure/postgres-catalog-repository";

// A closure refused by the database names the field the curator has to fix.
describe("closureRejectedField", () => {
  it("names the message for the length check, also wrapped", () => {
    const violation = { code: "23514", constraint: "places_unavailable_message_length" };

    expect(closureRejectedField(violation)).toBe("unavailableMessage");
    expect(closureRejectedField(new Error("wrapped", { cause: violation }))).toBe(
      "unavailableMessage",
    );
  });

  it("names the last day for a check error without a constraint name (the date trigger)", () => {
    expect(closureRejectedField({ code: "23514" })).toBe("unavailableUntil");
    expect(closureRejectedField({ code: "23514", constraint: null })).toBe("unavailableUntil");
    expect(closureRejectedField({ code: "23514", constraint: "" })).toBe("unavailableUntil");
    expect(closureRejectedField(new Error("wrapped", { cause: { code: "23514" } }))).toBe(
      "unavailableUntil",
    );
  });

  it("leaves other constraints and other errors alone", () => {
    expect(
      closureRejectedField({ code: "23514", constraint: "places_unavailability_complete" }),
    ).toBe(null);
    expect(closureRejectedField({ code: "23505", constraint: "places_pkey" })).toBe(null);
    expect(closureRejectedField(new Error("wrapped", { cause: { code: "40001" } }))).toBe(null);
    expect(closureRejectedField(null)).toBe(null);
    expect(closureRejectedField(undefined)).toBe(null);
  });
});
