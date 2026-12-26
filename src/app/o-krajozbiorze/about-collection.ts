import { connection } from "next/server";

import { logReadFailure } from "@/app/request-actor";
import type { CollectionBanner } from "@/features/catalog/application/catalog-types";
import { getPublishedCollection } from "@/features/catalog/application/public-catalog";
import { getCatalogDeps } from "@/features/catalog/infrastructure/catalog-deps";

import { ABOUT_COLLECTION_SLUG } from "./about-collection-slug";

export type AboutCollection = Readonly<{
  href: string;
  slug: string;
  title: string;
  placeCount: number;
  cover: CollectionBanner;
}>;

// Publiczny odczyt, ten sam dla wszystkich. Kolekcja niedostępna, bez okładki albo nieudany
// odczyt daje `null`: strona zostaje wtedy z samym tekstem.
export async function loadAboutCollection(): Promise<AboutCollection | null> {
  await connection();

  try {
    const found = await getPublishedCollection(ABOUT_COLLECTION_SLUG, getCatalogDeps());

    if (found.status !== "ok" || found.value.cover === null) {
      return null;
    }

    const { slug, title, placeCount, cover } = found.value;

    return { href: `/collections/${slug}`, slug, title, placeCount, cover };
  } catch (error) {
    logReadFailure("About collection read", error);

    return null;
  }
}
