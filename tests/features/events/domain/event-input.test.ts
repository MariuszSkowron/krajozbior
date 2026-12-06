import { describe, expect, it } from "vitest";

import {
  EVENT_DESCRIPTION_MAX_LENGTH,
  EVENT_NAME_MAX_LENGTH,
  EVENT_SCOPES,
  EXPECTED_ATTENDANCES,
  EXPECTED_ATTENDANCE_LABELS,
  attendanceNeedsContact,
  isEventScope,
  isExpectedAttendance,
  validateEventInput,
} from "@/features/events/domain/event-input";

const now = new Date("2027-04-01T10:00:00Z");
const valid = {
  name: "Noc Muzeów",
  description: "Muzea otwarte do późna.",
  startsAt: "2027-05-15T17:00:00Z",
  endsAt: "2027-05-16T00:00:00Z",
  scope: "all_places",
  cardCategory: "culture_night",
  expectedAttendance: "up_to_100",
};

function errorsOf(patch: Record<string, unknown>): readonly string[] {
  const result = validateEventInput({ ...valid, ...patch }, now);

  return result.ok ? [] : result.errors;
}

describe("lists", () => {
  it("knows the scopes and the ranges", () => {
    expect(EVENT_SCOPES.every(isEventScope)).toBe(true);
    expect(EXPECTED_ATTENDANCES.every(isExpectedAttendance)).toBe(true);
    expect(isEventScope("everything")).toBe(false);
    expect(isExpectedAttendance("many")).toBe(false);
    expect(Object.keys(EXPECTED_ATTENDANCE_LABELS)).toEqual([...EXPECTED_ATTENDANCES]);
  });

  it("asks for a contact only from the middle range up", () => {
    expect(attendanceNeedsContact(null)).toBe(false);
    expect(attendanceNeedsContact("up_to_100")).toBe(false);
    expect(attendanceNeedsContact("100_500")).toBe(true);
    expect(attendanceNeedsContact("over_500")).toBe(true);
  });
});

describe("validateEventInput", () => {
  it("accepts a full input and trims the text", () => {
    const result = validateEventInput({ ...valid, name: "  Noc Muzeów  " }, now);

    expect(result).toEqual({
      ok: true,
      value: {
        name: "Noc Muzeów",
        description: "Muzea otwarte do późna.",
        startsAt: new Date(valid.startsAt),
        endsAt: new Date(valid.endsAt),
        scope: "all_places",
        cardCategory: "culture_night",
        expectedAttendance: "up_to_100",
      },
    });
  });

  it("gives the neutral category and no range when they are left out", () => {
    const result = validateEventInput(
      { ...valid, cardCategory: undefined, expectedAttendance: undefined, description: undefined },
      now,
    );

    expect(result).toMatchObject({
      ok: true,
      value: { cardCategory: "krajozbior", expectedAttendance: null, description: null },
    });
  });

  it("turns an empty description into none and joins line breaks", () => {
    expect(validateEventInput({ ...valid, description: "  " }, now)).toMatchObject({
      value: { description: null },
    });
    expect(validateEventInput({ ...valid, description: "a\r\nb" }, now)).toMatchObject({
      value: { description: "a\nb" },
    });
  });

  it("refuses a bad name", () => {
    expect(errorsOf({ name: "ab" })).toEqual(["name"]);
    expect(errorsOf({ name: "x".repeat(EVENT_NAME_MAX_LENGTH + 1) })).toEqual(["name"]);
    expect(errorsOf({ name: "Noc <b>" })).toEqual(["name"]);
    expect(errorsOf({ name: "Noc\nMuzeów" })).toEqual(["name"]);
    expect(errorsOf({ name: 12 })).toEqual(["name"]);
    expect(errorsOf({ name: undefined })).toEqual(["name"]);
  });

  it("refuses a bad description", () => {
    expect(errorsOf({ description: "x".repeat(EVENT_DESCRIPTION_MAX_LENGTH + 1) })).toEqual([
      "description",
    ]);
    expect(errorsOf({ description: "a < b" })).toEqual(["description"]);
    expect(errorsOf({ description: "a‎b" })).toEqual(["description"]);
    expect(errorsOf({ description: 5 })).toEqual(["description"]);
    expect(errorsOf({ description: "x".repeat(EVENT_DESCRIPTION_MAX_LENGTH) })).toEqual([]);
  });

  it("refuses missing or unreadable times", () => {
    expect(errorsOf({ startsAt: "", endsAt: undefined })).toEqual(["startsAt", "endsAt"]);
    expect(errorsOf({ startsAt: "jutro" })).toEqual(["startsAt"]);
    expect(errorsOf({ endsAt: 5 })).toEqual(["endsAt"]);
  });

  it("names the field of each time rule", () => {
    // Under one hour and over 14 days: the end is wrong.
    expect(errorsOf({ endsAt: "2027-05-15T17:30:00Z" })).toEqual(["endsAt"]);
    expect(errorsOf({ endsAt: "2027-06-15T17:00:00Z" })).toEqual(["endsAt"]);
    // More than a year ahead: the start is wrong.
    expect(errorsOf({ startsAt: "2029-01-01T10:00:00Z", endsAt: "2029-01-01T20:00:00Z" })).toEqual([
      "startsAt",
    ]);
    // An end before the start is too short (and is reported once, on the end).
    expect(errorsOf({ endsAt: "2027-05-15T10:00:00Z" })).toEqual(["endsAt"]);
  });

  it("refuses a start that is not in the future", () => {
    expect(errorsOf({ startsAt: "2027-03-31T10:00:00Z", endsAt: "2027-04-01T09:00:00Z" })).toEqual([
      "startsAt",
    ]);
    expect(errorsOf({ startsAt: now.toISOString(), endsAt: "2027-04-01T12:00:00Z" })).toEqual([
      "startsAt",
    ]);
  });

  it("does not repeat the start when it is both far ahead and wrong", () => {
    const result = validateEventInput(
      { ...valid, startsAt: "2020-01-01T10:00:00Z", endsAt: "2020-01-01T09:00:00Z" },
      now,
    );

    expect(result).toEqual({ ok: false, errors: ["endsAt", "startsAt"] });
  });

  it("refuses an unknown scope, category or range", () => {
    expect(errorsOf({ scope: "some" })).toEqual(["scope"]);
    expect(errorsOf({ scope: undefined })).toEqual(["scope"]);
    expect(errorsOf({ cardCategory: "gold" })).toEqual(["cardCategory"]);
    expect(errorsOf({ expectedAttendance: "many" })).toEqual(["expectedAttendance"]);
  });

  it("refuses an input whose limit of a year cannot be computed", () => {
    const result = validateEventInput(valid, new Date(NaN));

    expect(result).toMatchObject({ ok: false });
  });
});
