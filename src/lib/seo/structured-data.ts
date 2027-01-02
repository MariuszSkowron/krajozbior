import type {
  CollectionBanner,
  PlaceCover,
  PublishedCollection,
  PublishedPlace,
} from "@/features/catalog/application/catalog-types";
import { ogImageUrl } from "@/features/catalog/domain/collection-cover";
import { formatPlaceAddress } from "@/features/catalog/domain/place-address";
import { mapPointUrl } from "@/features/catalog/domain/place-directions";
import { wikidataUrl } from "@/features/catalog/domain/place-sources";
import { CONTACT_EMAIL } from "@/features/legal/domain/legal-pages";
import type { PublicNewsItem } from "@/features/news/application/news-read-types";

import { jsonLd, present, type JsonLdObject } from "./json-ld";
import {
  DEFAULT_PREVIEW_IMAGE,
  PHOTO_PREVIEW_HEIGHT,
  PHOTO_PREVIEW_WIDTH,
  SITE_DESCRIPTION,
  SITE_NAME,
} from "./page-metadata";

// The builders of the structured data of the public pages (SEO PR-C). Each takes the same record
// the page shows to a guest, and the public address of the site (`siteUrl()`), and returns the
// objects of the page. Values match the metadata: the same title, description, image and canonical
// address. The one value no page shows is the LinkedIn profile of the founder (`sameAs`), which the
// owner of the site confirmed for the structured data.

const LANGUAGE = "pl";

function logoUrl(origin: string): string {
  return `${origin}/apple-icon.png`;
}

function publisher(origin: string): JsonLdObject {
  return {
    "@type": "Organization",
    "@id": `${origin}/#organization`,
    name: SITE_NAME,
    logo: { "@type": "ImageObject", url: logoUrl(origin) },
  };
}

/** The person behind the site: the same object on the home page and on „O Krajozbiorze”. */
function founder(origin: string): JsonLdObject {
  return {
    "@type": "Person",
    "@id": `${origin}/o-krajozbiorze#founder`,
    name: "Mariusz Skowron",
    url: "https://mariuszskowron.pl",
    sameAs: "https://www.linkedin.com/in/skowronm",
  };
}

/**
 * A photo with the credit its licence needs. `publicBase` is the configured address (as in the
 * metadata): without it no image is given, so the data never names an address the site does not know.
 */
function imageObject(
  publicBase: string | undefined,
  photo: Readonly<Pick<PlaceCover, "photoId" | "altText" | "authorText" | "licenseUrl">>,
): JsonLdObject | undefined {
  const url = ogImageUrl(publicBase, photo);

  if (url === null) {
    return undefined;
  }

  // The same size as `og:image` (`photoPreviewImage`): the preview file is always 1200×630.
  return {
    "@type": "ImageObject",
    contentUrl: url,
    url,
    width: PHOTO_PREVIEW_WIDTH,
    height: PHOTO_PREVIEW_HEIGHT,
    ...present({
      caption: photo.altText,
      creditText: photo.authorText.trim(),
      license: photo.licenseUrl ?? undefined,
    }),
  };
}

/** The default preview image of the site (as in `og:image`), under the same rule as a photo. */
function defaultImageObject(publicBase: string | undefined): JsonLdObject | undefined {
  const { url: path, width, height } = DEFAULT_PREVIEW_IMAGE;

  if (publicBase === undefined || !URL.canParse(path, publicBase)) {
    return undefined;
  }

  const url = new URL(path, publicBase).href;

  return { "@type": "ImageObject", contentUrl: url, url, width, height };
}

/** The home page: the site and its publisher. A search form exists (`/search?q=`), so the site names it. */
export function homeJsonLd(origin: string): JsonLdObject[] {
  return [
    jsonLd("WebSite", {
      "@id": `${origin}/#website`,
      name: SITE_NAME,
      url: `${origin}/`,
      description: SITE_DESCRIPTION,
      inLanguage: LANGUAGE,
      publisher: publisher(origin),
      potentialAction: {
        "@type": "SearchAction",
        target: { "@type": "EntryPoint", urlTemplate: `${origin}/search?q={search_term_string}` },
        "query-input": "required name=search_term_string",
      },
    }),
    jsonLd("Organization", {
      "@id": `${origin}/#organization`,
      name: SITE_NAME,
      url: `${origin}/`,
      logo: { "@type": "ImageObject", url: logoUrl(origin) },
      email: CONTACT_EMAIL,
      founder: founder(origin),
    }),
  ];
}

