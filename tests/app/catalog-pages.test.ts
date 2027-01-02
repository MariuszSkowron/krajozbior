import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SITE_DESCRIPTION } from "@/lib/seo/page-metadata";

import { jsonLdOf, withoutJsonLd } from "../support/json-ld-html";

const mocks = vi.hoisted(() => ({
  collection: vi.fn(),
  related: vi.fn(),
  place: vi.fn(),
  actor: vi.fn(),
  visited: vi.fn(),
  kinds: vi.fn(),
  progress: vi.fn(),
  wanted: vi.fn(),
  collectionEvents: vi.fn(),
  placeEvents: vi.fn(),
  cardsOfCollection: vi.fn(),
  held: vi.fn(),
}));

vi.mock("@/features/events/infrastructure/events-read-deps", () => ({
  getEventsReadDeps: () => ({}),
}));
vi.mock("@/features/events/application/public-events", () => ({
  listCollectionEvents: mocks.collectionEvents,
  // The view of a place has `others` (PW-1); a test that does not care leaves it out.
  getPlaceEvents: async (...args: unknown[]) => {
    const view = await mocks.placeEvents(...args);

    return view === null ? null : { others: [], ...view };
  },
}));
vi.mock("@/features/catalog/application/public-catalog", () => ({
  getPublishedCollection: mocks.collection,
  listRelatedCollections: mocks.related,
  getPublishedPlace: mocks.place,
}));
vi.mock("@/features/catalog/infrastructure/catalog-deps", () => ({ getCatalogDeps: () => ({}) }));
vi.mock("@/app/request-actor", () => ({
  logReadFailure: vi.fn(),
  getRequestActor: mocks.actor,
  loginHref: (path: string) => `/login?returnTo=${encodeURIComponent(path)}`,
  signupHref: (path: string) => `/login/zaloz-konto?returnTo=${encodeURIComponent(path)}`,
}));
vi.mock("@/features/visits/application/mark-past-visits", () => ({
  getMyVisitOfPlace: mocks.visited,
  listMyVisitKindsOfCollection: mocks.kinds,
}));
vi.mock("@/features/album/application/saved-collections", () => ({
  getCollectionProgress: mocks.progress,
}));
vi.mock("@/features/album/infrastructure/album-deps", () => ({ getAlbumDeps: () => ({}) }));
vi.mock("@/features/cards/application/cards", () => ({
  listMyCardsOfCollection: mocks.cardsOfCollection,
  listMyHeldEventIds: mocks.held,
}));
vi.mock("@/features/cards/infrastructure/cards-deps", () => ({ getCardsDeps: () => ({}) }));
// The client parts need an app router only for `router.refresh()` after a click.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: () => undefined }),
}));
vi.mock("@/features/visits/infrastructure/visit-deps", () => ({ getVisitDeps: () => ({}) }));
vi.mock("@/features/want-to-see/application/want-to-see", () => ({ isWantedPlace: mocks.wanted }));
vi.mock("@/features/want-to-see/infrastructure/want-to-see-deps", () => ({
  getWantToSeeDeps: () => ({}),
}));

const { CatalogError } = await import("@/app/catalog-error");
const collectionPage = await import("@/app/collections/[slug]/page");
const placePage = await import("@/app/places/[placeId]/page");

const placeId = "22222222-2222-4222-8222-222222222222";

const collection = {
  id: "c1",
  slug: "kolekcja-a1b2c3",
  title: "Wieże <Tczewa>",
  summary: "Krótki opis",
  region: "pomorskie",
  extraRegions: [] as string[],
  kind: "theme",
  organization: { name: "Gmina A", slug: "gmina-a" },
  places: [
    {
      id: placeId,
      name: "Most",
      address: "Tczew",
      position: 1,
      latitude: 54.09,
      longitude: 18.79,
      thumb: null,
    },
  ],
  placeCount: 1,
  contentUpdatedAt: new Date("2026-11-18T10:00:00Z"),
  cover: null,
};

const place = {
  id: placeId,
  name: "Most Tczewski",
  description: "Opis",
  address: "Tczew",
  accessInfo: "Od rynku",
  accessRestriction: "none",
  latitude: 54,
  longitude: 18,
  visitRadiusM: 200,
  organization: { name: "Gmina A", slug: "gmina-a" },
  collections: [
    {
      id: "5b0c1f7e-3d2a-4c58-9e61-7a4b8d2c1e90",
      slug: "kolekcja-a1b2c3",
      title: "Wieże Tczewa",
      region: "pomorskie",
      extraRegions: [],
      position: 2,
      placeCount: 13,
      contentUpdatedAt: new Date("2026-11-22T10:00:00Z"),
      cover: {
        photoId: "9c1d4e63-8d52-4c8f-8e1b-2d3e4f5a6b7c",
        width: 1200,
        height: 800,
        altText: "Most",
      },
    },
  ],
  source: null,
  descriptionReferences: [],
  cover: null,
};

// Each case uses its own address: the pages read through React's per-request cache.
let counter = 0;
const next = () => `adres-${(counter += 1)}`;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.collection.mockReset();
  // Default: no related collections (the page of a collection looks as before the second layer).
  mocks.related.mockReset().mockResolvedValue([]);
  mocks.place.mockReset();
  mocks.visited.mockReset();
  mocks.kinds.mockReset();
  mocks.progress.mockReset();
  mocks.wanted.mockReset();
  mocks.collectionEvents.mockReset().mockResolvedValue([]);
  // Default: the explorer has no cards of the collection (the section is covered in collection-cards.test.ts).
  mocks.cardsOfCollection.mockReset().mockResolvedValue({ status: "ok", value: [] });
  // Default: the explorer holds no card of any event.
  mocks.held.mockReset().mockResolvedValue({ status: "ok", value: new Set() });
  mocks.placeEvents.mockReset().mockResolvedValue({ exclusion: "none", events: [] });
  // Default: the session lookup fails, so the page shows only the public part.
  mocks.actor.mockReset().mockRejectedValue(new Error("no session"));
});

