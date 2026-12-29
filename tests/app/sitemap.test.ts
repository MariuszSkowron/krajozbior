import { describe, expect, it, vi } from "vitest";

import { SITEMAP_MAX_URLS, buildSitemap, staticSitemapPaths } from "@/app/sitemap-entries";

const BASE = "https://krajozbior.pl";
const day = new Date("2026-12-01T10:00:00Z");

function sources(overrides: Partial<Parameters<typeof buildSitemap>[1]> = {}) {
  return {
    catalog: async () => ({
      collections: [
        { slug: "bieszczady-64w3r0", updatedAt: day, regions: ["podkarpackie"] as const },
        {
          slug: "zamki-abc123",
          updatedAt: day,
          regions: ["pomorskie", "kujawsko_pomorskie"] as const,
        },
      ],
      places: [{ id: "11111111-1111-4111-8111-111111111111", updatedAt: day }],
    }),
    news: async () => [{ slug: "jak-zbierac", updatedAt: day }],
    onFailure: vi.fn(),
    ...overrides,
  };
}

describe("the sitemap", () => {
  it("lists the fixed pages, then collections, news and places, with the date of the change", async () => {
    const entries = await buildSitemap(BASE, sources());
    const urls = entries.map((entry) => entry.url);

    expect(urls).toContain(`${BASE}/`);
    expect(urls).toContain(`${BASE}/search`);
    expect(urls).toContain(`${BASE}/search?region=pomorskie`);
    expect(urls).toContain(`${BASE}/search?region=podkarpackie`);
    expect(urls).toContain(`${BASE}/search?region=kujawsko_pomorskie`);
    expect(urls).toContain(`${BASE}/news`);
    expect(urls).toContain(`${BASE}/zrodla`);
    expect(urls).toContain(`${BASE}/o-krajozbiorze`);
    expect(urls).toContain(`${BASE}/regulamin`);
    expect(urls).not.toContain(`${BASE}/regulamin/1.1`);
    expect(entries).toContainEqual({
      url: `${BASE}/collections/bieszczady-64w3r0`,
      lastModified: day,
    });
    expect(entries).toContainEqual({ url: `${BASE}/news/jak-zbierac`, lastModified: day });
    expect(entries).toContainEqual({
      url: `${BASE}/places/11111111-1111-4111-8111-111111111111`,
      lastModified: day,
    });
    // 3 regions with a collection + 2 collections + 1 news item + 1 place.
    expect(entries).toHaveLength(staticSitemapPaths().length + 7);
  });

  it("leaves out the regions that have no public collection (an empty list is a thin page)", async () => {
    const urls = (await buildSitemap(BASE, sources())).map((entry) => entry.url);

    expect(urls).not.toContain(`${BASE}/search?region=lubuskie`);
    expect(urls.filter((url) => url.includes("/search?region="))).toHaveLength(3);
    expect(staticSitemapPaths().some((path) => path.includes("region="))).toBe(false);
  });

  it("has only addresses without private paths and without view parameters", async () => {
    const urls = (await buildSitemap(BASE, sources())).map((entry) => entry.url);

    for (const url of urls) {
      expect(url).not.toMatch(/\/(my|curator|admin|api|login|witaj)(\/|$)/);
      expect(url).not.toMatch(/[?&](widok|stan|zapisz|kolekcja|sprawdz|q|filtr)=/);
    }
  });

  it("still gives the fixed pages and the other part when one read fails", async () => {
    const onFailure = vi.fn();
    const failure = new Error("db down");
    const entries = await buildSitemap(
      BASE,
      sources({
        catalog: async () => {
          throw failure;
        },
        onFailure,
      }),
    );
    const urls = entries.map((entry) => entry.url);

    expect(onFailure).toHaveBeenCalledWith("catalog", failure);
    expect(urls).toContain(`${BASE}/`);
    expect(urls).toContain(`${BASE}/news/jak-zbierac`);
    expect(urls.some((url) => url.includes("/collections/"))).toBe(false);
  });

  it("gives at least the fixed pages when every read fails", async () => {
    const onFailure = vi.fn();
    const entries = await buildSitemap(BASE, {
      catalog: async () => {
        throw new Error("db down");
      },
      news: async () => {
        throw new Error("db down");
      },
      onFailure,
    });

    expect(entries).toHaveLength(staticSitemapPaths().length);
    expect(onFailure).toHaveBeenCalledTimes(2);
  });

  it("never exceeds the 50 000 addresses of the standard", async () => {
    const places = Array.from({ length: SITEMAP_MAX_URLS + 10 }, (_, index) => ({
      id: `p-${index}`,
      updatedAt: day,
    }));
    const entries = await buildSitemap(
      BASE,
      sources({ catalog: async () => ({ collections: [], places }) }),
    );

    expect(entries).toHaveLength(SITEMAP_MAX_URLS);
    expect(SITEMAP_MAX_URLS).toBe(50_000);
  });
});