/** The page „O Krajozbiorze”: about the organization of the site and its founder. */
export function aboutJsonLd(origin: string, description: string): JsonLdObject {
  return jsonLd("AboutPage", {
    "@id": `${origin}/o-krajozbiorze#page`,
    name: "O Krajozbiorze",
    url: `${origin}/o-krajozbiorze`,
    description,
    inLanguage: LANGUAGE,
    isPartOf: { "@type": "WebSite", "@id": `${origin}/#website` },
    mainEntity: { ...publisher(origin), url: `${origin}/`, founder: founder(origin) },
  });
}

/** A published collection: the page with the list of its places (canonical addresses, in the order of the page). */
export function collectionJsonLd(
  collection: PublishedCollection,
  origin: string,
  publicBase: string | undefined,
): JsonLdObject {
  const cover: CollectionBanner | null = collection.cover;
  const image = cover === null ? undefined : imageObject(publicBase, cover);

  return jsonLd("CollectionPage", {
    name: collection.title,
    url: `${origin}/collections/${collection.slug}`,
    inLanguage: LANGUAGE,
    dateModified: collection.contentUpdatedAt.toISOString(),
    publisher: { "@type": "Organization", name: collection.organization.name },
    isPartOf: { "@type": "WebSite", "@id": `${origin}/#website` },
    ...present({ description: collection.summary.replace(/\s+/g, " ").trim(), image }),
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: collection.places.length,
      itemListElement: collection.places.map((place, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: place.name,
        url: `${origin}/places/${place.id}`,
      })),
    },
  });
}

/**
 * A published place. Always `Place`, never `TouristAttraction`: a place with restricted access
 * and a place of worship must not read as an invitation to enter (D5), and the coordinates are
 * the ones the collection map already shows.
 */
export function placeJsonLd(
  place: PublishedPlace,
  origin: string,
  publicBase: string | undefined,
): JsonLdObject {
  const source = place.source;
  const sameAs: string[] = [];

  if (source?.wikipediaUrl != null) {
    sameAs.push(source.wikipediaUrl);
  }

  if (source?.wikidataQid != null) {
    sameAs.push(wikidataUrl(source.wikidataQid));
  }

  return jsonLd("Place", {
    name: place.name,
    url: `${origin}/places/${place.id}`,
    geo: { "@type": "GeoCoordinates", latitude: place.latitude, longitude: place.longitude },
    hasMap: mapPointUrl(place),
    ...present({
      description: place.description.replace(/\s+/g, " ").trim(),
      address: formatPlaceAddress(place.address),
      image: place.cover === null ? undefined : imageObject(publicBase, place.cover),
      sameAs: sameAs.length === 0 ? undefined : sameAs,
    }),
  });
}

/**
 * A published news item: the article and, for an event with a start day, the event. Only a
 * published item reaches this (a withdrawn or hidden one is a 404), so no event here is cancelled.
 */
export function newsJsonLd(
  item: PublicNewsItem,
  origin: string,
  publicBase: string | undefined,
): JsonLdObject[] {
  const url = `${origin}/news/${item.slug}`;
  const image = item.cover === null ? undefined : imageObject(publicBase, item.cover);
  const organization = { "@type": "Organization", name: item.organization.name };
  const nodes: JsonLdObject[] = [
    jsonLd("NewsArticle", {
      headline: item.title,
      description: item.lead,
      url,
      mainEntityOfPage: url,
      inLanguage: LANGUAGE,
      datePublished: item.publishedAt.toISOString(),
      dateModified: (item.contentUpdatedAt ?? item.publishedAt).toISOString(),
      author: organization,
      publisher: publisher(origin),
      // Google recommends an image for an article; an event takes only the photo of the item.
      ...present({ image: image ?? defaultImageObject(publicBase) }),
    }),
  ];

  // Google needs a location with an address for an event; without a published place that has an
  // address there is no such location, so the item stays a plain article.
  const placeAddress = item.place === null ? "" : formatPlaceAddress(item.place.address).trim();
  if (
    item.kind === "event" &&
    item.eventStartsOn !== null &&
    item.place !== null &&
    placeAddress !== ""
  ) {
    nodes.push(
      jsonLd("Event", {
        name: item.title,
        description: item.lead,
        url,
        startDate: item.eventStartsOn,
        eventStatus: "https://schema.org/EventScheduled",
        eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
        organizer: organization,
        inLanguage: LANGUAGE,
        location: {
          "@type": "Place",
          name: item.place.name,
          url: `${origin}/places/${item.place.id}`,
          address: placeAddress,
        },
        ...present({ endDate: item.eventEndsOn ?? undefined, image }),
      }),
    );
  }

  return nodes;
}
