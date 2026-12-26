import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/features/news/application/public-news", () => ({
  listPublicNews: vi.fn(),
  getPublicNews: vi.fn(),
}));

const { NewsCard } = await import("@/app/news/news-parts");

const base = {
  slug: "jak-zbierac",
  kind: "guide" as const,
  title: "Jak zbierać miejsca",
  lead: "Krótki tekst.",
  publishedAt: new Date("2026-11-20T10:00:00Z"),
  eventStartsOn: null,
  eventEndsOn: null,
  organization: { name: "Krajozbiór — redakcja", slug: "krajozbior-redakcja" },
  verification: "editorial" as const,
};

const show = (cover: { photoId: string; width: number; height: number; altText: string } | null) =>
  renderToStaticMarkup(createElement(NewsCard, { card: { ...base, cover }, featured: false }));

describe("NewsCard", () => {
  it("shows the thumbnail as a decoration, without a credit, with the title as the only link", () => {
    const html = show({ photoId: "abc", width: 1280, height: 853, altText: "Most" });

    expect(html).toContain('src="/media/p/abc/w400"');
    expect(html).toContain('alt=""');
    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain("<figcaption");
    expect(html).not.toContain("Most");
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it("shows a panorama whole", () => {
    expect(show({ photoId: "abc", width: 2000, height: 500, altText: "Pano" })).toMatch(
      /<img class="[^"]*imageWhole/,
    );
  });

  it.each([
    ["square", 1000, 1000],
    ["4:3", 1200, 900],
    ["2:1", 1600, 800],
    ["2.2:1", 1100, 500],
  ])("fills the field with a %s photo, without a blurred copy", (_, width, height) => {
    const html = show({ photoId: "abc", width, height, altText: "x" });

    expect(html).not.toContain("imageWhole");
    expect(html).not.toContain("imageBackdrop");
    expect(html.match(/<img/g)).toHaveLength(1);
  });

  it.each([
    ["portrait", 853, 1280],
    ["very wide", 2000, 800],
  ])("keeps a %s photo whole on the blurred copy", (_, width, height) => {
    const html = show({ photoId: "abc", width, height, altText: "x" });

    expect(html).toContain("imageWhole");
    expect(html).toContain("imageBackdrop");
  });

  it("puts the photo field above the text on a phone, 3:2 on the whole card width", () => {
    const css = readFileSync("src/app/news/news.module.css", "utf8");
    const phone = css.match(/@media \(max-width: 47\.99rem\) \{([\s\S]*?)\n\}/)?.[1] ?? "";

    expect(phone).toMatch(/\.card \.image \{\s*aspect-ratio: 3 \/ 2;\s*\}/);
    expect(phone).not.toContain("grid-template-columns");
  });

  it("keeps the Start thumbnail small, 4:3, at the top of the text", () => {
    const css = readFileSync("src/app/home/home-sections.module.css", "utf8");
    const thumb = css.match(/\.newsThumb \{([^}]*)\}/)?.[1] ?? "";
    const row = css.match(/\.newsRow \{([^}]*)\}/)?.[1] ?? "";

    expect(thumb).toContain("aspect-ratio: 4 / 3;");
    expect(thumb).toContain("border-radius: var(--radius-sm);");
    expect(row).toContain("align-items: start;");
  });

  it("fills the free strips of a whole photo with a blurred decorative copy, and only then", () => {
    const whole = show({ photoId: "abc", width: 2000, height: 500, altText: "Pano" });
    const backdrop = whole.match(/<img[^>]*imageBackdrop[^>]*>/)?.[0] ?? "";

    expect(backdrop).toContain('alt=""');
    expect(backdrop).toContain('aria-hidden="true"');
    expect(backdrop).toContain('src="/media/p/abc/w400"');
    expect(whole.match(/<img/g)).toHaveLength(2);

    const cropped = show({ photoId: "abc", width: 1280, height: 853, altText: "Most" });

    expect(cropped).not.toContain("imageBackdrop");
    expect(cropped.match(/<img/g)).toHaveLength(1);
  });

  it("without a photo is a text card: no image field at all, a single link (S-1)", () => {
    const html = show(null);

    expect(html).not.toContain("<img");
    expect(html).not.toMatch(/class="[^"]*\bimage\b/);
    expect(html).toMatch(/<article class="[^"]*plain/);
    expect(html.match(/<a /g)).toHaveLength(1);
  });

  it("with a photo has the image field and is not a text card", () => {
    const html = show({ photoId: "abc", width: 1280, height: 853, altText: "x" });

    expect(html).toMatch(/<div class="[^"]*image/);
    expect(html).not.toMatch(/<article class="[^"]*plain/);
  });

  // Mini-implementacja wyboru pliku przez przeglądarkę: kandydat `srcset` o najmniejszej szerokości
  // pokrywającej szerokość miejsca (`sizes`) razy gęstość ekranu; bez `srcset` jest tylko `src`.
  const REM = 16;
  const picked = (html: string, viewport: number, density: number) => {
    const src = /<img[^>]* src="([^"]+)"/.exec(html)![1]!;
    const srcSet = /srcSet="([^"]+)"|srcset="([^"]+)"/.exec(html);
    const sizes = /sizes="([^"]+)"/.exec(html)?.[1];

    if (srcSet === null || sizes === undefined) {
      return src;
    }

    let slot = 0;

    for (const part of sizes.split(", ")) {
      const query = /^\(min-width: (\d+)rem\) (\d+)rem$/.exec(part);

      if (query === null) {
        slot = viewport - Number(/^calc\(100vw - (\d+)rem\)$/.exec(part)![1]) * REM;
        break;
      }
      if (viewport >= Number(query[1]) * REM) {
        slot = Number(query[2]) * REM;
        break;
      }
    }

    const candidates = (srcSet[1] ?? srcSet[2]!)
      .split(", ")
      .map((entry) => {
        const [url, width] = entry.split(" ");

        return { url: url!, width: Number.parseInt(width!, 10) };
      })
      .sort((x, y) => x.width - y.width);

    return (candidates.find((c) => c.width >= slot * density) ?? candidates.at(-1)!).url;
  };
  const withCover = (featured: boolean) =>
    renderToStaticMarkup(
      createElement(NewsCard, {
        card: { ...base, cover: { photoId: "abc", width: 1280, height: 853, altText: "x" } },
        featured,
      }),
    );

  // Na telefonie pole zdjęcia ma całą szerokość karty, więc przy gęstym ekranie miniatura byłaby
  // rozciągnięta; wszystkie karty wybierają plik tak samo.
  it.each([false, true])(
    "does not stretch the file on a dense phone screen (featured: %s)",
    (featured) => {
      const html = withCover(featured);

      expect(picked(html, 390, 1)).toBe("/media/p/abc/w400");
      expect(picked(html, 390, 2)).toBe("/media/p/abc/main");
      expect(picked(html, 390, 3)).toBe("/media/p/abc/main");
      expect(picked(html, 1440, 1)).toBe("/media/p/abc/w400");
      expect(picked(html, 1440, 2)).toBe("/media/p/abc/main");
    },
  );

  it("does not give the featured card its own photo column (all cards share one field width)", () => {
    const css = readFileSync("src/app/news/news.module.css", "utf8");
    const featuredRules = [...css.matchAll(/(?:^|\n)\s*\.featured\s*\{([^}]*)\}/g)].map(
      (m) => m[1],
    );

    for (const rule of featuredRules) {
      expect(rule).not.toContain("grid-template-columns");
    }
  });

  it("gives no sizes when the file is not larger than the thumbnail", () => {
    const html = show({ photoId: "abc", width: 300, height: 200, altText: "x" });

    expect(html).not.toContain("sizes=");
  });
});
