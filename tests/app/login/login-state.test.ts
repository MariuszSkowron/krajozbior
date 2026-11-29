import { describe, expect, it } from "vitest";

import {
  codeMessage,
  marksFieldsInvalid,
  passwordMessage,
  wasRestoredFromCache,
} from "@/app/login/login-state";

describe("login messages", () => {
  it("separates sentences with a space after the full stop", () => {
    expect(passwordMessage("too_many_attempts")).toBe(
      "Za dużo prób logowania. Spróbuj ponownie za kilka minut.",
    );
    expect(codeMessage("code_too_many_attempts")).toBe(
      "Za dużo prób. Spróbuj ponownie za kilka minut.",
    );
  });

  it("has no full stop glued to the next word in any message", () => {
    const codes = ["invalid_email", "invalid_code", "code_unavailable", "code_too_many_attempts"];
    const all = [passwordMessage("too_many_attempts"), ...codes.map((c) => codeMessage(c))];
    for (const message of all) expect(message).not.toMatch(/\.\p{L}/u);
  });
});

describe("marksFieldsInvalid", () => {
  it("marks the fields only for wrong credentials", () => {
    expect(marksFieldsInvalid("invalid_credentials")).toBe(true);
    expect(marksFieldsInvalid("unavailable")).toBe(false);
    expect(marksFieldsInvalid("too_many_attempts")).toBe(false);
    expect(marksFieldsInvalid(undefined)).toBe(false);
  });
});

describe("wasRestoredFromCache", () => {
  it("is true only for a persisted page", () => {
    expect(wasRestoredFromCache({ persisted: true })).toBe(true);
    expect(wasRestoredFromCache({ persisted: false })).toBe(false);
  });
});
