import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_PREVIEW_IMAGE,
  HOME_TITLE,
  SITE_DESCRIPTION,
  pageOpenGraph,
  photoPreviewImage,
  previewImageSize,
} from "@/lib/seo/page-metadata";

describe("pageOpenGraph", () => {
  it("adds the shared fields and the default image of the site", () => {
    const { openGraph, twitter } = pageOpenGraph({
      title: "Zamek — Krajozbiór",
      description: "Opis zamku.",
      path: "/places/1",
    });

    expect(openGraph).toEqual({
      type: "website",
      siteName: "Krajozbiór",
      locale: "pl_PL",
      url: "/places/1",
      title: "Zamek — Krajozbiór",
      description: "Opis zamku.",
      images: [
        { url: "/og-default.jpg", width: 1200, height: 630, alt: DEFAULT_PREVIEW_IMAGE.alt },
      ],
    });
    expect(twitter).toEqual({
      card: "summary_large_image",
      title: "Zamek — Krajozbiór",
      description: "Opis zamku.",
      images: [{ url: "/og-default.jpg", alt: DEFAULT_PREVIEW_IMAGE.alt }],
    });
  });

  it("takes the image of the page with its size, and a separate text for the card of X", () => {
    const { openGraph, twitter } = pageOpenGraph({
      title: "t",
      description: "d",
      image: { url: "https://krajozbior.pl/media/p/x/og", width: 900, height: 1200, alt: "Zamek" },
      twitterDescription: "Fot. A, CC BY 4.0",
    });

    expect(openGraph?.images).toEqual([
      { url: "https://krajozbior.pl/media/p/x/og", width: 900, height: 1200, alt: "Zamek" },
    ]);
    expect(twitter).toMatchObject({
      description: "Fot. A, CC BY 4.0",
      images: [{ url: "https://krajozbior.pl/media/p/x/og", alt: "Zamek" }],
    });
  });

  it("leaves out og:url without a path and makes an article of an item with a time of publishing", () => {
    const plain = pageOpenGraph({ title: "t", description: "d" }).openGraph as Record<
      string,
      unknown
    >;
    const article = pageOpenGraph({
      title: "t",
      description: "d",
      publishedTime: "2026-12-01T10:00:00.000Z",
    }).openGraph as Record<string, unknown>;

    expect(plain).not.toHaveProperty("url");
    expect(plain.type).toBe("website");
    expect(article).toMatchObject({ type: "article", publishedTime: "2026-12-01T10:00:00.000Z" });
  });
});

describe("previewImageSize and photoPreviewImage", () => {
  it("scales the long side down to 1200 px like the worker, and never enlarges", () => {
    expect(previewImageSize(2400, 1600)).toEqual({ width: 1200, height: 800 });
    expect(previewImageSize(1600, 2400)).toEqual({ width: 800, height: 1200 });
    expect(previewImageSize(1000, 667)).toEqual({ width: 1000, height: 667 });
  });

  it("gives no image when the address is unknown", () => {
    expect(photoPreviewImage(null, { width: 10, height: 10 }, "a")).toBeNull();
    expect(photoPreviewImage("https://x.pl/og", { width: 600, height: 400 }, "a")).toEqual({
      url: "https://x.pl/og",
      width: 600,
      height: 400,
      alt: "a",
    });
  });
});

describe("the texts and the default image of the site", () => {
  it("has the home title with the words people search for, within a search result", () => {
    expect(HOME_TITLE).toBe("Krajozbiór — kolekcje zabytków i ciekawych miejsc w Polsce");
    expect(HOME_TITLE.length).toBeLessThanOrEqual(60);
    expect(SITE_DESCRIPTION.length).toBeLessThanOrEqual(155);
  });

  it("points to a real JPEG file of 1200×630 in public/", () => {
    const file = readFileSync(`public${DEFAULT_PREVIEW_IMAGE.url}`);

    // SOF0/SOF2 marker: height and width of the JPEG.
    const sof = file.findIndex(
      (byte, index) => byte === 0xff && (file[index + 1] === 0xc0 || file[index + 1] === 0xc2),
    );

    expect(file.subarray(0, 2).toString("hex")).toBe("ffd8");
    expect(file.readUInt16BE(sof + 5)).toBe(DEFAULT_PREVIEW_IMAGE.height);
    expect(file.readUInt16BE(sof + 7)).toBe(DEFAULT_PREVIEW_IMAGE.width);
    expect(file.length).toBeLessThan(300_000);
  });
});
