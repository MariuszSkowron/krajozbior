import type { MetadataRoute } from "next";
import { afterEach, describe, expect, it, vi } from "vitest";

import robots, { SEARCH_BOTS, TRAINING_BOTS } from "@/app/robots";

function groups(rules: MetadataRoute.Robots["rules"]) {
  return Array.isArray(rules) ? rules : [rules];
}

function agentsOf(rule: { userAgent?: string | string[] }): string[] {
  return [rule.userAgent ?? []].flat();
}

describe("robots.txt", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("blocks the robots that train models (the terms reserve text and data mining)", () => {
    const blocking = groups(robots().rules).filter((rule) => rule.disallow === "/");

    expect(blocking).toHaveLength(1);
    expect(agentsOf(blocking[0]!).sort()).toEqual(
      [
        "GPTBot",
        "Google-Extended",
        "CCBot",
        "ClaudeBot",
        "Applebot-Extended",
        "meta-externalagent",
        "Bytespider",
      ].sort(),
    );
    expect(blocking[0]!.allow).toBeUndefined();
  });

  it("lets the search and citing robots in, with the same closed private paths as everyone", () => {
    const open = groups(robots().rules).find((rule) => rule.allow === "/");

    expect(open).toBeDefined();
    for (const bot of [
      "OAI-SearchBot",
      "ChatGPT-User",
      "PerplexityBot",
      "Perplexity-User",
      "Claude-SearchBot",
      "Claude-User",
      "Googlebot",
      "Bingbot",
      "*",
    ]) {
      expect(agentsOf(open!)).toContain(bot);
    }
    expect(
      agentsOf(open!).some((agent) => (TRAINING_BOTS as readonly string[]).includes(agent)),
    ).toBe(false);
    expect(SEARCH_BOTS).toHaveLength(8);
  });

  it("closes the private areas, the API, the account pages and the result pages of a phrase", () => {
    const open = groups(robots().rules).find((rule) => rule.allow === "/");
    const disallow = [open!.disallow ?? []].flat();

    for (const path of ["/my/", "/curator/", "/admin/", "/api/", "/witaj", "/places/*/report"]) {
      expect(disallow).toContain(path);
    }
    // `noindex` of the result pages works only when a robot may open them.
    expect(disallow).not.toContain("/search?q=");
    expect(disallow.some((path) => path.startsWith("/search"))).toBe(false);
    // The login page carries `noindex`, which a robot sees only when it may open the page; the
    // images of link previews live under /media/.
    expect(disallow).not.toContain("/login");
    expect(disallow).not.toContain("/media");
    expect(disallow).not.toContain("/");
  });

  it("closes what it should and no public page that begins with the same letters", () => {
    const open = groups(robots().rules).find((rule) => rule.allow === "/");
    // A rule is a prefix; `*` stands for any characters (the way a robot reads it).
    const blocked = (path: string) =>
      [open!.disallow ?? []]
        .flat()
        .some((rule) =>
          new RegExp(`^${rule.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}`).test(
            path,
          ),
        );

    for (const path of [
      "/my/stash",
      "/curator/reports",
      "/api/auth/logout",
      "/places/11111111-1111-4111-8111-111111111111/report",
    ]) {
      expect(blocked(path)).toBe(true);
    }
    for (const path of [
      "/places/11111111-1111-4111-8111-111111111111",
      "/places/11111111-1111-4111-8111-111111111111?kolekcja=zamki",
      "/search?q=zamek",
      "/mylnica",
      "/apiary",
      "/adminstracja",
      "/curatorium",
      "/login",
      "/media/p/x/og",
      "/og-default.jpg",
    ]) {
      expect(blocked(path)).toBe(false);
    }
  });

  it("points to the sitemap under the public address from the setting", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://krajozbior.pl");

    expect(robots().sitemap).toBe("https://krajozbior.pl/sitemap.xml");
  });
});
