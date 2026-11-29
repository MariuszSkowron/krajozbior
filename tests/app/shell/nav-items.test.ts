import { describe, expect, it } from "vitest";

import {
  activeGuestHref,
  activeNavHref,
  guestNavItems,
  isCuratorPath,
  navItems,
} from "@/app/shell/nav-items";

describe("pozycje nawigacji", () => {
  it("ma 5 pozycji istniejących ekranów, Aktualności są piąte (Q7, E7-R3)", () => {
    expect(navItems.map((item) => item.href)).toEqual([
      "/",
      "/my/collections",
      "/my/want-to-see",
      "/my",
      "/news",
    ]);
    expect(navItems.at(-1)?.label).toBe("Aktualności");
  });

  it.each([
    ["/", "/"],
    ["/collections/demo", "/my/collections"],
    ["/collections/demo/mapa", "/my/collections"],
    ["/places/abc", "/my/collections"],
    ["/my", "/my"],
    ["/my/collections", "/my/collections"],
    ["/my/want-to-see", "/my/want-to-see"],
    ["/my/reports", "/my"],
    ["/news", "/news"],
    ["/news/jak-zbierac-miejsca", "/news"],
    ["/newsy", null],
    ["/login", null],
    ["/curator", null],
    ["/collectionsx", null],
    ["/my/inne", null],
  ])("bieżąca pozycja dla %s to %s", (pathname, expected) => {
    expect(activeNavHref(pathname)).toBe(expected);
  });

  it("gość ma w nagłówku „Kolekcje” (do wyszukiwania) przed „Aktualnościami”", () => {
    expect(guestNavItems.map((item) => [item.label, item.href])).toEqual([
      ["Kolekcje", "/search"],
      ["Aktualności", "/news"],
    ]);
  });

  it.each([
    ["/search", "/search"],
    ["/collections/demo", "/search"],
    ["/places/abc", "/search"],
    ["/news/jak-zbierac-miejsca", "/news"],
    ["/", null],
    ["/searchx", null],
  ])("bieżący odnośnik gościa dla %s to %s", (pathname, expected) => {
    expect(activeGuestHref(pathname)).toBe(expected);
  });

  it("rozpoznaje trasy panelu kuratora", () => {
    expect(isCuratorPath("/curator")).toBe(true);
    expect(isCuratorPath("/curator/collections/new")).toBe(true);
    expect(isCuratorPath("/curatorx")).toBe(false);
    expect(isCuratorPath("/my")).toBe(false);
  });
});
