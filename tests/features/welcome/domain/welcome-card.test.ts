import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { LegendaryCard } from "@/design-system/components/legendary-card";
import { LegendaryCardReveal } from "@/design-system/components/legendary-card-reveal";
import {
  buildWelcomeCard,
  welcomeDestination,
  welcomePath,
} from "@/features/welcome/domain/welcome-card";

describe("buildWelcomeCard", () => {
  it("builds the welcome card with the agreed texts and the day the account was created", () => {
    expect(buildWelcomeCard(new Date("2026-11-29T10:00:00Z"))).toEqual({
      kind: "welcome",
      category: "krajozbior",
      eventName: "Witaj w Krajozbiorze",
      placeName: "Cała Polska przed Tobą",
      collectionTitle: "Karta powitalna",
      dateLabel: "29.11.2026",
    });
  });

  it("writes the date in Warsaw time: just after midnight there is already the next day", () => {
    expect(buildWelcomeCard(new Date("2026-11-29T23:30:00Z")).dateLabel).toBe("30.11.2026");
  });
});

describe("a welcome card says nothing about a legendary card (also for screen readers)", () => {
  const card = buildWelcomeCard(new Date("2026-11-29T10:00:00Z"));

  it("in the card markup (as in the profile)", () => {
    const html = renderToStaticMarkup(createElement(LegendaryCard, { ...card, headingLevel: 3 }));

    expect(html).toContain("Powitalna");
    expect(html).not.toContain("egendarn");
  });

  it("in the scene, sealed and revealed (group label, veil, live region)", () => {
    for (const initialState of ["sealed", "revealed"] as const) {
      const html = renderToStaticMarkup(createElement(LegendaryCardReveal, { card, initialState }));

      expect(html).toContain('aria-label="Karta powitalna: Witaj w Krajozbiorze"');
      expect(html).not.toContain("egendarn");
    }
  });

  it("while an ordinary card still says so", () => {
    const html = renderToStaticMarkup(
      createElement(LegendaryCardReveal, { card: { ...card, kind: undefined } }),
    );

    expect(html).toContain("Karta legendarna: Witaj w Krajozbiorze");
  });
});

describe("welcomeDestination and welcomePath", () => {
  it("keeps a safe same-site path", () => {
    expect(welcomeDestination("/kolekcje/xyz?a=1")).toBe("/kolekcje/xyz?a=1");
    expect(welcomePath("/kolekcje/xyz?a=1&b=2")).toBe(
      "/witaj?dalej=%2Fkolekcje%2Fxyz%3Fa%3D1%26b%3D2",
    );
  });

  it.each([
    "//evil.example",
    "https://evil.example",
    "/\\evil.example",
    "%2f%2fevil.example",
    "/witaj?dalej=%2Fmy",
    "/witaj",
    ["/my", "/x"],
    undefined,
    42,
    "",
  ])("turns %j into the home page", (value) => {
    expect(welcomeDestination(value)).toBe("/");
    expect(welcomePath(value)).toBe("/witaj?dalej=%2F");
  });
});
