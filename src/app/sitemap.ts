import type { MetadataRoute } from "next";

import { listSitemapCatalog } from "@/features/catalog/application/public-catalog";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";
import { listSitemapNews } from "@/features/news/application/public-news";
import { getNewsReadDeps } from "@/features/news/infrastructure/news-read-deps";
import { siteUrl } from "@/lib/site-url";

import { logReadFailure } from "./request-actor";
import { SITEMAP_MAX_URLS, buildSitemap } from "./sitemap-entries";

// Read from the database on every request: the image is built without a database and the list
// changes whenever a curator publishes something.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemap(siteUrl(), {
    // `async`, so a throw while the dependencies are built is a rejected promise too.
    catalog: async () => listSitemapCatalog(getCatalogDeps(), SITEMAP_MAX_URLS),
    news: async () => listSitemapNews(SITEMAP_MAX_URLS, getNewsReadDeps()),
    onFailure: (source, error) => logReadFailure(`Sitemap (${source})`, error),
  });
}
