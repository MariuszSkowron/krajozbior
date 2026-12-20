import { describe, expect, it } from "vitest";

import { siteUrl } from "@/lib/site-url";

describe("siteUrl", () => {
  it("gives the origin of the configured address, without www and without a trailing slash", () => {
    expect(siteUrl("https://krajozbior.pl")).toBe("https://krajozbior.pl");
    expect(siteUrl("https://krajozbior.pl/")).toBe("https://krajozbior.pl");
    expect(siteUrl(" https://krajozbior.pl/path?x=1 ")).toBe("https://krajozbior.pl");
  });

  it("falls back to the local address when the setting is missing, empty or not an http(s) address", () => {
    expect(siteUrl("")).toBe("http://localhost:3000");
    expect(siteUrl("nie adres")).toBe("http://localhost:3000");
    expect(siteUrl("javascript:alert(1)")).toBe("http://localhost:3000");
  });

  it("reads BETTER_AUTH_URL by default, and gives the local address when it is not set", () => {
    const before = process.env.BETTER_AUTH_URL;

    delete process.env.BETTER_AUTH_URL;
    expect(siteUrl()).toBe("http://localhost:3000");

    process.env.BETTER_AUTH_URL = "https://krajozbior.pl";
    try {
      expect(siteUrl()).toBe("https://krajozbior.pl");
    } finally {
      if (before === undefined) {
        delete process.env.BETTER_AUTH_URL;
      } else {
        process.env.BETTER_AUTH_URL = before;
      }
    }
  });
});
