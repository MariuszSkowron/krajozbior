import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/llms.txt/route";
import robots from "@/app/robots";
import { llmsText } from "@/lib/seo/llms-text";

describe("/llms.txt", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is Markdown with absolute addresses from the public address setting", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://krajozbior.pl");
    const response = GET();
    const text = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    expect(text.startsWith("# Krajozbiór\n\n> ")).toBe(true);
    const linked = [
      "search",
      "news",
      "zrodla",
      "o-krajozbiorze",
      "zasady",
      "regulamin",
      "sitemap.xml",
    ];

    for (const page of linked) {
      expect(text).toContain(`](https://krajozbior.pl/${page})`);
    }
    expect(text).toContain("- [O Krajozbiorze](https://krajozbior.pl/o-krajozbiorze)\n");
    expect(text).not.toMatch(/\]\((?!https:\/\/krajozbior\.pl\/)/);
  });

  it("says the editors prepare the collections, with no curators or future municipalities", () => {
    const text = llmsText("https://krajozbior.pl");

    expect(text).toContain(
      "Gotowe kolekcje zamków, cerkwi, synagog, wież, rezerwatów i innych miejsc przygotowuje redakcja serwisu. Odkrywcy zapisują kolekcje i potwierdzają wizyty na miejscu.",
    );
    expect(text).not.toMatch(/kurator|gmin|organizacje turystyczne|w przyszłości/i);
  });

  it("starts from the lands and the own map, says what it is not and promises no stamps", () => {
    const text = llmsText("https://krajozbior.pl");

    expect(text).toMatch(/^# Krajozbiór\n\n> Krajozbiór to 89 krain Polski i własna mapa odkrywcy/);
    expect(text).toContain(
      "Krajozbiór nie jest nawigacją, geocachingiem ani przewodnikiem po opuszczonych miejscach.",
    );
    expect(text).not.toMatch(/piecząt|paszport/i);
  });

  it("names the sources of the data about places and of the photos", () => {
    expect(llmsText("https://krajozbior.pl")).toContain(
      "Dane o miejscach pochodzą z Wikidanych, rejestru zabytków Narodowego Instytutu Dziedzictwa, Wikipedii i OpenStreetMap, a zdjęcia z Wikimedia Commons (źródło i licencja przy każdym miejscu).",
    );
  });

  it("cites the terms and keeps open-licence data out of the AI training refusal", () => {
    const text = llmsText("https://krajozbior.pl");

    expect(text).toContain(
      "(regulamin, rozdział 11 ust. 3; zastrzeżenie także w https://krajozbior.pl/.well-known/tdmrep.json). Nie dotyczy to danych na otwartych licencjach, np. z OpenStreetMap i Wikimedia Commons. Treści można cytować z odnośnikiem do strony.",
    );
  });

  it("lists only pages that exist", () => {
    for (const page of ["search", "news", "zrodla", "o-krajozbiorze", "zasady", "regulamin"]) {
      expect(statSync(join(process.cwd(), "src", "app", page)).isDirectory()).toBe(true);
    }
  });

  it("is not closed by robots.txt, like the TDM file", () => {
    const rules = [robots().rules].flat();
    const closed = rules
      .filter((rule) => rule.allow === "/")
      .flatMap((rule) => [rule.disallow ?? []].flat());

    for (const path of ["/llms.txt", "/.well-known/tdmrep.json", "/sitemap.xml"]) {
      expect(closed.some((rule) => path.startsWith(rule.replace(/\*/g, "")))).toBe(false);
    }
  });
});

describe("TDM reservation (TDMRep)", () => {
  it("is declared for the whole site in /.well-known/tdmrep.json", () => {
    const file = JSON.parse(
      readFileSync(join(process.cwd(), "public", ".well-known", "tdmrep.json"), "utf8"),
    );

    expect(file).toEqual([{ location: "/*", "tdm-reservation": 1 }]);
  });

  it("is not replaced by a page: no page sets `other` metadata (shallow merge)", () => {
    const found: string[] = [];
    const walk = (directory: string) => {
      // The entry type comes with the listing (no separate stat before the read).
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);

        if (entry.isDirectory()) {
          walk(path);
        } else if (/\.tsx?$/.test(entry.name) && /^\s*other:/m.test(readFileSync(path, "utf8"))) {
          found.push(path);
        }
      }
    };

    walk(join(process.cwd(), "src", "app"));
    // The layout is the one place that sets it.
    expect(found.map((path) => path.replace(/\\/g, "/").split("/src/app/")[1])).toEqual([
      "layout.tsx",
    ]);
  });
});
