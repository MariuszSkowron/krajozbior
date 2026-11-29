import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

const { shouldDropResults } = await import("@/app/my/collections/own/own-place-search-input");

describe("shouldDropResults", () => {
  it("drops the results when the field becomes empty while a phrase is applied", () => {
    expect(shouldDropResults("", "Tczew")).toBe(true);
  });

  it("keeps the results while the person is still typing", () => {
    expect(shouldDropResults("Tcz", "Tczew")).toBe(false);
    expect(shouldDropResults("Gniew", "")).toBe(false);
  });

  it("has nothing to drop when no phrase is applied", () => {
    expect(shouldDropResults("", "")).toBe(false);
  });
});
