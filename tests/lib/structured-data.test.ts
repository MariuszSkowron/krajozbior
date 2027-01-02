import { describe, expect, it } from "vitest";

import type {
  CollectionBanner,
  PlaceCover,
  PublishedCollection,
  PublishedPlace,
} from "@/features/catalog/application/catalog-types";
import type { PublicNewsItem } from "@/features/news/application/news-read-types";
import {
  aboutJsonLd,
  collectionJsonLd,
  homeJsonLd,
  newsJsonLd,
  placeJsonLd,
} from "@/lib/seo/structured-data";

const ORIGIN = "https://krajozbior.pl";
const BASE = "https://krajozbior.pl";

const photo = {
  photoId: "11111111-1111-4111-8111-111111111111",
  width: 3000,
  height: 2000,
  altText: "Zamek w Lesku",
  title: null,
  authorText: " Jan Kowalski ",
  authorUrl: null,
  sourceUrl: null,
  sourceKind: "commons_import",
  licenseCode: "cc-by-sa-4.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  licenseLabel: "CC BY-SA 4.0",
} satisfies PlaceCover;

const place = {
  id: "22222222-2222-4222-8222-222222222222",
  name: "Zamek w Lesku",
  description: "Zamek  nad Sanem.\nZ XVI wieku.",
  address: "Lesko, gm. Lesko, woj. podkarpackie",
  accessInfo: "",
  accessRestriction: "ruin",
  unavailableUntil: null,
  unavailableReason: null,
  unavailableMessage: null,
  latitude: 49.47,
  longitude: 22.34,
  visitRadiusM: 200,
  organization: { name: "Redakcja", slug: "redakcja" },
  collections: [],
  source: {
    attribution: "Wikidane (CC0)",
    wikipediaUrl: "https://pl.wikipedia.org/wiki/Zamek_w_Lesku",
    wikidataQid: "Q123",
  },
  cover: photo,
} as unknown as PublishedPlace;

describe("homeJsonLd", () => {
  it("describes the site and its publisher with canonical addresses", () => {
    const [site, organization] = homeJsonLd(ORIGIN);

    expect(site).toMatchObject({
      "@type": "WebSite",
      "@id": `${ORIGIN}/#website`,
      url: `${ORIGIN}/`,
      inLanguage: "pl",
      publisher: { "@id": `${ORIGIN}/#organization` },
      potentialAction: {
        target: { urlTemplate: `${ORIGIN}/search?q={search_term_string}` },
      },
    });
    expect(organization).toMatchObject({
      "@type": "Organization",
      "@id": `${ORIGIN}/#organization`,
      name: "Krajozbiór",
      email: "kontakt@krajozbior.pl",
      logo: { "@type": "ImageObject", url: `${ORIGIN}/apple-icon.png` },
      founder: {
        "@type": "Person",
        "@id": `${ORIGIN}/o-krajozbiorze#founder`,
        name: "Mariusz Skowron",
        url: "https://mariuszskowron.pl",
        sameAs: "https://www.linkedin.com/in/skowronm",
      },
    });
    // The same founder on the page „O Krajozbiorze”.
    expect(aboutJsonLd(ORIGIN, "Opis.")).toMatchObject({
      mainEntity: { founder: organization!.founder },
    });
    expect(site).toMatchObject({
      publisher: {
        "@id": `${ORIGIN}/#organization`,
        name: "Krajozbiór",
        logo: { url: `${ORIGIN}/apple-icon.png` },
      },
    });
  });
});

