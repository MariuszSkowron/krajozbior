import type { MetadataRoute } from "next";

import type { SitemapCollection, SitemapPlace } from "@/features/catalog/application/catalog-types";
import { REGIONS } from "@/features/catalog/domain/collection";
import { LEGAL_PAGES } from "@/features/legal/domain/legal-pages";
import type { SitemapNews } from "@/features/news/application/news-read-types";

// The list of addresses of the sitemap (SEO PR-A), separate from the route file so tests can
// feed it with fake reads. Only public pages in their canonical form (no `?widok=` and the like);
// the current legal documents but not their previous versions.

/** The sitemap standard allows 50 000 addresses in one file. */
export const SITEMAP_MAX_URLS = 50_000;

export type SitemapSources = Readonly<{
  catalog: () => Promise<
    Readonly<{ collections: readonly SitemapCollection[]; places: readonly SitemapPlace[] }>
  >;
  news: () => Promise<readonly SitemapNews[]>;
  /** Called with the name of the source that failed; the sitemap then lacks only that part. */
  onFailure: (source: "catalog" | "news", error: unknown) => void;
}>;

/** Fixed pages: the home page, the list of collections, news, sources, about, the legal texts. */
export function staticSitemapPaths(): readonly string[] {
  return [
    "/",
    "/search",
    "/news",
    "/zrodla",
    "/o-krajozbiorze",
    ...LEGAL_PAGES.map((page) => page.path),
  ];
}

export async function buildSitemap(
  base: string,
  sources: SitemapSources,
): Promise<MetadataRoute.Sitemap> {
  const entries: MetadataRoute.Sitemap = staticSitemapPaths().map((path) => ({
    url: `${base}${path}`,
  }));

  // A failing read leaves out only its own part, so a database error still gives a valid sitemap
  // (decision SEO PR-B: no 503). A robot does not drop an address from its index because a
  // sitemap lacks it, and the next fetch brings the full list; a 503 would only make robots
  // retry later and hide the fixed pages meanwhile. The failure is logged by `onFailure`.
  const [catalog, news] = await Promise.all([
    sources.catalog().catch((error: unknown) => {
      sources.onFailure("catalog", error);

      return { collections: [], places: [] };
    }),
    sources.news().catch((error: unknown) => {
      sources.onFailure("news", error);

      return [];
    }),
  ]);

  // The list of a region is a page worth indexing only when some public collection belongs to it
  // (an empty list would be a thin page); so the regions come from the collections, in the order
  // of `REGIONS`. Without the catalog read the regions are left out with the collections.
  const withCollections = new Set(catalog.collections.flatMap(({ regions }) => regions));

  for (const region of REGIONS.filter((code) => withCollections.has(code))) {
    entries.push({ url: `${base}/search?region=${region}` });
  }
  for (const { slug, updatedAt } of catalog.collections) {
    entries.push({ url: `${base}/collections/${slug}`, lastModified: updatedAt });
  }
  for (const { slug, updatedAt } of news) {
    entries.push({ url: `${base}/news/${slug}`, lastModified: updatedAt });
  }
  for (const { id, updatedAt } of catalog.places) {
    entries.push({ url: `${base}/places/${id}`, lastModified: updatedAt });
  }

  return entries.slice(0, SITEMAP_MAX_URLS);
}