describe("public catalog pages", () => {
  it("are rendered on every request", () => {
    expect(collectionPage.dynamic).toBe("force-dynamic");
    expect(placePage.dynamic).toBe("force-dynamic");
  });

  it("name every voivodeship of a collection in the heading, the main one first", async () => {
    mocks.collection.mockResolvedValue({
      status: "ok",
      value: { ...collection, region: "dolnoslaskie", extraRegions: ["opolskie"] },
    });

    const html = renderToStaticMarkup(
      await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    );

    expect(html).toContain("Kolekcja · Dolnośląskie · Opolskie");
  });

  it("show a collection with region, organization and places linking to place pages", async () => {
    mocks.collection.mockResolvedValue({ status: "ok", value: collection });

    const html = renderToStaticMarkup(
      await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    );

    expect(html).toContain("Wieże &lt;Tczewa&gt;");
    expect(html).toContain("Kolekcja · Pomorskie");
    expect(html).toContain("Kurator: Gmina A");
    expect(html).toContain("1 miejsce · aktualizacja 18.11.2026");
    // The number of places is on the screen once (UX-08): not again in the list heading.
    expect(html).not.toMatch(/Miejsca w kolekcji \(\d+\)/);
    expect(html.match(/1 miejsce/g)).toHaveLength(1);
    expect(html).toContain(`href="/places/${placeId}?kolekcja=${collection.slug}"`);
    expect(html).toContain(">Miejsca w kolekcji</h2>");
  });

  it("open the place from the cover credit in the context of the collection, like a card", async () => {
    mocks.collection.mockResolvedValue({
      status: "ok",
      value: {
        ...collection,
        cover: {
          photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
          width: 1280,
          height: 853,
          altText: "Most",
          title: null,
          authorText: "Fikcyjny Autor",
          authorUrl: null,
          sourceUrl: null,
          sourceKind: "own",
          licenseCode: "cc-by-4.0",
          licenseUrl: null,
          licenseLabel: "CC BY 4.0",
          placeId,
          placeName: "Most Tczewski",
        },
      },
    });

    const html = renderToStaticMarkup(
      await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    );
    const caption = html.match(/<figcaption[\s\S]*?<\/figcaption>/)?.[0] ?? "";

    expect(caption).toContain(`href="/places/${placeId}?kolekcja=${collection.slug}"`);
  });

  it("show a thumbnail on the card of a place that has a photo, and none on a card without", async () => {
    const photoId = "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b";
    const withPhoto = {
      ...collection.places[0],
      thumb: { photoId, width: 1280, height: 853 },
    };

    mocks.collection.mockResolvedValue({
      status: "ok",
      value: { ...collection, places: [withPhoto] },
    });

    const html = renderToStaticMarkup(
      await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    );

    expect(html).toContain(`src="/media/p/${photoId}/w400"`);
    expect(html).toContain('width="1280"');
    expect(html).toContain('alt=""');

    mocks.collection.mockResolvedValue({ status: "ok", value: collection });

    const plain = renderToStaticMarkup(
      await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    );

    expect(plain).not.toContain("/media/p/");
    expect(plain).not.toContain("<img");
  });

  it("title a collection page with its name, and a missing one with nothing", async () => {
    mocks.collection.mockResolvedValueOnce({ status: "ok", value: collection });
    expect(
      await collectionPage.generateMetadata({ params: Promise.resolve({ slug: next() }) }),
    ).toMatchObject({
      title: "Wieże <Tczewa> — Krajozbiór",
      description: "Krótki opis",
      alternates: { canonical: "/collections/kolekcja-a1b2c3" },
      // Without a cover the preview gets the default image of the site (SEO PR-B).
      openGraph: {
        title: "Wieże <Tczewa> — Krajozbiór",
        description: "Krótki opis",
        type: "website",
        siteName: "Krajozbiór",
        locale: "pl_PL",
        url: "/collections/kolekcja-a1b2c3",
        images: [{ url: "/og-default.jpg", width: 1200, height: 630 }],
      },
      twitter: { card: "summary_large_image", images: [{ url: "/og-default.jpg" }] },
    });

    mocks.collection.mockResolvedValueOnce({
      status: "ok",
      value: { ...collection, summary: "" },
    });
    const withoutSummary = await collectionPage.generateMetadata({
      params: Promise.resolve({ slug: next() }),
    });

    expect(withoutSummary).toMatchObject({
      title: "Wieże <Tczewa> — Krajozbiór",
      alternates: { canonical: "/collections/kolekcja-a1b2c3" },
      openGraph: { description: SITE_DESCRIPTION },
    });
    // The description of the page stays the one of the layout.
    expect(withoutSummary).not.toHaveProperty("description");

    mocks.collection.mockResolvedValueOnce({ status: "not_found" });
    expect(
      await collectionPage.generateMetadata({ params: Promise.resolve({ slug: next() }) }),
    ).toEqual({});
  });

  it("keeps the whole licence credit in the link preview and trims the summary to fit 200 characters", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://krajozbior.example");
    mocks.collection.mockResolvedValueOnce({
      status: "ok",
      value: {
        ...collection,
        summary: "Bardzo długie streszczenie kolekcji, które opowiada o wielu miejscach. ".repeat(
          6,
        ),
        cover: {
          photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
          width: 1280,
          height: 853,
          altText: "Most Tczewski",
          title: null,
          authorText: "Fikcyjny Autor",
          authorUrl: null,
          sourceUrl: null,
          sourceKind: "commons_import",
          licenseCode: "cc-by-4.0",
          licenseUrl: null,
          licenseLabel: "CC BY 4.0",
          placeId: "p1",
          placeName: "Most",
        },
      },
    });

    const metadata = await collectionPage.generateMetadata({
      params: Promise.resolve({ slug: next() }),
    });
    const description = metadata.openGraph?.description ?? "";

    vi.unstubAllEnvs();
    expect(metadata.alternates?.canonical).toBe("/collections/kolekcja-a1b2c3");
    expect(metadata.openGraph).toMatchObject({
      siteName: "Krajozbiór",
      locale: "pl_PL",
      url: "/collections/kolekcja-a1b2c3",
      images: [{ url: expect.stringContaining("/og"), width: 1200, height: 630, alt: "Most" }],
    });
    expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
    expect(Array.from(description).length).toBeLessThanOrEqual(200);
    expect(description.endsWith("Okładka: fot. Fikcyjny Autor, CC BY 4.0, Wikimedia Commons")).toBe(
      true,
    );
  });

  it("answer a missing collection and a missing place with the 404 page", async () => {
    mocks.collection.mockResolvedValue({ status: "not_found" });
    mocks.place.mockResolvedValue({ status: "not_found" });

    await expect(
      collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining("404") });
    await expect(
      placePage.default({ params: Promise.resolve({ placeId: next() }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining("404") });
  });

  it("throw on a database failure, to the error boundary (a server error, not a 404)", async () => {
    mocks.collection.mockRejectedValue(new Error("db down"));
    mocks.place.mockRejectedValue(new Error("db down"));

    const collectionError = await collectionPage
      .default({ params: Promise.resolve({ slug: next() }) })
      .catch((error: unknown) => error);
    const placeError = await placePage
      .default({ params: Promise.resolve({ placeId: next() }) })
      .catch((error: unknown) => error);

    // A plain error: not the `notFound()` error, which carries a digest.
    expect(collectionError).toBeInstanceOf(Error);
    expect(collectionError).not.toHaveProperty("digest");
    expect(placeError).toBeInstanceOf(Error);
    expect(placeError).not.toHaveProperty("digest");
    expect(
      await placePage.generateMetadata({ params: Promise.resolve({ placeId: next() }) }),
    ).toEqual({});
  });

  it("show the error boundary as a Polish alert without technical details", () => {
    const html = renderToStaticMarkup(createElement(CatalogError, { retry: () => undefined }));

    expect(html).toContain('role="alert"');
    expect(html).toContain("Spróbuj ponownie za chwilę");
    expect(html).toContain("Spróbuj ponownie</button>");
    expect(html).not.toContain("db down");
  });

  it("show the cover of a place with its credit, and no photo block without one (E4-2b)", async () => {
    const cover = {
      photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
      width: 1280,
      height: 853,
      altText: "Most Tczewski",
      title: null,
      authorText: "Fikcyjny Autor",
      authorUrl: null,
      sourceUrl: "https://commons.wikimedia.org/wiki/File:Most.jpg",
      sourceKind: "commons_import",
      licenseCode: "cc-by-4.0",
      licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
      licenseLabel: "CC BY 4.0",
    };

    mocks.place.mockResolvedValueOnce({ status: "ok", value: { ...place, cover } });

    const withCover = renderToStaticMarkup(
      await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
    );

    expect(withCover).toContain(`/media/p/${cover.photoId}/main`);
    expect(withCover).toContain("fot. Fikcyjny Autor");
    expect(withCover).toContain(">CC BY 4.0</a>");

    mocks.place.mockResolvedValueOnce({ status: "ok", value: place });

    const without = renderToStaticMarkup(
      await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
    );

    expect(without).not.toContain("<figure");
    expect(without).not.toContain(`/media/p/${cover.photoId}/`);
  });

  it("leaves the collections block of a place without collections a plain div, not an empty region", async () => {
    mocks.place.mockResolvedValueOnce({ status: "ok", value: { ...place, collections: [] } });

    const html = renderToStaticMarkup(
      await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
    );

    expect(html).not.toMatch(/<section[^>]*class="[^"]*collections/);
    expect(html).not.toContain('id="kolekcje"');
    expect(html).toContain('<div class="');
  });

  it("name the collection from the start page in the head, and ignore an unknown one", async () => {
    const other = { ...place.collections[0]!, slug: "inna-kolekcja", title: "Inna", position: 5 };
    const both = { ...place, collections: [place.collections[0]!, other] };
    const head = async (query: Record<string, string>) => {
      mocks.place.mockResolvedValueOnce({ status: "ok", value: both });

      return renderToStaticMarkup(
        await placePage.default({
          params: Promise.resolve({ placeId: next() }),
          searchParams: Promise.resolve(query),
        }),
      );
    };

    expect(await head({})).toMatch(/Miejsce 2 z 13 · <a [^>]*>Wieże Tczewa<\/a>/);
    expect(await head({ kolekcja: "inna-kolekcja" })).toMatch(
      /Miejsce 5 z 13 · <a href="\/collections\/inna-kolekcja">Inna<\/a>/,
    );
    expect(await head({ kolekcja: "nie-ma-takiej" })).toMatch(
      /Miejsce 2 z 13 · <a [^>]*>Wieże Tczewa<\/a>/,
    );
  });

  it("bring a guest back to the collection of the place after signing in or up", async () => {
    mocks.actor.mockResolvedValue(null);

    const other = { ...place.collections[0]!, id: "c2", slug: "inna-kolekcja", title: "Inna" };
    const both = { ...place, collections: [place.collections[0]!, other] };
    const entrances = async (query: Record<string, string | string[]>) => {
      mocks.place.mockResolvedValueOnce({ status: "ok", value: both });

      const id = next();
      const html = renderToStaticMarkup(
        await placePage.default({
          params: Promise.resolve({ placeId: id }),
          searchParams: Promise.resolve(query),
        }),
      );

      return {
        html,
        login: `href="/login?returnTo=`,
        signup: `href="/login/zaloz-konto?returnTo=`,
      };
    };

    for (const query of [{ kolekcja: "inna-kolekcja" }, { kolekcja: ["inna-kolekcja", "x"] }]) {
      const { html, login, signup } = await entrances(query);
      const back = encodeURIComponent(`/places/${placeId}?kolekcja=inna-kolekcja`);

      expect(html).toContain(`${login}${back}"`);
      expect(html).toContain(`${signup}${back}"`);
    }

    // A value that is not a collection of this place never goes into the return address.
    for (const query of [
      {} as Record<string, string>,
      { kolekcja: "nie-ma-takiej" },
      { kolekcja: "a&sprawdz=1" },
    ]) {
      const { html, login, signup } = await entrances(query);
      const back = encodeURIComponent(`/places/${placeId}`);

      expect(html).toContain(`${login}${back}"`);
      expect(html).toContain(`${signup}${back}"`);
    }
  });

  it("say so when a collection has no places yet", async () => {
    mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, places: [] } });

    const html = renderToStaticMarkup(
      await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    );

    expect(html).toContain("Ta kolekcja nie ma jeszcze miejsc.");
    expect(html).not.toContain("(0)");
    expect(html).not.toContain("<ol");
  });

  it("say so, in short Polish, when the album read fails, and keep the rest of the page", async () => {
    mocks.collection.mockResolvedValue({ status: "ok", value: collection });

    const html = renderToStaticMarkup(
      await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    );

    // getRequestActor is not mocked here, so the personal read throws.
    expect(html).toContain("Nie udało się sprawdzić, czy ta kolekcja jest zapisana.");
    expect(html).not.toContain("Zapisuję kolekcję");
    expect(html).toContain(">Miejsca w kolekcji</h2>");
  });

  it("show a place with address, access, description and its collections", async () => {
    mocks.place.mockResolvedValue({ status: "ok", value: place });

    const html = renderToStaticMarkup(
      await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
    );

    expect(html).toContain("Most Tczewski");
    expect(html).toContain("Od rynku");
    expect(html).toContain('href="/collections/kolekcja-a1b2c3"');
    expect(
      await placePage.generateMetadata({ params: Promise.resolve({ placeId: next() }) }),
    ).toMatchObject({
      title: "Most Tczewski — Krajozbiór",
      // The description of the place, not the slogan of the site.
      description: "Opis",
      // Without `?kolekcja=` and `?sprawdz=`.
      alternates: { canonical: "/places/22222222-2222-4222-8222-222222222222" },
      openGraph: {
        title: "Most Tczewski — Krajozbiór",
        description: "Opis",
        url: "/places/22222222-2222-4222-8222-222222222222",
        images: [{ url: "/og-default.jpg", width: 1200, height: 630 }],
      },
      twitter: { card: "summary_large_image" },
    });
  });

  describe("the preview of a place (SEO PR-B)", () => {
    const cover = {
      photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
      width: 2400,
      height: 1600,
      altText: "Most Tczewski od strony rzeki",
      title: null,
      authorText: "Fikcyjny Autor",
      authorUrl: null,
      sourceUrl: null,
      sourceKind: "commons_import",
      licenseCode: "cc-by-sa-4.0",
      licenseUrl: null,
      licenseLabel: "CC BY-SA 4.0",
    };
    const metadataOf = async (value: object) => {
      mocks.place.mockResolvedValueOnce({ status: "ok", value: { ...place, ...value } });

      return placePage.generateMetadata({ params: Promise.resolve({ placeId: next() }) });
    };

    it("uses the photo of the place, scaled to 1200 px, with the credit after a shortened description", async () => {
      vi.stubEnv("BETTER_AUTH_URL", "https://krajozbior.example");
      const metadata = await metadataOf({
        cover,
        description: "Most na Wiśle, zbudowany w latach 1850–1857, długi i stalowy. ".repeat(8),
      });

      vi.unstubAllEnvs();
      expect(metadata.openGraph?.images).toEqual([
        {
          url: "https://krajozbior.example/media/p/0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b/og?v=2",
          width: 1200,
          height: 630,
          alt: "Most Tczewski od strony rzeki",
        },
      ]);
      const description = metadata.openGraph?.description ?? "";

      expect(Array.from(description).length).toBeLessThanOrEqual(200);
      expect(description.endsWith("Fot. Fikcyjny Autor, CC BY-SA 4.0, Wikimedia Commons")).toBe(
        true,
      );
      expect(description).toContain("Most na Wiśle");
      expect(metadata.description?.length).toBeLessThanOrEqual(155);
      expect(metadata.description?.endsWith("…")).toBe(true);
      expect(metadata.twitter).toMatchObject({ card: "summary_large_image" });
    });

    it("gives a portrait photo the same 1200x630 preview and keeps only the credit when the place has no description", async () => {
      vi.stubEnv("BETTER_AUTH_URL", "https://krajozbior.example");
      const metadata = await metadataOf({
        cover: { ...cover, width: 800, height: 1000 },
        description: "",
      });

      vi.unstubAllEnvs();
      expect(metadata.openGraph?.images).toMatchObject([{ width: 1200, height: 630 }]);
      expect(metadata.openGraph?.description).toBe(
        "Fot. Fikcyjny Autor, CC BY-SA 4.0, Wikimedia Commons",
      );
      expect(metadata).not.toHaveProperty("description");
    });

    it("falls back to the default image and the slogan of the site without a photo and a description", async () => {
      const metadata = await metadataOf({ cover: null, description: "  " });

      expect(metadata.openGraph?.description).toBe(SITE_DESCRIPTION);
      expect(metadata.openGraph?.images).toMatchObject([{ url: "/og-default.jpg" }]);
      expect(metadata).not.toHaveProperty("description");
    });

    it("uses the default image when the site does not know its own address", async () => {
      vi.stubEnv("BETTER_AUTH_URL", "");
      const metadata = await metadataOf({ cover });

      vi.unstubAllEnvs();
      expect(metadata.openGraph?.images).toMatchObject([{ url: "/og-default.jpg" }]);
    });

    it("gives nothing for a missing place", async () => {
      mocks.place.mockResolvedValueOnce({ status: "not_found" });

      expect(
        await placePage.generateMetadata({ params: Promise.resolve({ placeId: next() }) }),
      ).toEqual({});
    });
  });

  describe("events with a special card (E6-2)", () => {
    // Saturday 12 December 2026, 22:00-06:00 Polish time: a night event, over midnight.
    const night = {
      id: "ev-night",
      name: "Noc Muzeów",
      startsAt: new Date("2026-12-12T21:00:00Z"),
      endsAt: new Date("2026-12-13T05:00:00Z"),
      status: "announced" as const,
      scope: "all_places" as const,
      description: null as string | null,
      cardPlaceIds: [placeId] as string[] | null,
    };
    const tenPlaces = Array.from({ length: 10 }, (_, index) => ({
      ...collection.places[0]!,
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      name: `Miejsce ${index}`,
      position: index + 1,
    }));
    const renderCollection = async (value: unknown = collection) => {
      mocks.collection.mockResolvedValue({ status: "ok", value });

      return renderToStaticMarkup(
        await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
      );
    };
    const renderPlace = async () => {
      mocks.place.mockResolvedValue({ status: "ok", value: place });

      return renderToStaticMarkup(
        await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
      );
    };

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-06T11:00:00Z"));
      vi.stubEnv("EVENTS_ANNOUNCE_ENABLED", "true");
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });

    it("gives the collection and the place their structured data (SEO PR-C)", async () => {
      const [collectionBlock, ...rest] = jsonLdOf(await renderCollection());

      expect(rest).toHaveLength(0);
      expect(collectionBlock).toMatchObject({
        "@type": "CollectionPage",
        mainEntity: { numberOfItems: collection.places.length },
      });

      const [placeBlock, ...placeRest] = jsonLdOf(await renderPlace());

      expect(placeRest).toHaveLength(0);
      expect(placeBlock).toMatchObject({ "@type": "Place", name: place.name });
    });

    it("shows the bar on a collection page, the label above the name, with the card and night sentences", async () => {
      mocks.collectionEvents.mockResolvedValue([night]);

      const html = await renderCollection();

      expect(html).toContain('data-testid="event-bar"');
      expect(html.indexOf("Wydarzenie z kartą specjalną")).toBeLessThan(html.indexOf("Noc Muzeów"));
      expect(html).toContain("12 grudnia, 22:00 – 13 grudnia, 06:00");
      expect(html).toContain("Wizyta na miejscu w tym czasie daje kartę legendarną.");
      expect(html).toContain("Jedna karta na osobę.");
      expect(html).toContain("Wydarzenie obejmuje godziny nocne.");
      // Every place gives the card: no number and no mark on a tile.
      expect(html).not.toContain("place-event-card-mark");
    });

    it("says that 2 of 10 places give the card and marks exactly those two tiles (P-1)", async () => {
      mocks.collectionEvents.mockResolvedValue([
        { ...night, scope: "selected_places", cardPlaceIds: [tenPlaces[2]!.id, tenPlaces[7]!.id] },
      ]);

      const html = await renderCollection({ ...collection, places: tenPlaces, placeCount: 10 });

      expect(html).toContain("Kartę legendarną dają tylko oznaczone niżej miejsca: 2 z 10.");
      expect(html).toContain("Jedna karta na osobę.");
      expect(html).not.toContain("Wizyta na miejscu w tym czasie daje kartę legendarną.");
      expect(html.match(/data-testid="place-event-card-mark"/g)).toHaveLength(2);
      expect(html).toContain("Daje kartę");
      // The bar names the two places right after the sentence, as links in the context of the
      // collection, in the order of the page (PW-2, T-22).
      const row = /data-testid="event-card-places">(.*?)<\/p>/.exec(html)?.[1] ?? "";

      expect(row).toContain("Miejsca z kartą: ");
      expect(row).toContain(`>Miejsce 2</a> i <a href="/places/${tenPlaces[7]!.id}?kolekcja=`);
      expect(html.indexOf("2 z 10.")).toBeLessThan(html.indexOf("event-card-places"));
    });

    it("names no places when 6 of 10 give the card, nor when all do (PW-2)", async () => {
      mocks.collectionEvents.mockResolvedValue([
        {
          ...night,
          scope: "selected_places",
          cardPlaceIds: tenPlaces.slice(0, 6).map((p) => p.id),
        },
      ]);

      const six = await renderCollection({ ...collection, places: tenPlaces, placeCount: 10 });

      expect(six).toContain("Kartę legendarną dają tylko oznaczone niżej miejsca: 6 z 10.");
      expect(six).not.toContain("event-card-places");

      mocks.collectionEvents.mockResolvedValue([night]);

      expect(await renderCollection()).not.toContain("event-card-places");
    });

    it("counts with the scope all places too, when one place does not give the card (Q1)", async () => {
      mocks.collectionEvents.mockResolvedValue([
        { ...night, cardPlaceIds: tenPlaces.slice(1).map((tenPlace) => tenPlace.id) },
      ]);

      const html = await renderCollection({ ...collection, places: tenPlaces, placeCount: 10 });

      expect(html).toContain("Kartę legendarną dają tylko oznaczone niżej miejsca: 9 z 10.");
      expect(html.match(/data-testid="place-event-card-mark"/g)).toHaveLength(9);
    });

    it("says that no place gives the card today and marks nothing (T-04)", async () => {
      mocks.collectionEvents.mockResolvedValue([{ ...night, cardPlaceIds: [] }]);

      const html = await renderCollection();

      expect(html).toContain("Dziś żadne miejsce tej kolekcji nie daje karty.");
      expect(html).not.toContain("Jedna karta na osobę.");
      expect(html).not.toContain("place-event-card-mark");
    });

    it("leaves a place closed through the start out of the count (the same rule as the place page)", async () => {
      mocks.collectionEvents.mockResolvedValue([
        { ...night, cardPlaceIds: tenPlaces.map((tenPlace) => tenPlace.id) },
      ]);

      const closed = tenPlaces.map((tenPlace, index) =>
        index === 0 ? { ...tenPlace, unavailableUntil: "2026-12-12" } : tenPlace,
      );
      const html = await renderCollection({ ...collection, places: closed, placeCount: 10 });

      expect(html).toContain("Kartę legendarną dają tylko oznaczone niżej miejsca: 9 z 10.");
    });

    it("shows the description of the curator as plain text under the name, not that of a cancelled event", async () => {
      mocks.collectionEvents.mockResolvedValue([
        { ...night, description: "Spacer & <latarnia>\nZbiórka przy bramie" },
        {
          ...night,
          id: "ev-cancelled",
          status: "cancelled" as const,
          description: null,
          cardPlaceIds: null,
          scope: null,
        },
      ]);

      const html = await renderCollection();

      expect(html).toContain("Spacer &amp; &lt;latarnia&gt;\nZbiórka przy bramie");
      expect(html.indexOf("Noc Muzeów")).toBeLessThan(html.indexOf("Spacer &amp;"));
      expect(html.indexOf("Spacer &amp;")).toBeLessThan(html.indexOf("daje kartę legendarną"));
    });

    describe("an explorer who holds the card of the event (P-2)", () => {
      const signIn = () => {
        mocks.actor.mockResolvedValue({ id: "u1", role: "user" });
        mocks.progress.mockResolvedValue({
          status: "ok",
          value: { saved: false, progress: { kind: "empty" } },
        });
        mocks.kinds.mockResolvedValue({ status: "ok", value: [] });
      };
      const heldCard = {
        id: "card-1",
        eventName: "Noc Muzeów",
        collectionTitle: "Wieże",
        placeName: "Most",
        category: "culture_night",
        grantedAt: new Date("2026-12-05T10:00:00Z"),
        openedAt: null,
        placeId,
        cover: null,
      };

      it("says the sentence of the owner with a link to the section of the cards, and marks no tile", async () => {
        signIn();
        mocks.cardsOfCollection.mockResolvedValue({ status: "ok", value: [heldCard] });
        mocks.held.mockResolvedValue({ status: "ok", value: new Set(["ev-night"]) });
        mocks.collectionEvents.mockResolvedValue([{ ...night, cardPlaceIds: [tenPlaces[2]!.id] }]);

        const html = await renderCollection({ ...collection, places: tenPlaces, placeCount: 10 });

        expect(mocks.held).toHaveBeenCalledWith(
          { id: "u1", role: "user" },
          ["ev-night"],
          expect.anything(),
        );
        expect(html).toMatch(
          /Masz już kartę z tego wydarzenia\.[^<]*(<!-- -->)? ?<a[^>]*href="#twoje-karty"[^>]*>Zobacz kartę<\/a>/,
        );
        expect(html).not.toContain("Jedna karta na osobę.");
        expect(html).not.toContain("daje kartę legendarną");
        expect(html).not.toContain("place-event-card-mark");
        expect(html).toContain('id="twoje-karty"');
      });

      it("leads to Moje kolekcje when the read of the cards failed, and asks nothing for a guest", async () => {
        signIn();
        mocks.cardsOfCollection.mockRejectedValue(new Error("db down"));
        mocks.held.mockResolvedValue({ status: "ok", value: new Set(["ev-night"]) });
        mocks.collectionEvents.mockResolvedValue([night]);

        expect(await renderCollection()).toContain('href="/my/collections#karty-legendarne"');

        mocks.held.mockClear();
        mocks.actor.mockResolvedValue(null);
        const html = await renderCollection();

        expect(mocks.held).not.toHaveBeenCalled();
        expect(html).toContain("Jedna karta na osobę.");
      });

      it("shows the bar as for a person without the card when the read of the state fails", async () => {
        signIn();
        mocks.held.mockRejectedValue(new Error("db down"));
        mocks.collectionEvents.mockResolvedValue([night]);

        const html = await renderCollection();

        expect(html).toContain("Jedna karta na osobę.");
        expect(html).not.toContain("Masz już kartę");
      });

      it("shows the bar as for a person without the card when the answer is a refusal, and asks nothing with the switch off", async () => {
        signIn();
        mocks.held.mockResolvedValue({ status: "unauthenticated" });
        mocks.collectionEvents.mockResolvedValue([night]);

        expect(await renderCollection()).toContain("Jedna karta na osobę.");

        vi.stubEnv("EVENTS_ANNOUNCE_ENABLED", "");
        mocks.held.mockClear();
        await renderCollection();

        expect(mocks.held).not.toHaveBeenCalled();
      });

      it("says it on the place page too, with a link to Moje kolekcje, for the held event only", async () => {
        signIn();
        mocks.visited.mockResolvedValue({
          status: "ok",
          value: { onSite: false, past: null },
        });
        mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
        mocks.held.mockResolvedValue({ status: "ok", value: new Set(["ev-night"]) });
        mocks.placeEvents.mockResolvedValue({
          exclusion: "none",
          events: [
            { ...night, includesPlace: true },
            {
              ...night,
              id: "ev-second",
              name: "Drugie wydarzenie",
              startsAt: new Date("2026-12-20T09:00:00Z"),
              endsAt: new Date("2026-12-20T17:00:00Z"),
              includesPlace: true,
            },
          ],
        });

        const html = await renderPlace();

        expect(mocks.held).toHaveBeenCalledWith(
          { id: "u1", role: "user" },
          ["ev-night", "ev-second"],
          expect.anything(),
        );
        expect(html).toMatch(
          /Masz już kartę z tego wydarzenia\.[^<]*(<!-- -->)? ?<a[^>]*href="\/my\/collections#karty-legendarne"[^>]*>Zobacz kartę<\/a>/,
        );
        expect(html.match(/Jedna karta na osobę\./g)).toHaveLength(1);
      });

      // An event whose card this place does not give, as the read of the place page returns it.
      const outside = {
        ...night,
        collectionSlug: "muzea",
        collectionTitle: "Muzea na szlaku",
        cardPlaces: [
          { id: "p-a", name: "Zamek", unavailableUntil: null },
          { id: "p-b", name: "Baszta", unavailableUntil: null },
        ],
      };

      it("shows a place outside the scope the bar with 'To miejsce nie daje karty.' and where the card is (PW-1)", async () => {
        mocks.placeEvents.mockResolvedValue({ exclusion: "none", events: [], others: [outside] });

        const html = await renderPlace();

        expect(html).toContain("To miejsce nie daje karty.");
        expect(html).toContain("Miejsca z kartą: ");
        expect(html).toContain('<a href="/places/p-a?kolekcja=muzea">Zamek</a> i ');
        // No promise of a card on a place that gives none.
        expect(html).not.toContain("Jedna karta na osobę.");
        expect(html).not.toContain("Wizyta na miejscu w tym czasie daje kartę legendarną.");
      });

      it("sends to the collection when more than five places give the card, and says nothing with the switch off", async () => {
        const many = Array.from({ length: 7 }, (_, index) => ({
          id: `p${index}`,
          name: `Miejsce ${index}`,
          unavailableUntil: null,
        }));

        mocks.placeEvents.mockResolvedValue({
          exclusion: "none",
          events: [],
          others: [{ ...outside, cardPlaces: many }],
        });

        const html = await renderPlace();

        expect(html).toMatch(
          /Miejsca z kartą znajdziesz w kolekcji <a href="\/collections\/muzea">Muzea na szlaku<\/a>\./,
        );
        expect(html).not.toContain("Miejsce 0");

        vi.stubEnv("EVENTS_ANNOUNCE_ENABLED", "");

        expect(await renderPlace()).not.toContain("To miejsce nie daje karty.");
      });

      it("counts a closure of a place that gives the card the way the collection page does", async () => {
        mocks.placeEvents.mockResolvedValue({
          exclusion: "none",
          events: [],
          others: [
            {
              ...outside,
              startsAt: new Date("2026-12-06T10:00:00Z"),
              endsAt: new Date("2026-12-06T14:00:00Z"),
              cardPlaces: [{ id: "p-a", name: "Zamek", unavailableUntil: "2026-12-30" }],
            },
          ],
        });

        // The only place that gives the card is closed while the event runs.
        expect(await renderPlace()).toContain("Dziś żadne miejsce tej kolekcji nie daje karty.");
      });

      it("tells the owner of the card of an event outside the scope that it is held, and asks about it (R13)", async () => {
        signIn();
        mocks.visited.mockResolvedValue({
          status: "ok",
          value: { onSite: false, past: null },
        });
        mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
        mocks.held.mockResolvedValue({ status: "ok", value: new Set(["ev-night"]) });
        mocks.placeEvents.mockResolvedValue({ exclusion: "none", events: [], others: [outside] });

        const html = await renderPlace();

        expect(mocks.held).toHaveBeenCalledWith(
          { id: "u1", role: "user" },
          ["ev-night"],
          expect.anything(),
        );
        expect(html).toContain("Masz już kartę z tego wydarzenia.");
        expect(html).not.toContain("Miejsca z kartą: ");
        expect(html).not.toContain("To miejsce nie daje karty.");
      });

      it("keeps the bars of the place page when the read of the state fails or finds nothing", async () => {
        signIn();
        mocks.visited.mockResolvedValue({
          status: "ok",
          value: { onSite: false, past: null },
        });
        mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
        mocks.placeEvents.mockResolvedValue({
          exclusion: "none",
          events: [{ ...night, includesPlace: true }],
        });
        mocks.held.mockRejectedValue(new Error("db down"));

        expect(await renderPlace()).toContain("Jedna karta na osobę.");

        mocks.held.mockResolvedValue({ status: "ok", value: new Set() });

        expect(await renderPlace()).toContain("Jedna karta na osobę.");
      });

      it("does not ask on the place page for a guest, with the switch off, or when only cancelled events stand", async () => {
        mocks.placeEvents.mockResolvedValue({
          exclusion: "none",
          events: [{ ...night, includesPlace: true }],
        });
        await renderPlace();

        expect(mocks.held).not.toHaveBeenCalled();

        signIn();
        mocks.visited.mockResolvedValue({ status: "ok", value: { onSite: false, past: null } });
        mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
        mocks.placeEvents.mockResolvedValue({
          exclusion: "none",
          events: [{ ...night, status: "cancelled" as const, includesPlace: true }],
        });
        await renderPlace();

        expect(mocks.held).not.toHaveBeenCalled();
      });
    });

    it("marks no tile and gives no number while the switch is off", async () => {
      vi.stubEnv("EVENTS_ANNOUNCE_ENABLED", "");
      mocks.collectionEvents.mockResolvedValue([{ ...night, cardPlaceIds: [tenPlaces[2]!.id] }]);

      const html = await renderCollection({ ...collection, places: tenPlaces, placeCount: 10 });

      expect(html).not.toContain("place-event-card-mark");
      expect(html).not.toContain("z 10");
    });

    it("keeps the sentence about the card out while the switch is off, and the safety sentence in", async () => {
      vi.stubEnv("EVENTS_ANNOUNCE_ENABLED", "");
      mocks.collectionEvents.mockResolvedValue([night]);

      const html = await renderCollection();

      expect(html).not.toContain("daje kartę legendarną");
      expect(html).toContain("Wydarzenie obejmuje godziny nocne.");
      // The label promises no card either (review E6-2).
      expect(html).not.toContain("Wydarzenie z kartą specjalną");
    });

    it("invites a guest, and only a guest, to sign up before the event", async () => {
      mocks.collectionEvents.mockResolvedValue([night]);
      mocks.actor.mockResolvedValue(null);

      expect(await renderCollection()).toContain("Załóż konto przed wydarzeniem");

      mocks.actor.mockResolvedValue({ id: "u1", role: "user" });
      mocks.progress.mockResolvedValue({
        status: "ok",
        value: { saved: false, progress: { kind: "empty" } },
      });
      mocks.kinds.mockResolvedValue({ status: "ok", value: [] });

      expect(await renderCollection()).not.toContain("Załóż konto przed wydarzeniem");
    });

    it("shows no bar without an event and leaves the page whole when the read fails", async () => {
      expect(await renderCollection()).not.toContain("event-bar");

      mocks.collectionEvents.mockRejectedValue(new Error("db down"));
      const html = await renderCollection();

      expect(html).not.toContain("event-bar");
      expect(html).toContain(">Miejsca w kolekcji</h2>");
    });

    it("shows the bar on a place page when the scope includes the place", async () => {
      mocks.placeEvents.mockResolvedValue({
        exclusion: "none",
        events: [
          { ...night, includesPlace: true },
          { ...night, id: "other", name: "Inne wydarzenie", includesPlace: false },
        ],
      });

      const html = await renderPlace();

      expect(html).toContain("Noc Muzeów");
      expect(html).not.toContain("Inne wydarzenie");
      expect(html).toContain("Wydarzenie obejmuje godziny nocne.");
    });

    it("gives a marked place no bar and says it gives no card while an event runs", async () => {
      mocks.placeEvents.mockResolvedValue({
        exclusion: "memorial",
        events: [
          {
            ...night,
            startsAt: new Date("2026-12-06T10:00:00Z"),
            endsAt: new Date("2026-12-06T14:00:00Z"),
            includesPlace: true,
          },
        ],
      });

      const html = await renderPlace();

      expect(html).not.toContain("event-bar");
      expect(html).toContain("To miejsce nie bierze udziału w wydarzeniu z kartą specjalną.");
    });

    it("adds under the sentence of a marked place where the card is given, or that it is held (R14, R13)", async () => {
      const running = {
        ...night,
        startsAt: new Date("2026-12-06T10:00:00Z"),
        endsAt: new Date("2026-12-06T14:00:00Z"),
      };

      mocks.placeEvents.mockResolvedValue({
        exclusion: "memorial",
        events: [{ ...running, includesPlace: true }],
        others: [
          {
            ...running,
            collectionSlug: "muzea",
            collectionTitle: "Muzea na szlaku",
            cardPlaces: [{ id: "p-a", name: "Zamek", unavailableUntil: null }],
          },
        ],
      });

      const html = await renderPlace();

      expect(html).toContain("To miejsce nie bierze udziału w wydarzeniu z kartą specjalną.");
      expect(html).toContain('Miejsce z kartą: <a href="/places/p-a?kolekcja=muzea">Zamek</a>.');

      // The owner of the card reads that instead (the marked place also reads the state).
      mocks.actor.mockResolvedValue({ id: "u1", role: "user" });
      mocks.progress.mockResolvedValue({
        status: "ok",
        value: { saved: false, progress: { kind: "empty" } },
      });
      mocks.kinds.mockResolvedValue({ status: "ok", value: [] });
      mocks.visited.mockResolvedValue({ status: "ok", value: { onSite: false, past: null } });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
      mocks.held.mockResolvedValue({ status: "ok", value: new Set(["ev-night"]) });

      const mine = await renderPlace();

      expect(mocks.held).toHaveBeenCalledWith(
        { id: "u1", role: "user" },
        ["ev-night"],
        expect.anything(),
      );
      expect(mine).toContain("Masz już kartę z tego wydarzenia.");
      expect(mine).not.toContain("Miejsce z kartą:");
    });

    it("leaves the place page whole when the events read fails or the place is not public", async () => {
      mocks.placeEvents.mockRejectedValue(new Error("db down"));

      expect(await renderPlace()).toContain("Most Tczewski");

      mocks.placeEvents.mockResolvedValue(null);

      const html = await renderPlace();

      expect(html).toContain("Most Tczewski");
      expect(html).not.toContain("event-bar");
    });
  });

  describe("the access notice of a place page (E1-S11)", () => {
    const render = async (accessRestriction: string) => {
      mocks.place.mockResolvedValue({ status: "ok", value: { ...place, accessRestriction } });

      return renderToStaticMarkup(
        await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
      );
    };

    it("shows nothing for a place without a restriction", async () => {
      expect(await render("none")).not.toContain("place-access-notice");
    });

    it.each([
      ["private", "Teren prywatny"],
      ["fenced", "Teren ogrodzony"],
      ["ruin", "Ruina"],
    ])("shows the notice for %s as a row under the address (D-81)", async (restriction, title) => {
      const html = await render(restriction);
      const row = /<div[^>]*data-testid="place-access-notice"[^>]*>(.*?)<\/div>/.exec(html)?.[1];

      expect(row).toContain("<dt>Wejście na teren</dt>");
      expect(row).toContain(`<dd><strong>${title}.</strong> `);
      expect(row).toMatch(/nie wchodź|wejście bywa niebezpieczne lub zabronione/i);

      const order = [
        "<dt>Adres</dt>",
        "<dt>Wejście na teren</dt>",
        "<dt>Dojazd</dt>",
        "<dt>Dostęp</dt>",
        "<dt>Opis</dt>",
      ].map((dt) => html.indexOf(dt));

      expect(order).not.toContain(-1);
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });
  });

  describe("the way to a place (docs#143)", () => {
    const RESERVE_NOTE = "W rezerwacie chodzi się tylko wyznaczonym szlakiem.";
    const render = async (value: Record<string, unknown> = {}) => {
      mocks.place.mockResolvedValue({ status: "ok", value: { ...place, ...value } });

      const html = withoutJsonLd(
        renderToStaticMarkup(
          await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
        ),
      );

      return /<div[^>]*data-testid="place-directions"[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? "";
    };
    const linkTo = (row: string, text: string) =>
      new RegExp(`<a [^>]*>${text}</a>`).exec(row)?.[0] ?? "";

    it("gives a guest the route to the coordinates, in a new tab without the opener", async () => {
      mocks.actor.mockResolvedValue(null);

      const link = linkTo(await render(), "Wyznacz trasę");

      expect(link).toContain(
        'href="https://www.google.com/maps/dir/?api=1&amp;destination=54%2C18"',
      );
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
      // The name a screen reader says starts with the visible text.
      expect(link).toContain(
        'aria-label="Wyznacz trasę do: Most Tczewski, otwiera Mapy Google w nowej karcie"',
      );
    });

    it("links to the reviews by name and address, in a new tab without the opener", async () => {
      const link = linkTo(await render(), "Opinie i godziny w Mapach Google");

      expect(link).toContain(
        'href="https://www.google.com/maps/search/?api=1&amp;query=Most+Tczewski%2C+Tczew"',
      );
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
    });

    it("says above the button how to walk in a nature reserve, and only there", async () => {
      const row = await render({ name: "Rezerwat Cisy" });

      expect(row.indexOf(RESERVE_NOTE)).toBeGreaterThan(-1);
      expect(row.indexOf(RESERVE_NOTE)).toBeLessThan(row.indexOf("Wyznacz trasę"));
      expect(await render()).not.toContain(RESERVE_NOTE);
    });
  });

  describe("the description of a place page and its sources (D-79)", () => {
    const render = async (value: Record<string, unknown>) => {
      mocks.place.mockResolvedValue({ status: "ok", value: { ...place, ...value } });

      return withoutJsonLd(
        renderToStaticMarkup(
          await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
        ),
      ).replaceAll("\u00ad", "");
    };
    const references = [
      { text: "Strona gminy", url: "https://example.org/a" },
      { text: "Kronika zamku, s. 4" },
      { text: "Chronik", url: "https://example.org/b", lang: "de" },
      { text: "Liber", lang: "la" },
    ];

    it("shows one paragraph whole, without „Czytaj dalej”", async () => {
      const html = await render({ description: "Jeden akapit.\nDalej ten sam." });

      expect(html).toContain("<p>Jeden akapit.\nDalej ten sam.</p>");
      expect(html).not.toContain("Czytaj dalej");
    });

    it("hides the next paragraphs under „Czytaj dalej” and takes the sources with them", async () => {
      const html = await render({
        description: "Pierwszy.\n\nDrugi.\n\nTrzeci.",
        descriptionReferences: references,
      });

      expect(html).toMatch(
        /<p>Pierwszy\.<\/p><details[^>]*><summary>Czytaj dalej<\/summary><p tabindex="-1">Drugi\.<\/p><p>Trzeci\.<\/p><details/,
      );
    });

    it("lists the sources in the stored order, folded, with links and languages", async () => {
      const html = await render({ description: "Jeden.", descriptionReferences: references });
      const list = /<summary>Źródła opisu \(4\)<\/summary><ul>(.*?)<\/ul>/.exec(html)?.[1];

      expect(list).toBe(
        '<li><a href="https://example.org/a" rel="noopener noreferrer">Strona gminy</a></li>' +
          "<li><span>Kronika zamku, s. 4</span></li>" +
          '<li><a href="https://example.org/b" lang="de" hrefLang="de" rel="noopener noreferrer">Chronik</a> (po niemiecku)</li>' +
          '<li><span lang="la">Liber</span> (po łacinie)</li>',
      );
      expect(html).not.toContain("<details open");
    });

    it("leaves no trace of the list without sources or without a description", async () => {
      expect(await render({ description: "Jeden." })).not.toContain("Źródła opisu");
      expect(await render({ description: "", descriptionReferences: references })).not.toContain(
        "Źródła opisu",
      );
    });

    it("keeps the soft hyphens out of the description for search engines", async () => {
      mocks.place.mockResolvedValue({
        status: "ok",
        value: { ...place, description: "Niezwykła opowieść o krzyżackiej warowni." },
      });

      const html = renderToStaticMarkup(
        await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
      );
      const metadata = await placePage.generateMetadata({
        params: Promise.resolve({ placeId: next() }),
      });

      expect(html).toContain("\u00ad");
      expect(JSON.stringify(jsonLdOf(html))).not.toContain("\u00ad");
      expect(JSON.stringify(metadata)).not.toContain("\u00ad");
    });
  });

  describe("the sources line of a place page", () => {
    const render = async () =>
      renderToStaticMarkup(
        await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
      );

    it("shows the signature, the licence page and the links when the place has sources", async () => {
      mocks.place.mockResolvedValue({
        status: "ok",
        value: {
          ...place,
          source: {
            attribution: "Źródło testowe A (CC BY 4.0)",
            wikipediaUrl: "https://pl.wikipedia.org/wiki/Most_Tczewski",
            wikidataQid: "Q123",
          },
        },
      });

      const html = await render();

      expect(html).toContain("Źródło testowe A (CC BY 4.0)");
      expect(html).toContain('href="/zrodla"');
      expect(html).toContain('href="https://pl.wikipedia.org/wiki/Most_Tczewski"');
      expect(html).toContain('href="https://www.wikidata.org/wiki/Q123"');
    });

    it("leaves out the links the place does not have", async () => {
      mocks.place.mockResolvedValue({
        status: "ok",
        value: {
          ...place,
          source: { attribution: "Dane własne", wikipediaUrl: null, wikidataQid: null },
        },
      });

      const html = await render();

      expect(html).toContain("Dane własne");
      expect(html).not.toContain("Więcej w Wikipedii");
      expect(html).not.toContain("Wikidanych");
    });

    it("renders no empty list when the place has neither link", async () => {
      const { PlaceSources } = await import("@/app/places/[placeId]/place-sources");
      const source = { attribution: "Dane własne", wikipediaUrl: null, wikidataQid: null };

      expect(renderToStaticMarkup(createElement(PlaceSources, { source }))).not.toContain("<ul");
    });

    it("takes the heading level from the place it is shown in", async () => {
      const { PlaceSources } = await import("@/app/places/[placeId]/place-sources");
      const source = { attribution: "Dane własne", wikipediaUrl: null, wikidataQid: null };

      expect(renderToStaticMarkup(createElement(PlaceSources, { source }))).toContain("<h2");
      expect(
        renderToStaticMarkup(createElement(PlaceSources, { source, headingLevel: 3 })),
      ).toContain("<h3");
    });

    it("shows no sources section for a place without a source row", async () => {
      mocks.place.mockResolvedValue({ status: "ok", value: place });

      expect(await render()).not.toContain("Licencje i szczegóły");
    });
  });

  describe("the visit part of a place page", () => {
    const explorer = { id: "u1", role: "user" };
    const none = { onSite: false, onSiteAt: null, past: null };
    const onSite = { onSite: true, onSiteAt: new Date("2026-11-28T12:00:00Z"), past: null };
    const render = async () =>
      renderToStaticMarkup(
        await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
      );

    beforeEach(() => {
      mocks.place.mockResolvedValue({ status: "ok", value: place });
      mocks.actor.mockResolvedValue(explorer);
    });

    it("gives a guest both entrances with the note about the reason and coming back", async () => {
      mocks.actor.mockResolvedValue(null);

      const html = await render();

      expect(html.match(/Załóż konto/g)).toHaveLength(1);
      expect(html.match(/Zaloguj się/g)).toHaveLength(1);
      expect(html).toContain(">Załóż konto</a>");
      expect(html).toContain(">Zaloguj się</a>");
      expect(html).toContain('href="/login/zaloz-konto?returnTo=%2Fplaces%2F');
      expect(html).toContain(
        "Z kontem potwierdzisz tu wizytę albo zaznaczysz wcześniejszą — miejsce trafi do Twojego albumu. Wrócisz na tę stronę.",
      );
    });

    it("shows the explorer's progress and the state 'Do odkrycia' on the collection card", async () => {
      mocks.place.mockResolvedValue({
        status: "ok",
        value: {
          ...place,
          cover: {
            photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
            width: 1280,
            height: 853,
            altText: "Most Tczewski",
            title: null,
            authorText: "Fikcyjny Autor",
            authorUrl: null,
            sourceUrl: null,
            sourceKind: "commons_import",
            licenseCode: "cc-by-4.0",
            licenseUrl: null,
            licenseLabel: "CC BY 4.0",
          },
        },
      });
      mocks.visited.mockResolvedValue({ status: "ok", value: none });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
      mocks.progress.mockResolvedValue({
        status: "ok",
        value: { saved: false, progress: { kind: "progress", visited: 5, total: 13 } },
      });

      const html = await render();

      expect(html).toMatch(
        /Miejsce 2 z 13 · (<!-- -->)?<a href="\/collections\/[^"]+">Wieże Tczewa<\/a>/,
      );
      expect(html).toContain("Do odkrycia");
      expect(html).toContain("Kolekcja · Pomorskie");
      expect(html).toContain("13 miejsc · aktualizacja 22.11.2026");
      expect(html).toMatch(/<progress[^>]*value="5"[^>]*max="13"/);
    });

    it("keeps the collection card without progress when the progress read fails", async () => {
      mocks.visited.mockResolvedValue({ status: "ok", value: none });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
      mocks.progress.mockRejectedValue(new Error("db down"));

      const html = await render();

      expect(html).toContain("Wieże Tczewa");
      expect(html).not.toContain("<progress");
      expect(html).toContain("Potwierdzam wizytę");
    });

    it("shows a guest the collection card without progress or a state label", async () => {
      mocks.actor.mockResolvedValue(null);

      const html = await render();

      expect(html).toContain('href="/collections/kolekcja-a1b2c3"');
      expect(html).not.toContain("<progress");
      expect(html).not.toContain("Do odkrycia");
    });

    it("says when the place was visited under the title of a place without a photo", async () => {
      mocks.visited.mockResolvedValue({ status: "ok", value: onSite });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });

      const html = await render();
      const header = html.match(/<header[\s\S]*?<\/header>/)?.[0] ?? "";

      expect(header).toMatch(/<p[^>]*data-state="visited"[^>]*><span[^>]*>Odwiedzone · 28\u00a0/);
      expect(header.indexOf("<h1")).toBeLessThan(header.indexOf('data-state="visited"'));
      expect(html.match(/Odwiedzone/g)).toHaveLength(1);
      // Nothing is pinned to the bottom: the phone keeps its usual menu.
      expect(html).not.toContain("data-pinned-action");
    });

    it("says when the place was visited on its photo, once", async () => {
      mocks.place.mockResolvedValue({
        status: "ok",
        value: {
          ...place,
          cover: {
            photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
            width: 1280,
            height: 853,
            altText: "Most Tczewski",
            title: null,
            authorText: "Fikcyjny Autor",
            authorUrl: null,
            sourceUrl: null,
            sourceKind: "own",
            licenseCode: "cc-by-4.0",
            licenseUrl: null,
            licenseLabel: "CC BY 4.0",
          },
        },
      });
      mocks.visited.mockResolvedValue({ status: "ok", value: onSite });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });

      const html = await render();
      const figure = html.match(/<figure[\s\S]*?<\/figure>/)?.[0] ?? "";

      expect(figure).toContain("Odwiedzone · 28\u00a0listopada 2026");
      expect(html.match(/Odwiedzone/g)).toHaveLength(1);
    });

    describe("the next goal of the collection the explorer came from, when none is saved", () => {
      const slug = "kolekcja-a1b2c3";
      const openFrom = async (from: string | undefined, saved = false, visit: unknown = onSite) => {
        mocks.visited.mockResolvedValue({ status: "ok", value: visit });
        mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
        mocks.progress.mockResolvedValue({
          status: "ok",
          value: { saved, progress: { kind: "progress", visited: 1, total: 20 } },
        });
        mocks.collection.mockResolvedValue({ status: "ok", value: collection });
        mocks.kinds.mockResolvedValue({ status: "ok", value: [] });
        const id = next();

        return renderToStaticMarkup(
          await placePage.default({
            params: Promise.resolve({ placeId: id }),
            searchParams: Promise.resolve(from === undefined ? {} : { kolekcja: from }),
          }),
        );
      };
      const goals = (html: string) =>
        html.match(/<section[^>]*aria-label="Wieże Tczewa"[\s\S]*?<\/section>/)?.[0] ?? "";

      it("shows its progress, the next place and the button that saves it", async () => {
        const section = goals(await openFrom(slug));

        expect(section).toContain('value="1" max="20"');
        expect(section).toContain("</span> z 20 odkrytych");
        expect(section).toContain("Kolejny cel");
        expect(section).toContain(`?kolekcja=${slug}"`);
        expect(section).toContain("Zapisuję kolekcję");
        // It is not one of "your" collections until it is saved.
        expect(section).not.toContain("Twoje kolekcje z tym miejscem");
      });

      it("stands there once, not also among the other collections of the place", async () => {
        const html = await openFrom(slug);

        expect(html).not.toContain("Kolekcje z tym miejscem</h2>");
      });

      it.each([
        ["without a collection in the address", undefined],
        ["with a collection that does not hold the place", "inna-kolekcja"],
      ])("says nothing %s", async (_, from) => {
        const html = await openFrom(from);

        expect(html).not.toContain("Kolejny cel");
        expect(html).not.toContain("Zapisuję kolekcję");
      });

      it.each([
        ["an unsaved collection from the address", slug, false],
        ["a saved collection from the address", slug, true],
        ["a saved collection without a collection in the address", undefined, true],
      ])(
        "keeps %s on the page exactly once after a visit from the past",
        async (_, from, saved) => {
          const html = await openFrom(from, saved, {
            onSite: false,
            onSiteAt: null,
            past: { precision: "month", visitedOn: "2019-03-01" },
          });
          // The number line in the head links to the collection too: not a card of it.
          const body = html.replace(/<header[\s\S]*?<\/header>/, "");

          expect(body.match(new RegExp(`href="/collections/${slug}"`, "g"))).toHaveLength(1);
          expect(body).toContain("Kolejny cel");
        },
      );

      it("offers no save for a saved collection", async () => {
        const html = await openFrom(slug, true);

        expect(html).toContain("Twoje kolekcje z tym miejscem");
        expect(html).not.toContain("Zapisuję kolekcję");
      });

      it("offers nothing when it could not be read whether the collection is saved", async () => {
        mocks.visited.mockResolvedValue({ status: "ok", value: onSite });
        mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
        mocks.progress.mockRejectedValue(new Error("db down"));

        const html = renderToStaticMarkup(
          await placePage.default({
            params: Promise.resolve({ placeId: next() }),
            searchParams: Promise.resolve({ kolekcja: slug }),
          }),
        );

        expect(html).not.toContain("Zapisuję kolekcję");
      });
    });

    it("lets an explorer remove a visited place from the list (W1)", async () => {
      mocks.visited.mockResolvedValue({ status: "ok", value: onSite });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: true } });

      const html = await render();

      expect(html).toContain("Odwiedzone");
      expect(html).not.toContain("Masz już zapisaną wizytę");
      expect(html).toContain("Usuń z „Chcę zobaczyć”");
      expect(html).not.toContain("Potwierdzam wizytę");
    });

    it("shows nothing about the list for a visited place that is not on it", async () => {
      mocks.visited.mockResolvedValue({ status: "ok", value: onSite });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });

      const html = await render();

      expect(html).toContain("Odwiedzone");
      expect(html).not.toContain("Masz już zapisaną wizytę");
      expect(html).not.toContain("Chcę zobaczyć");
    });

    it("keeps the visit button when only the read of the list fails (D1)", async () => {
      mocks.visited.mockResolvedValue({ status: "ok", value: none });
      mocks.wanted.mockRejectedValue(new Error("db down"));

      const html = await render();

      expect(html).toContain("Potwierdzam wizytę");
      expect(html).toContain("Lista „Chcę zobaczyć” jest chwilowo niedostępna.");
      expect(html).not.toContain(">Chcę zobaczyć<");
    });

    it("keeps the visit button when the list answers with a refusal", async () => {
      mocks.visited.mockResolvedValue({ status: "ok", value: none });
      mocks.wanted.mockResolvedValue({ status: "unauthenticated" });

      const html = await render();

      expect(html).toContain("Potwierdzam wizytę");
      expect(html).toContain("chwilowo niedostępna");
    });

    it("offers 'Zaznaczam wcześniejszą wizytę' to an explorer without a visit, outside the pinned button", async () => {
      mocks.visited.mockResolvedValue({ status: "ok", value: none });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });

      const html = await render();

      expect(html).toContain("Zaznaczam wcześniejszą wizytę");
      expect(html).not.toContain("Usuń wizytę z przeszłości");
    });

    it("with only a visit from the past: shows when, keeps the confirm button, offers to take it back", async () => {
      mocks.visited.mockResolvedValue({
        status: "ok",
        value: { onSite: false, past: { precision: "month", visitedOn: "2019-03-01" } },
      });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });

      const html = await render();

      expect(html).toContain("Z przeszłości · marzec 2019");
      expect(html).not.toContain("Wizyta z przeszłości zapisana");
      expect(html).toContain("Potwierdzam wizytę na miejscu");
      expect(html).toContain("Potwierdź wizytę, gdy tu będziesz.");
      expect(html).toContain("Usuń wizytę z przeszłości");
      expect(html).not.toContain("Zaznaczam wcześniejszą wizytę");
      expect(html).not.toContain("Masz już zapisaną wizytę");
    });

    it("a visit on site wins over one from the past: only 'Odwiedzone'", async () => {
      mocks.visited.mockResolvedValue({
        status: "ok",
        value: { ...onSite, past: { precision: "year", visitedOn: "2018-01-01" } },
      });
      mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });

      const html = await render();

      expect(html).toContain("Odwiedzone");
      expect(html).not.toContain("Masz już zapisaną wizytę");
      expect(html).not.toContain("Z przeszłości");
      expect(html).not.toContain("Usuń wizytę z przeszłości");
    });
  });

  describe("the second layer: lands and theme collections", () => {
    const render = async () =>
      renderToStaticMarkup(
        await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
      );
    const card = (
      slug: string,
      title: string,
      sharedPlaces: number,
      placesInRelated: number = sharedPlaces,
    ) => ({
      id: `id-${slug}`,
      slug,
      title,
      region: "warminsko_mazurskie",
      extraRegions: [] as string[],
      placeCount: 9,
      cover: null,
      sharedPlaces,
      placesInRelated,
    });
    const land = { ...collection, kind: "land", title: "Warmia" };

    it("shows nothing extra for a collection without related collections (characterization)", async () => {
      for (const kind of ["land", "theme"]) {
        mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, kind } });

        const html = await render();

        expect(html).toContain(">Miejsca w kolekcji</h2>");
        expect(html).toContain("Kurator: Gmina A");
        expect(html).not.toContain("Kolekcje w tej krainie");
        expect(html).not.toContain("Część krainy");
        expect(html).not.toContain("Miejsca z tej kolekcji leżą");
      }
    });

    it("lists the theme collections on the page of a land, with the common places", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: land });
      mocks.related.mockResolvedValue([
        card("wieze-aaaaaa", "Wieże ciśnień", 3),
        card("zamki-bbbbbb", "Zamki", 1),
      ]);

      const html = await render();

      expect(html).toContain('<h2 id="tez-kolekcje">Kolekcje w tej krainie</h2>');
      expect(html).toContain('href="/collections/wieze-aaaaaa"');
      expect(html).toContain('href="/collections/zamki-bbbbbb"');
      expect(html).toContain("3 z 9 miejsc kolekcji leżą tu");
      expect(html).toContain("1 z 9 miejsc kolekcji leży tu");
      expect(html.indexOf("Wieże ciśnień")).toBeLessThan(html.indexOf("Zamki"));
      // The section comes before the places (owner decision 28.11), after the intro.
      expect(html.indexOf("tez-kolekcje")).toBeLessThan(html.indexOf("Miejsca w kolekcji"));
      expect(html.indexOf("Kurator:")).toBeLessThan(html.indexOf("tez-kolekcje"));
      expect(mocks.related).toHaveBeenCalledWith(
        expect.objectContaining({ id: "c1", kind: "land" }),
        expect.anything(),
      );
    });

    it("shows the progress of an explorer on every card, and hides only the card that failed", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: land });
      mocks.related.mockResolvedValue([
        card("wieze-aaaaaa", "Wieże ciśnień", 3),
        card("zamki-bbbbbb", "Zamki", 1),
      ]);
      mocks.actor.mockResolvedValue({ id: "u1", role: "user" });
      mocks.progress.mockImplementation(async (_actor: unknown, id: string) => {
        if (id === "id-zamki-bbbbbb") {
          throw new Error("db down");
        }

        return {
          status: "ok",
          value: {
            saved: false,
            progress: { kind: "progress", visited: id === "c1" ? 1 : 2, total: 9 },
          },
        };
      });

      const html = await render();

      expect(html).toContain("Postęp w kolekcji Wieże ciśnień");
      expect(html).not.toContain("Postęp w kolekcji Zamki");
      expect(html).toContain("Zamki");
    });

    it("shows no progress on the cards for a guest", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: land });
      mocks.related.mockResolvedValue([card("wieze-aaaaaa", "Wieże ciśnień", 3)]);
      mocks.actor.mockResolvedValue(null);

      const html = await render();

      expect(html).toContain("Wieże ciśnień");
      expect(html).not.toContain("Postęp w kolekcji Wieże ciśnień");
    });

    it("says 'Część krainy' when every place of a theme collection lies in one land", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, placeCount: 4 } });
      mocks.related.mockResolvedValue([card("warmia-cccccc", "Warmia", 4)]);

      const html = await render();

      expect(html).toContain("Część krainy: ");
      expect(html).toContain('<a href="/collections/warmia-cccccc">Warmia</a>');
      expect(html).not.toContain("Miejsca z tej kolekcji leżą");
      expect(html.indexOf("Część krainy")).toBeLessThan(html.indexOf("Kurator: Gmina A"));
    });

    it("counts a place lying in two lands once", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, placeCount: 6 } });
      // 3 + 3 = 6 would read as "all places"; two of them lie in both lands, so 4 distinct.
      mocks.related.mockResolvedValue([
        card("warmia-cccccc", "Warmia", 3, 4),
        card("torun-dddddd", "Toruń i Ziemia Dobrzyńska", 3, 4),
      ]);

      const html = await render();

      expect(html).toContain("4 z 6 miejsc kolekcji leżą w krainach: ");
    });

    it("lists the lands, the one with the most common places first, when the places are spread", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, placeCount: 6 } });
      mocks.related.mockResolvedValue([
        card("warmia-cccccc", "Warmia", 3, 5),
        card("torun-dddddd", "Toruń i Ziemia Dobrzyńska", 2, 5),
      ]);

      const html = await render();

      // 3 + 2 miejsc w krainach z 6: nie wszystkie, więc linia mówi, ile.
      expect(html).toContain("5 z 6 miejsc kolekcji leży w krainach: ");
      expect(html).toContain('<a href="/collections/warmia-cccccc">Warmia</a>');
      expect(html).toContain('<a href="/collections/torun-dddddd">Toruń i Ziemia Dobrzyńska</a>');
      expect(html.indexOf(">Warmia<")).toBeLessThan(html.indexOf(">Toruń i Ziemia"));
      expect(html).not.toContain("Część krainy");
    });

    it("says 'w krainie' for one land that holds only part of the places", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, placeCount: 6 } });
      mocks.related.mockResolvedValue([card("warmia-cccccc", "Warmia", 1)]);

      const html = await render();

      expect(html).toContain("1 z 6 miejsc kolekcji leży w krainie: ");
      expect(html).not.toContain("Miejsca z tej kolekcji leżą");
      expect(html).not.toContain("Część krainy");
    });

    it("says 'Część krainy' for a collection with one place that lies in the land", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, placeCount: 1 } });
      mocks.related.mockResolvedValue([card("warmia-cccccc", "Warmia", 1)]);

      const html = await render();

      expect(html).toContain("Część krainy: ");
    });

    it("says 'Miejsce z tej kolekcji leży w krainie' when the count of places is one but not all lie in the land", async () => {
      mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, placeCount: 1 } });
      mocks.related.mockResolvedValue([card("warmia-cccccc", "Warmia", 0)]);

      const html = await render();

      expect(html).toContain("Miejsce z tej kolekcji leży w krainie: ");
      expect(html).not.toContain("Miejsca z tej kolekcji");
    });

    it("keeps the page whole when the read of the related collections fails", async () => {
      mocks.related.mockRejectedValue(new Error("db down"));

      for (const kind of ["land", "theme"]) {
        mocks.collection.mockResolvedValue({ status: "ok", value: { ...collection, kind } });

        const html = await render();

        expect(html).toContain(">Miejsca w kolekcji</h2>");
        expect(html).not.toContain("Kolekcje w tej krainie");
        expect(html).not.toContain("Część krainy");
      }
    });
  });

  describe("the places of a collection for an explorer", () => {
    const second = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Zamek",
      address: "",
      position: 2,
      thumb: null,
    };
    const third = {
      id: "44444444-4444-4444-8444-444444444444",
      name: "Brama",
      address: "",
      position: 3,
      thumb: null,
    };
    const render = async () =>
      renderToStaticMarkup(
        await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
      );

    beforeEach(() => {
      mocks.collection.mockResolvedValue({
        status: "ok",
        value: { ...collection, places: [...collection.places, second, third] },
      });
      mocks.actor.mockResolvedValue({ id: "u1", role: "user" });
      mocks.progress.mockResolvedValue({
        status: "ok",
        value: { saved: true, progress: { visited: 1, total: 3 } },
      });
    });

    it("marks the kind of each visit and offers to choose the places", async () => {
      mocks.kinds.mockResolvedValue({
        status: "ok",
        value: [
          { placeId: placeId, kind: "on_site" },
          { placeId: second.id, kind: "past" },
        ],
      });

      const html = await render();

      expect(html).toContain("Zaznacz odwiedzone");
      // The badges on the cards (the filter link "Odwiedzone" is followed by its count).
      expect(html.match(/>Odwiedzone<\/span>/g)).toHaveLength(1);
      expect(html.match(/>Z przeszłości<\/span>/g)).toHaveLength(1);
    });

    it("offers no choice when every place has a visit", async () => {
      mocks.kinds.mockResolvedValue({
        status: "ok",
        value: [placeId, second.id, third.id].map((id) => ({ placeId: id, kind: "past" })),
      });

      expect(await render()).not.toContain("Zaznacz odwiedzone");
    });

    it("keeps the plain list when the read of the kinds fails", async () => {
      mocks.kinds.mockRejectedValue(new Error("db down"));

      const html = await render();

      expect(html).toContain(">Miejsca w kolekcji</h2>");
      expect(html).not.toContain("Zaznacz odwiedzone");
    });

    it("keeps the plain list when the read of the kinds is refused", async () => {
      mocks.kinds.mockResolvedValue({ status: "unauthenticated" });

      expect(await render()).not.toContain("Zaznacz odwiedzone");
    });
  });

  it("leave out empty optional fields", async () => {
    mocks.collection.mockResolvedValue({
      status: "ok",
      value: { ...collection, summary: "", places: [{ ...collection.places[0], address: "" }] },
    });
    mocks.place.mockResolvedValue({
      status: "ok",
      value: { ...place, address: "", accessInfo: "", description: "" },
    });

    const collectionHtml = renderToStaticMarkup(
      await collectionPage.default({ params: Promise.resolve({ slug: next() }) }),
    );
    const placeHtml = renderToStaticMarkup(
      await placePage.default({ params: Promise.resolve({ placeId: next() }) }),
    );

    expect(collectionHtml).not.toContain("Tczew<");
    // Only the way to the place stays: every place has coordinates.
    expect(placeHtml.match(/<dt>.*?<\/dt>/g)).toEqual(["<dt>Dojazd</dt>"]);
  });

  // E12-4: the collection as an album: filter of the state, selected place, panel.
  describe("the album view of a collection", () => {
    const second = {
      id: "33333333-3333-4333-8333-333333333333",
      name: "Zamek",
      address: "Gniew",
      position: 2,
      thumb: {
        photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
        width: 1280,
        height: 853,
      },
    };
    const third = {
      id: "44444444-4444-4444-8444-444444444444",
      name: "Brama",
      address: "",
      position: 3,
      thumb: null,
    };
    const outsider = "55555555-5555-4555-8555-555555555555";
    // Without the structured data, which lists every place whatever the filter hides.
    const render = async (query: Record<string, string | string[] | undefined> = {}) =>
      withoutJsonLd(
        renderToStaticMarkup(
          await collectionPage.default({
            params: Promise.resolve({ slug: next() }),
            searchParams: Promise.resolve(query),
          }),
        ),
      );
    const kindsOf = (visits: [string, "on_site" | "past"][]) => ({
      status: "ok",
      value: visits.map(([id, kind]) => ({ placeId: id, kind })),
    });

    beforeEach(() => {
      mocks.collection.mockResolvedValue({
        status: "ok",
        value: {
          ...collection,
          places: [...collection.places, second, third],
          placeCount: 3,
        },
      });
      mocks.place.mockResolvedValue({ status: "ok", value: { ...place, id: second.id } });
    });

    describe("for an explorer", () => {
      beforeEach(() => {
        mocks.actor.mockResolvedValue({ id: "u1", role: "user" });
        mocks.progress.mockResolvedValue({
          status: "ok",
          value: { saved: true, progress: { kind: "progress", visited: 2, total: 3 } },
        });
        mocks.kinds.mockResolvedValue(
          kindsOf([
            [placeId, "on_site"],
            [third.id, "past"],
          ]),
        );
        mocks.wanted.mockResolvedValue({ status: "ok", value: { wanted: false } });
      });

      it("shows the filter with counts and marks the chosen one", async () => {
        const html = await render();

        expect(html).toContain('aria-label="Filtr miejsc"');
        expect(html).toMatch(/Wszystkie<span[^>]*>\(3\)<\/span>/);
        expect(html).toMatch(/Odwiedzone<span[^>]*>\(2\)<\/span>/);
        expect(html).toMatch(/Do odkrycia<span[^>]*>\(1\)<\/span>/);
        expect(html).toMatch(/href="\/collections\/kolekcja-a1b2c3\?stan=odwiedzone"/);
        // One chosen item in the view switch (Karty) and one in the filter (Wszystkie).
        expect(html.match(/aria-current="page"/g)).toHaveLength(2);
        expect(html).toMatch(/aria-current="page"[^>]*>Wszystkie/);
        expect(html).toMatch(/aria-current="page"[^>]*>Karty/);
        expect(html).toContain('aria-label="Widok miejsc"');
        expect(html).toMatch(/href="\/collections\/kolekcja-a1b2c3\?widok=mapa"/);
      });

      it("lists only the places of the chosen state, with their numbers", async () => {
        const html = await render({ stan: "do-odwiedzenia" });

        expect(html).toMatch(/aria-current="page"[^>]*>Do odkrycia/);
        expect(html).toContain("Zamek");
        expect(html).not.toContain("Brama");
        expect(html).not.toContain(">Most<");
        expect(html).toContain(">Miejsca w kolekcji</h2>");
      });

      it("reads an unknown state as the whole list", async () => {
        const html = await render({ stan: "cokolwiek" });

        expect(html).toMatch(/aria-current="page"[^>]*>Wszystkie/);
        expect(html).toContain("Brama");
        expect(html).toContain("Zamek");
      });

      it("says so when the filter leaves nothing", async () => {
        mocks.kinds.mockResolvedValue(
          kindsOf([
            [placeId, "on_site"],
            [second.id, "past"],
            [third.id, "past"],
          ]),
        );

        const html = await render({ stan: "do-odwiedzenia" });

        expect(html).toContain("Komplet: wszystkie miejsca tej kolekcji są w Twoim albumie.");
        expect(html).not.toContain("Zaznacz odwiedzone");
      });

      it("keeps a card a plain link to the place page (works without JavaScript)", async () => {
        const html = await render({ stan: "do-odwiedzenia" });

        expect(html).toContain(`href="/places/${second.id}?kolekcja=${collection.slug}"`);
      });

      it("has no card of the chosen place (D-49), also with a place in the address", async () => {
        for (const value of [second.id, outsider, "nie-uuid"]) {
          const html = await render({ miejsce: value });

          expect(html).not.toContain("Wybrane miejsce");
          expect(html).not.toContain("Wybierz kartę miejsca");
          expect(html).not.toContain("panel-miejsca");
          expect(html).not.toContain('aria-current="true"');
        }

        expect(mocks.place).not.toHaveBeenCalled();
      });

      it("keeps the selection of the places of the past visits (checkboxes) in the list", async () => {
        const html = await render();

        expect(html).toContain("Zaznacz odwiedzone");
      });

      it("shows the thumbnail on the card of a place with a photo, and none on a card without", async () => {
        const html = await render();
        const card = (placeId: string) => {
          const from = html.indexOf(`href="/places/${placeId}?kolekcja=`);

          return html.slice(from, html.indexOf("</li>", from));
        };

        expect(card(second.id)).toContain("<img");
        expect(card(second.id)).toContain(`src="/media/p/${second.thumb.photoId}/w400"`);
        expect(card(third.id)).not.toContain("<img");
      });

      it("has no filter when the read of the kinds fails, and a plain list", async () => {
        mocks.kinds.mockRejectedValue(new Error("db down"));

        const html = await render({ stan: "odwiedzone" });

        expect(html).not.toContain("Filtr miejsc");
        expect(html).toContain("Brama");
        expect(html).toContain("Zamek");
      });
    });

    describe("for a guest", () => {
      beforeEach(() => {
        mocks.actor.mockResolvedValue(null);
      });

      it("has no filter and no state, and links the cards to the places", async () => {
        const html = await render({ stan: "odwiedzone" });

        expect(html).not.toContain("Filtr miejsc");
        expect(html).toContain(`href="/places/${second.id}?kolekcja=${collection.slug}"`);
        expect(html).toContain("Brama");
        expect(html).toContain("<p");
        expect(html).toContain(">Chcesz dodać tę kolekcję do swoich?</p>");
        expect(html).toContain(">Tak, zakładam konto</a>");
        expect(html).toContain(">Mam konto</a>");
        expect(html).toContain(
          "Wystarczy e-mail. Wrócisz tutaj, a kolekcja będzie już zapisana.</p>",
        );
        // Both entrances carry the wish to save back to the collection.
        expect(html).toContain("/login/zaloz-konto?returnTo=%2Fcollections%2F");
        expect(html).toContain("zapisz%3D1");
        expect(html).toMatch(/href="\/login\?returnTo=%2Fcollections%2F[^"]*zapisz%3D1"/);
        expect(html).not.toContain("Z kontem zapiszesz tę kolekcję");
      });
    });
  });
});