describe("placeJsonLd", () => {
  it("is a Place with coordinates, address, credited image and links to Wikipedia and Wikidata", () => {
    const data = placeJsonLd(place, ORIGIN, BASE);

    expect(data).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Place",
      name: "Zamek w Lesku",
      url: `${ORIGIN}/places/${place.id}`,
      description: "Zamek nad Sanem. Z XVI wieku.",
      address: "Lesko, woj. podkarpackie",
      geo: { "@type": "GeoCoordinates", latitude: 49.47, longitude: 22.34 },
      hasMap: "https://www.google.com/maps/search/?api=1&query=49.47%2C22.34",
      sameAs: ["https://pl.wikipedia.org/wiki/Zamek_w_Lesku", "https://www.wikidata.org/wiki/Q123"],
      image: {
        "@type": "ImageObject",
        contentUrl: `${BASE}/media/p/${photo.photoId}/og?v=2`,
        width: 1200,
        height: 630,
        creditText: "Jan Kowalski",
        license: photo.licenseUrl,
        caption: "Zamek w Lesku",
      },
    });
  });

  it("never claims TouristAttraction, whatever the access", () => {
    expect(placeJsonLd({ ...place, accessRestriction: "none" }, ORIGIN, BASE)["@type"]).toBe(
      "Place",
    );
  });

  it("leaves out what the page does not show", () => {
    const data = placeJsonLd(
      {
        ...place,
        description: "",
        address: "",
        cover: null,
        source: { attribution: "x", wikipediaUrl: null, wikidataQid: null },
      },
      ORIGIN,
      BASE,
    );

    expect(data).not.toHaveProperty("description");
    expect(data).not.toHaveProperty("address");
    expect(data).not.toHaveProperty("image");
    expect(data).not.toHaveProperty("sameAs");
    expect(placeJsonLd({ ...place, source: null }, ORIGIN, BASE)).not.toHaveProperty("sameAs");
  });

  it("gives no image when the site does not know its public address, and no licence without a URL", () => {
    expect(placeJsonLd(place, ORIGIN, undefined)).not.toHaveProperty("image");
    expect(
      placeJsonLd({ ...place, cover: { ...photo, licenseUrl: null } }, ORIGIN, BASE).image,
    ).not.toHaveProperty("license");
  });

  it("serializes the Wikipedia address only when present, Wikidata alone too", () => {
    const data = placeJsonLd(
      { ...place, source: { attribution: "x", wikipediaUrl: null, wikidataQid: "Q9" } },
      ORIGIN,
      BASE,
    );

    expect(data.sameAs).toEqual(["https://www.wikidata.org/wiki/Q9"]);
  });
});

describe("collectionJsonLd", () => {
  const collection = {
    id: "c1",
    slug: "bieszczady-abc123",
    title: "Bieszczady",
    summary: "Góry\n na  końcu Polski.",
    region: "podkarpackie",
    extraRegions: [],
    kind: "land",
    organization: { name: "Redakcja", slug: "redakcja" },
    places: [
      { id: "p1", name: "Zamek w Lesku" },
      { id: "p2", name: "Cerkiew w Smolniku" },
    ],
    placeCount: 2,
    contentUpdatedAt: new Date("2026-12-01T10:00:00Z"),
    cover: { ...photo, placeId: "p1", placeName: "Zamek w Lesku" } satisfies CollectionBanner,
  } as unknown as PublishedCollection;

  it("lists the places in the order of the page under their canonical addresses", () => {
    expect(collectionJsonLd(collection, ORIGIN, BASE)).toMatchObject({
      "@type": "CollectionPage",
      name: "Bieszczady",
      url: `${ORIGIN}/collections/bieszczady-abc123`,
      description: "Góry na końcu Polski.",
      dateModified: "2026-12-01T10:00:00.000Z",
      publisher: { "@type": "Organization", name: "Redakcja" },
      isPartOf: { "@id": `${ORIGIN}/#website` },
      image: { creditText: "Jan Kowalski" },
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: 2,
        itemListElement: [
          { position: 1, name: "Zamek w Lesku", url: `${ORIGIN}/places/p1` },
          { position: 2, name: "Cerkiew w Smolniku", url: `${ORIGIN}/places/p2` },
        ],
      },
    });
  });

  it("omits the summary and the image when there are none", () => {
    const data = collectionJsonLd({ ...collection, summary: "", cover: null }, ORIGIN, BASE);

    expect(data).not.toHaveProperty("description");
    expect(data).not.toHaveProperty("image");
  });
});

describe("newsJsonLd", () => {
  const item = {
    slug: "wiosenne-spotkanie",
    kind: "event",
    title: "Wiosenne spotkanie",
    lead: "Zapraszamy.",
    publishedAt: new Date("2026-12-10T08:00:00Z"),
    eventStartsOn: "2027-04-17",
    eventEndsOn: "2027-04-18",
    organization: { name: "Redakcja", slug: "krajozbior-redakcja" },
    verification: "editorial",
    cover: { ...photo, placeId: "p1", placeName: "Zamek" },
    body: "",
    contentUpdatedAt: new Date("2026-12-11T08:00:00Z"),
    collection: null,
    place: { id: "p1", name: "Latarnia", address: "Lesko, gm. Lesko, woj. podkarpackie" },
  } as unknown as PublicNewsItem;

  it("gives an article and an event with dates, status and the place", () => {
    const [article, event] = newsJsonLd(item, ORIGIN, BASE);

    expect(article).toMatchObject({
      "@type": "NewsArticle",
      headline: "Wiosenne spotkanie",
      url: `${ORIGIN}/news/wiosenne-spotkanie`,
      datePublished: "2026-12-10T08:00:00.000Z",
      dateModified: "2026-12-11T08:00:00.000Z",
      author: { name: "Redakcja" },
      publisher: {
        "@id": `${ORIGIN}/#organization`,
        name: "Krajozbiór",
        logo: { "@type": "ImageObject", url: `${ORIGIN}/apple-icon.png` },
      },
    });
    expect(event).toMatchObject({
      "@type": "Event",
      startDate: "2027-04-17",
      endDate: "2027-04-18",
      eventStatus: "https://schema.org/EventScheduled",
      eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
      location: {
        "@type": "Place",
        name: "Latarnia",
        url: `${ORIGIN}/places/p1`,
        address: "Lesko, woj. podkarpackie",
      },
      organizer: { name: "Redakcja" },
    });
  });

  it("an item that is not an event is only an article; modified falls back to published", () => {
    const nodes = newsJsonLd(
      {
        ...item,
        kind: "guide",
        eventStartsOn: null,
        eventEndsOn: null,
        contentUpdatedAt: null,
        cover: null,
      },
      ORIGIN,
      BASE,
    );

    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ dateModified: "2026-12-10T08:00:00.000Z" });
  });

  it("an article without a cover gets the default preview image under the full address", () => {
    const [article, event] = newsJsonLd({ ...item, cover: null }, ORIGIN, BASE);

    expect(article!.image).toMatchObject({
      "@type": "ImageObject",
      url: `${ORIGIN}/og-default.jpg`,
      contentUrl: `${ORIGIN}/og-default.jpg`,
      width: 1200,
      height: 630,
    });
    expect(event).not.toHaveProperty("image");
  });

  it("an article gives no image, default or cover, when the public address is not known", () => {
    for (const publicBase of [undefined, " ", "not an address"]) {
      for (const cover of [item.cover, null]) {
        expect(newsJsonLd({ ...item, cover }, ORIGIN, publicBase)[0]).not.toHaveProperty("image");
      }
    }
  });

  it("an event without a start day is only an article", () => {
    expect(newsJsonLd({ ...item, eventStartsOn: null }, ORIGIN, BASE)).toHaveLength(1);
  });

  it("an event without an end day has no end date", () => {
    const event = newsJsonLd({ ...item, eventEndsOn: null }, ORIGIN, BASE)[1]!;

    expect(event).not.toHaveProperty("endDate");
  });

  it("an event without a published place is only an article (no location, no unknown address)", () => {
    const nodes = newsJsonLd({ ...item, place: null }, ORIGIN, BASE);

    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ "@type": "NewsArticle" });
    expect(JSON.stringify(nodes)).not.toContain("Lesko");
  });

  it("an event at a place without an address is only an article (never an empty address)", () => {
    const nodes = newsJsonLd({ ...item, place: { ...item.place!, address: "" } }, ORIGIN, BASE);

    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({ "@type": "NewsArticle" });
    expect(JSON.stringify(nodes)).not.toContain('"address"');
  });
});
