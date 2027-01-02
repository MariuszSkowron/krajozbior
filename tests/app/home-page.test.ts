import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jsonLdOf, withoutJsonLd } from "../support/json-ld-html";

const mocks = vi.hoisted(() => ({
  getActor: vi.fn(),
  getHomeAlbum: vi.fn(),
  listSaved: vi.fn(),
  listRecent: vi.fn(),
  listNearby: vi.fn(),
  getBanner: vi.fn(),
  getHomeBanner: vi.fn(),
  getHomePublicReads: vi.fn(),
  getNewDescriptions: vi.fn(),
  listLatestNews: vi.fn(),
  connection: vi.fn(),
  getProfile: vi.fn(),
  listOwn: vi.fn(),
  lastVisited: vi.fn(),
  visitKinds: vi.fn(),
  getCollection: vi.fn(),
  listMyEvents: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/features/identity/infrastructure", () => ({
  getIdentityProvider: () => ({ getActor: mocks.getActor }),
}));
vi.mock("@/features/album/infrastructure/album-deps", () => ({ getAlbumDeps: () => ({}) }));
vi.mock("@/features/catalog/infrastructure/catalog-deps", () => ({ getCatalogDeps: () => ({}) }));
vi.mock("@/features/profile/infrastructure/profile-deps", () => ({ getProfileDeps: () => ({}) }));
vi.mock("@/features/profile/application/profile", () => ({ getMyProfile: mocks.getProfile }));
vi.mock("@/features/own-collections/infrastructure/own-collections-deps", () => ({
  getOwnCollectionsDeps: () => ({}),
}));
vi.mock("@/features/own-collections/application/own-collections", () => ({
  listOwnCollections: mocks.listOwn,
}));
vi.mock("@/features/album/application/home-album", () => ({ getHomeAlbum: mocks.getHomeAlbum }));
vi.mock("@/features/album/application/saved-collections", () => ({
  listMySavedCollectionSlugs: mocks.listSaved,
}));
vi.mock("@/features/catalog/application/public-catalog", () => ({
  listRecentlyPublishedCollections: mocks.listRecent,
  listNearbyCandidates: mocks.listNearby,
  getCollectionBanner: mocks.getBanner,
  getHomeBanner: mocks.getHomeBanner,
  getHomePublicReads: mocks.getHomePublicReads,
  getNewDescriptions: mocks.getNewDescriptions,
  getPublishedCollection: mocks.getCollection,
}));
vi.mock("@/features/visits/infrastructure/visit-deps", () => ({ getVisitDeps: () => ({}) }));
vi.mock("@/features/visits/application/mark-past-visits", () => ({
  getMyLastVisitedPlaceOfCollection: mocks.lastVisited,
  listMyVisitKindsOfCollection: mocks.visitKinds,
}));
vi.mock("@/features/news/infrastructure/news-read-deps", () => ({ getNewsReadDeps: () => ({}) }));
vi.mock("@/features/news/application/public-news", () => ({
  listLatestNews: mocks.listLatestNews,
}));
vi.mock("@/features/events/infrastructure/events-read-deps", () => ({
  getEventsReadDeps: () => ({}),
}));
vi.mock("@/features/events/application/public-events", () => ({
  listMyUpcomingEvents: mocks.listMyEvents,
}));
vi.mock("next/server", () => ({ connection: mocks.connection }));
// The save button of the nudge is a client component; here it only has to render.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const { default: HomePage, metadata: homeMetadata } = await import("@/app/page");

describe("the metadata of the home page (SEO PR-A, PR-B)", () => {
  it("points to the address without parameters", () => {
    expect(homeMetadata.alternates?.canonical).toBe("/");
  });

  it("has a title with the words people search for, and a preview with the default image", () => {
    expect(homeMetadata.title).toBe("Krajozbiór — krainy, zabytki i ciekawe miejsca w Polsce");
    expect(homeMetadata.openGraph).toMatchObject({
      type: "website",
      siteName: "Krajozbiór",
      locale: "pl_PL",
      url: "/",
      title: "Krajozbiór — krainy, zabytki i ciekawe miejsca w Polsce",
      images: [{ url: "/og-default.jpg", width: 1200, height: 630 }],
    });
    expect(homeMetadata.twitter).toMatchObject({ card: "summary_large_image" });
  });
});

const id = "11111111-1111-4111-8111-111111111111";

type Search = Record<string, string | string[] | undefined>;

async function renderRaw(search: Search = {}): Promise<string> {
  return renderToStaticMarkup(await HomePage({ searchParams: Promise.resolve(search) }));
}

// The visible markup: the structured data (SEO PR-C) repeats the slogan and is checked on its own.
async function render(search: Search = {}): Promise<string> {
  return withoutJsonLd(await renderRaw(search));
}

const discover = [
  {
    id: "c1",
    slug: "mosty-i-zamki",
    title: "Mosty i zamki",
    region: "pomorskie",
    extraRegions: [],
    organization: { name: "Gmina A" },
    placeCount: 3,
    cover: null,
    kind: "land",
  },
];

const coverOf = (photoId: string) => ({ photoId, width: 1600, height: 1000, altText: "Zamek" });

const banner = {
  ...coverOf("ph1"),
  title: null,
  authorText: "Jan Autor",
  authorUrl: null,
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Zamek.jpg",
  sourceKind: "commons_import",
  licenseCode: "cc-by-sa-4.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
  licenseLabel: "CC BY-SA 4.0",
  placeId: "p9",
  placeName: "Zamek w Płotach",
};

const nearby = [
  {
    slug: "mosty-i-zamki",
    title: "Mosty i zamki",
    region: "pomorskie",
    placeCount: 3,
    points: [[54.1, 18.8]],
    firstPublishedAt: "2026-11-01T10:00:00.000Z",
  },
];

const album = {
  summary: { discoveredPlaces: 7, regions: 2, savedCollections: 1 },
  homeReturn: { hasSaved: true, remaining: [], saveNudge: null },
  favorites: [
    {
      id: "c2",
      slug: "wiezyce",
      title: "Wieżyce",
      region: "lodzkie",
      progress: { kind: "progress", visited: 1, total: 4 },
    },
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `f${i}`,
      slug: `f-${i}`,
      title: `Ulubiona ${i}`,
      region: "lodzkie",
      progress: { kind: "empty" },
    })),
  ],
  recentVisits: [
    {
      id: "v1",
      kind: "past",
      visitedAt: new Date("2026-11-17T12:00:00Z"),
      visitedOn: "2019-03-01",
      precision: "month",
      place: { id: "p1", name: "Wieża ciśnień", address: "Tczew" },
    },
    {
      id: "v2",
      kind: "on_site",
      visitedAt: new Date("2026-11-16T12:00:00Z"),
      visitedOn: null,
      precision: null,
      place: null,
    },
  ],
};

// The album of an explorer who has not visited or saved anything yet.
function newAlbum() {
  return {
    ...album,
    summary: { discoveredPlaces: 0, regions: 0, savedCollections: 0 },
    favorites: [],
    recentVisits: [],
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-22T10:00:00Z"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  mocks.getActor.mockReset().mockResolvedValue(null);
  mocks.listRecent.mockReset().mockResolvedValue(discover);
  mocks.listNearby.mockReset().mockResolvedValue(nearby);
  // (Not called by the page any more; kept to prove it.)
  mocks.getBanner.mockReset().mockResolvedValue(null);
  mocks.getHomeBanner.mockReset().mockResolvedValue(null);
  mocks.connection.mockReset().mockResolvedValue(undefined);
  mocks.getHomePublicReads.mockReset().mockResolvedValue({ placeOfDay: null, newCollections: [] });
  mocks.listLatestNews.mockReset().mockResolvedValue([]);
  mocks.getNewDescriptions.mockReset().mockResolvedValue([]);
  mocks.getHomeAlbum.mockReset().mockResolvedValue({ status: "ok", value: album });
  mocks.listSaved.mockReset().mockResolvedValue({ status: "ok", value: [] });
  mocks.getProfile.mockReset().mockResolvedValue({ status: "ok", value: { firstName: "Anna" } });
  mocks.listOwn.mockReset().mockResolvedValue({ status: "ok", value: [] });
  // No visit in the banner collection yet: the goal is its first unvisited place.
  mocks.lastVisited.mockReset().mockResolvedValue({ status: "ok", value: null });
  mocks.visitKinds.mockReset().mockResolvedValue({ status: "ok", value: [] });
  mocks.getCollection.mockReset().mockResolvedValue({ status: "not_found" });
  mocks.listMyEvents.mockReset().mockResolvedValue({ status: "ok", value: [] });
});

describe("structured data of the home page (SEO PR-C)", () => {
  it("describes the site and its publisher, the same for a guest and a signed-in explorer", async () => {
    const guest = jsonLdOf(await renderRaw());

    mocks.getActor.mockResolvedValue({ id, role: "user" });

    expect(guest.map((block) => block["@type"])).toEqual(["WebSite", "Organization"]);
    expect(jsonLdOf(await renderRaw())).toEqual(guest);
  });
});

describe("announcement of events with a special card (E6-2)", () => {
  const signedIn = () => mocks.getActor.mockResolvedValue({ id, role: "user" });
  const tomorrow = {
    id: "ev1",
    name: "Noc Muzeów",
    startsAt: new Date("2026-11-23T09:00:00Z"),
    endsAt: new Date("2026-11-23T17:00:00Z"),
    status: "announced" as const,
    collectionSlug: "wiezyce",
    collectionTitle: "Wieżyce",
  };

  it("shows a signed-in explorer the event of a saved collection, with the label above the name", async () => {
    vi.stubEnv("EVENTS_ANNOUNCE_ENABLED", "true");
    signedIn();
    mocks.listMyEvents.mockResolvedValue({ status: "ok", value: [tomorrow] });

    const html = await render();
    const section =
      html.match(/<section[^>]*aria-labelledby="wydarzenia-title"[\s\S]*?<\/section>/)?.[0] ?? "";

    expect(section).toContain("Wydarzenia w Twoich kolekcjach");
    expect(section.indexOf("Wydarzenie z kartą specjalną")).toBeLessThan(
      section.indexOf("Noc Muzeów"),
    );
    expect(section).toContain("poniedziałek, 23 listopada, 10:00–18:00");
    expect(section).toContain('href="/collections/wiezyce"');
    expect(section).toContain(
      "Przed wydarzeniem zaloguj się ponownie: na miejscu nie poczekasz na kod z e-maila.",
    );
    // Facts only: no countdown and no pressure.
    expect(section).not.toMatch(/ostatnia szansa|zostało|pozostało/i);
  });

  it("does not invite to sign in again while the event is already running", async () => {
    signedIn();
    mocks.listMyEvents.mockResolvedValue({
      status: "ok",
      value: [
        {
          ...tomorrow,
          startsAt: new Date("2026-11-22T09:00:00Z"),
          endsAt: new Date("2026-11-22T17:00:00Z"),
        },
      ],
    });

    const html = await render();

    expect(html).toContain("Noc Muzeów");
    expect(html).not.toContain("Przed wydarzeniem zaloguj się ponownie");
  });

  it("invites to sign in again once when one event runs and another is still to come", async () => {
    signedIn();
    mocks.listMyEvents.mockResolvedValue({
      status: "ok",
      value: [
        {
          ...tomorrow,
          id: "running",
          name: "Dni Wieżyc",
          startsAt: new Date("2026-11-22T09:00:00Z"),
          endsAt: new Date("2026-11-22T17:00:00Z"),
        },
        tomorrow,
      ],
    });

    const html = await render();
    const sentence = "Przed wydarzeniem zaloguj się ponownie";

    expect(html).toContain("Dni Wieżyc");
    expect(html).toContain("Noc Muzeów");
    expect(html.split(sentence)).toHaveLength(2);
  });

  it("names the event without a card while the announcement switch is off", async () => {
    vi.stubEnv("EVENTS_ANNOUNCE_ENABLED", "false");
    signedIn();
    mocks.listMyEvents.mockResolvedValue({ status: "ok", value: [tomorrow] });

    const html = await render();
    const section =
      html.match(/<section[^>]*aria-labelledby="wydarzenia-title"[\s\S]*?<\/section>/)?.[0] ?? "";

    expect(section).toContain("Noc Muzeów");
    expect(section).not.toContain("z kartą specjalną");
  });

  it("does not read events for a guest and shows no section", async () => {
    const html = await render();

    expect(mocks.listMyEvents).not.toHaveBeenCalled();
    expect(html).not.toContain("wydarzenia-title");
  });

  it("shows no section when no event is near", async () => {
    signedIn();

    expect(await render()).not.toContain("wydarzenia-title");
  });

  it("leaves the page whole when the read fails (the section only is missing)", async () => {
    signedIn();
    mocks.listMyEvents.mockRejectedValue(new Error("db down"));

    const html = await render();

    expect(html).not.toContain("wydarzenia-title");
    expect(html).toContain("Dzień dobry");
  });
});

describe("news on the home page", () => {
  const newsBase = {
    kind: "guide" as const,
    lead: "Krótki tekst.",
    publishedAt: new Date("2026-11-20T10:00:00Z"),
    eventStartsOn: null,
    eventEndsOn: null,
    organization: { name: "Krajozbiór — redakcja", slug: "krajozbior-redakcja" },
    verification: "editorial" as const,
  };

  it("shows a thumbnail next to an item with a photo and none next to an item without one", async () => {
    mocks.listLatestNews.mockResolvedValue([
      {
        ...newsBase,
        slug: "ze-zdjeciem",
        title: "Wpis ze zdjęciem",
        cover: { photoId: "abc", width: 1280, height: 853, altText: "x" },
      },
      { ...newsBase, slug: "bez-zdjecia", title: "Wpis bez zdjęcia", cover: null },
    ]);

    const html = await render();
    const section =
      html.match(/<section[^>]*aria-labelledby="aktualnosci-title"[\s\S]*?<\/section>/)?.[0] ?? "";
    const [withPhoto = "", withoutPhoto = ""] = section.split("<li").slice(1);

    expect(withPhoto).toContain('src="/media/p/abc/w400"');
    expect(withPhoto).toContain('alt=""');
    expect(withoutPhoto).toContain("Wpis bez zdjęcia");
    expect(withoutPhoto).not.toContain("<img");
  });

  it("puts a photo outside the field's proportions whole on a blurred backdrop", async () => {
    mocks.listLatestNews.mockResolvedValue([
      {
        ...newsBase,
        slug: "pano",
        title: "Panorama",
        cover: { photoId: "abc", width: 2000, height: 500, altText: "x" },
      },
    ]);

    const html = await render();

    expect(html).toMatch(/<img[^>]*imageBackdrop/);
    expect(html).toMatch(/<img class="[^"]*imageWhole/);
  });
});

describe("home page of a guest", () => {
  it("shows the introduction, the login link and the collections to discover", async () => {
    const html = await render();

    expect(html).toMatch(/<h1[^>]*>Zbuduj własną/);
    // "Znajdź swoją krainę" is the main button, "Załóż konto" the second; under them the way in
    // for people who already have an account.
    expect(html).toContain(
      "89 krain, od Kaszub po Bieszczady. Wybierz swoją, odkrywaj miejsce po miejscu i zachowaj ślad po każdej wyprawie.",
    );
    expect(html).toMatch(
      /<a class="button button--primary" href="\/search">Znajdź swoją krainę<\/a>/,
    );
    expect(html).toMatch(
      /<a [^>]*class="button button--outline[^"]*"[^>]*href="\/login\/zaloz-konto"[^>]*>Załóż konto<\/a>/,
    );
    expect(html).not.toContain("Zobacz kolekcje");
    expect(html).toMatch(/Masz już konto\? <a [^>]*href="\/login"[^>]*>Zaloguj się<\/a>/);
    expect(html).not.toContain("ciekawych miejsc");
    expect(html).toContain('id="do-odkrycia"');
    expect(html).toContain("Mosty i zamki");
    expect(html).toContain("3 miejsca · Gmina A");
    expect(html).toContain('href="/collections/mosty-i-zamki"');
    expect(html).not.toContain("Profil");
    expect(html).not.toContain("Odkryte miejsca");
    // E12-2: the search field and the link to all collections.
    expect(html).toMatch(/<form (?=[^>]*action="\/search")(?=[^>]*role="search")/);
    expect(html).toMatch(/<label [^>]*for="home-search-q"[^>]*>Szukaj miejsc i kolekcji<\/label>/);
    expect(html).toMatch(
      /<input [^>]*type="search"[^>]*name="q"|<input [^>]*name="q"[^>]*type="search"/,
    );
    expect(html).toMatch(/<a [^>]*href="\/search"[^>]*>Wszystkie kolekcje<\/a>/);
    expect(mocks.getHomeAlbum).not.toHaveBeenCalled();
  });

  it.each([
    ["a guest", null, album, ["home-search"]],
    ["a new explorer", { id, role: "user" }, newAlbum(), ["home-search"]],
    [
      "an explorer without a saved collection",
      { id, role: "user" },
      { ...album, favorites: [] },
      ["home-search"],
    ],
    // Two forms for the two widths; CSS shows one of them.
    [
      "an explorer with a saved collection",
      { id, role: "user" },
      album,
      ["home-search", "home-search-phone"],
    ],
  ])("offers the voivodeship next to the phrase to %s", async (_, actor, value, forms) => {
    mocks.getActor.mockResolvedValue(actor);
    mocks.getHomeAlbum.mockResolvedValue({ status: "ok", value });
    const html = await render();

    expect(html.match(/role="search"/g)).toHaveLength(forms.length);
    for (const form of forms) {
      expect(html).toMatch(new RegExp(`<label [^>]*for="${form}-region"[^>]*>Województwo</label>`));
      expect(html).toMatch(
        new RegExp(`<select (?=[^>]*id="${form}-region")(?=[^>]*name="region")`),
      );
    }
    // No choice is preselected: the search covers the whole country.
    expect(html.match(/<option value="" selected="">Cała Polska<\/option>/g)).toHaveLength(
      forms.length,
    );
  });

  it("shows the fixed banner photo with the place as a link and the full credit", async () => {
    mocks.listRecent.mockResolvedValue([{ ...discover[0], cover: coverOf("ph1") }]);
    mocks.getBanner.mockResolvedValue(banner);
    const html = await render();

    expect(mocks.getBanner).toHaveBeenCalledWith("mosty-i-zamki", expect.anything());
    expect(html).toMatch(/<img [^>]*src="\/media\/p\/ph1\/main"[^>]*fetchPriority="high"/);
    expect(html).toMatch(/<a [^>]*href="\/places\/p9"[^>]*>Zamek w Płotach<\/a>/);
    expect(html).toContain("fot. Jan Autor");
    expect(html).not.toContain("Autor:");
    expect(html).toContain('href="/zrodla#zdjecia">zmieniono</a>');
    expect(html).not.toContain("Tę kopię udostępniamy");
    // D-71: the alt text of the banner is the name of the place, not the title of the file.
    expect(html).toMatch(/<img [^>]*alt="Zamek w Płotach"/);
    expect(html).toContain("CC BY-SA 4.0");
    expect(html).toContain("<em>mapę Polski</em>");
    // The search button is an outline button; the primary one is on the banner.
    expect(html).toMatch(/<button [^>]*class="button button--outline"[^>]*>Szukaj<\/button>/);
  });

  it("shows the photo drawn from the pool with its crop and credit, after connection()", async () => {
    mocks.getHomeBanner.mockResolvedValue({
      ...banner,
      photoId: "drawn",
      placeId: "p7",
      placeName: "Zamek w Krągu",
      focus: { wide: "50% 40%", narrow: "55% 50%" },
    });
    const html = await render();

    expect(mocks.connection).toHaveBeenCalled();
    expect(mocks.getBanner).not.toHaveBeenCalled();
    expect(html).toMatch(/<img [^>]*src="\/media\/p\/drawn\/main"/);
    expect(html).toContain("--focus-wide:50% 40%");
    expect(html).toContain("--focus-narrow:55% 50%");
    expect(html).toMatch(/<a [^>]*href="\/places\/p7"[^>]*>Zamek w Krągu<\/a>/);
  });

  it("falls back to the fixed photo when the pool gives nothing or its read fails", async () => {
    mocks.listRecent.mockResolvedValue([{ ...discover[0], cover: coverOf("ph1") }]);
    mocks.getBanner.mockResolvedValue(banner);

    for (const empty of [() => Promise.resolve(null), () => Promise.reject(new Error("db"))]) {
      mocks.getHomeBanner.mockImplementation(empty);
      const html = await render();

      expect(html).toMatch(/<img [^>]*src="\/media\/p\/ph1\/main"/);
      expect(html).not.toContain("--focus-wide");
    }

    expect(console.error).toHaveBeenCalledWith("Home banner pool read failed:", "Error");
  });

  it("keeps the introduction on a calm placeholder when no collection has a photo", async () => {
    const html = await render();

    expect(html).toMatch(/<h1[^>]*>Zbuduj własną/);
    expect(html).toMatch(/<a [^>]*href="\/login"[^>]*>Zaloguj się<\/a>/);
    expect(mocks.getBanner).not.toHaveBeenCalled();
    expect(html).not.toContain("<img");
  });

  it("tells that there are no collections yet, and shows a message when the read fails", async () => {
    mocks.listRecent.mockResolvedValue([]);
    expect(await render()).toContain("Nie ma jeszcze opublikowanych kolekcji");

    mocks.listRecent.mockRejectedValue(new Error("db down: secret-host"));
    const html = await render();

    expect(html).toMatch(/role="alert"[^>]*>Nie udało się wczytać kolekcji\. Odśwież stronę\./);
    expect(html).toContain("Zaloguj się");
    expect(console.error).toHaveBeenCalledWith("Home collections read failed:", "Error");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });

  it("shows the guest version and logs only the error class when the session lookup fails", async () => {
    mocks.getActor.mockRejectedValue(new Error("auth down: secret-session-id"));

    const html = await render();

    expect(html).toContain("Zaloguj się");
    expect(console.error).toHaveBeenCalledWith("Session lookup failed:", "Error");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });

  it("confirms a sign-out and a failed sign-out in a status region", async () => {
    expect(await render({ wylogowano: "1" })).toMatch(/role="status"[^>]*>Wylogowano\./);
    expect(await render({ wylogowanie: "blad" })).toMatch(
      /role="status"[^>]*>Nie udało się wylogować\./,
    );
    // After „Nie akceptuję” the page says the address is gone, never that it was only saved.
    const declined = await render({ wylogowano: "odmowa" });

    expect(declined).toContain("Usunęliśmy konto razem z adresem e-mail.");
    expect(declined).not.toContain("Zapisaliśmy");
    // The account stays: no pointer to the settings (the terms screen covers them), only the
    // privacy address to ask for the deletion.
    const kept = await render({ wylogowano: "odmowa-konto" });

    expect(kept).toContain("Konto zostaje i zadziała po akceptacji regulaminu.");
    expect(kept).toContain(
      '<a href="mailto:prywatnosc@krajozbior.pl">prywatnosc@krajozbior.pl</a>',
    );
    expect(kept).not.toContain("w ustawieniach");
    expect(await render({ wylogowano: "odmowa-blad" })).toContain("nie udało się usunąć konta");
    // Nothing of the sign-out in the default page (the sorting status region is empty).
    const plain = await render();

    expect(plain.match(/role="status"/g)).toHaveLength(1);
    expect(plain).toMatch(/<p role="status"[^>]*><\/p>/);
    expect(plain).not.toContain("Wylogowano.");
    expect(plain).not.toContain("Nie udało się wylogować");
  });

  it("has one section of collections with the sorting button, and no separate W okolicy (K-34, D-49)", async () => {
    const html = await render();

    expect(html).not.toContain("W okolicy");
    expect(html.match(/<h2[^>]*>Kolekcje do odkrycia<\/h2>/g)).toHaveLength(1);
    // Gość: sekcja z „Pokaż najbliższe” stoi zaraz pod wyszukiwarką, przed „Miejscem dnia”.
    expect(html.indexOf('id="home-search-q"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="home-search-q"')).toBeLessThan(html.indexOf('id="odkrycie-title"'));
    if (html.includes('id="miejsce-dnia-title"')) {
      expect(html.indexOf('id="odkrycie-title"')).toBeLessThan(
        html.indexOf('id="miejsce-dnia-title"'),
      );
    }
    // The button appears only once the component is ready in the browser (paczka S): the
    // server render has no button yet, only the empty status region.
    expect(html).not.toContain("Pokaż najbliższe");
    expect(html).not.toContain("Położenie zostaje w tej przeglądarce.");
    expect(html).toMatch(/<p role="status"[^>]*><\/p>/);
    expect(html.match(/href="\/collections\/mosty-i-zamki"/g)).toHaveLength(1);
    // A wider layout on a computer (K-35) and a link with a class of its own (K-36).
    expect(html).toMatch(/class="content-width-wide /);
    expect(html).toMatch(
      /<a class="[^"]*sectionLink[^"]*" href="\/search">Wszystkie kolekcje<\/a>/,
    );
  });

  // Paczka 3 fix: the places of the collections are fetched after a click, never sent with the
  // page (neither in the HTML nor in the props of the client component).
  it("does not read or send the coordinates of the places on the home page", async () => {
    const html = await render();

    expect(mocks.listNearby).not.toHaveBeenCalled();
    expect(html).toContain("Mosty i zamki");
    expect(html).not.toMatch(/54\.1|18\.8|"points"|latitude|longitude/);
  });

  it("says an existing account was signed in, only for a signed-in person and the exact mark", async () => {
    mocks.getActor.mockResolvedValue({ id, role: "user" });
    mocks.getHomeAlbum.mockResolvedValue({ status: "forbidden" });
    mocks.listSaved.mockResolvedValue({ status: "forbidden" });

    expect(await render({ wejscie: "istnieje" })).toContain(
      "Masz już konto z tym adresem — zalogowaliśmy Cię.",
    );
    expect(await render({ wejscie: "logowanie" })).not.toContain("Masz już konto z tym adresem");

    // A guest sees nothing (the mark in a link must not tell anything about an address).
    mocks.getActor.mockResolvedValue(null);
    expect(await render({ wejscie: "istnieje" })).not.toContain("zalogowaliśmy Cię");
  });

  it("does not read own collections for a guest", async () => {
    await render();

    expect(mocks.listOwn).not.toHaveBeenCalled();
  });

  it("confirms a deleted account (E9-5) only for the exact signal", async () => {
    expect(await render({ konto: "usuniete" })).toMatch(
      /role="status"[^>]*>Twoje konto zostało usunięte\./,
    );
    // Only the empty status region of the sorting remains; no deletion message.
    const other = await render({ konto: "inne" });

    expect(other.match(/role="status"/g)).toHaveLength(1);
    expect(other).toMatch(/<p role="status"[^>]*><\/p>/);
    expect(other).not.toContain("Twoje konto zostało usunięte.");
  });
});

describe("the example map and „Jak to działa” (docs#144)", () => {
  const land = (withPhoto: number, total = 14) => ({
    status: "ok",
    value: {
      placeCount: total,
      places: Array.from({ length: total }, (_, i) => ({
        id: `z${i}`,
        name: `Twierdza ${i + 1}`,
        thumb: i < withPhoto ? { photoId: `zp${i}`, width: 800, height: 600 } : null,
      })),
    },
  });
  const example = (html: string) =>
    html.match(/<section[^>]*aria-labelledby="przyklad-title"[\s\S]*?<\/section>/)?.[0] ?? "";
  const newAccount = () => {
    mocks.getActor.mockResolvedValue({ id, role: "user" });
    mocks.getHomeAlbum.mockResolvedValue({ status: "ok", value: newAlbum() });
  };

  it("shows a guest six places of the land with photos, three of them visited, in one sentence", async () => {
    mocks.getCollection.mockResolvedValue(land(9));

    const html = await render();
    const section = example(html);

    expect(mocks.getCollection).toHaveBeenCalledWith("ziemia-klodzka-n1s2cj", expect.anything());
    expect(section).toContain("Tak rośnie Twoja mapa");
    expect(section.replaceAll("<!-- -->", "")).toContain(
      "Przykład: Ziemia Kłodzka, 3 z 14 odkrytych.",
    );
    expect(section.replaceAll("<!-- -->", "")).toContain("Ziemia Kłodzka · 3 z 14 odkrytych");
    expect(section.match(/<li/g)).toHaveLength(6);
    expect(section.match(/Odwiedzone/g)).toHaveLength(3);
    expect(section).toMatch(/<ul [^>]*aria-hidden="true"/);
    expect(section.match(/<a /g)).toHaveLength(1);
    expect(section).toContain('href="/collections/ziemia-klodzka-n1s2cj">Zobacz Ziemię Kłodzką');
    expect(section).not.toContain("w Twoim tempie");
  });

  it("keeps a one-letter preposition of a tile name on the line of the next word", async () => {
    const collection = land(6);

    collection.value.places[0]!.name = "Zamek w Gorzanowie";
    mocks.getCollection.mockResolvedValue(collection);

    expect(example(await render())).toContain("Zamek w\u00a0Gorzanowie");
  });

  it("shows a guest the order: search, the example, the steps, the collections", async () => {
    mocks.getCollection.mockResolvedValue(land(6));

    const html = await render();
    const order = ['role="search"', "przyklad-title", "jak-title", "odkrycie-title"].map((mark) =>
      html.indexOf(mark),
    );

    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(-1);
    expect(html).toContain("<strong>Wybierz miejsce i ruszaj.</strong>");
    expect(html).toMatch(
      /Masz za sobą lata wycieczek\? <a [^>]*href="\/login\/zaloz-konto"[^>]*>Załóż konto<\/a> i dodaj też dawne wizyty\./,
    );
    expect(html).toContain(
      "Mapy Google doprowadzą Cię na miejsce. Ślad po wizycie zostanie tutaj.",
    );
    expect(html).toContain('href="/o-krajozbiorze"');
    expect(html.match(/<h1/g)).toHaveLength(1);
    // Nothing about stamps or a passport until they exist.
    expect(await renderRaw()).not.toMatch(/piecząt|paszport/i);
  });

  it("shows a new account the example under its own title, without the steps", async () => {
    newAccount();
    mocks.getCollection.mockResolvedValue(land(6));

    const html = await render();

    expect(example(html)).toContain("Tak będzie rosła Twoja mapa");
    expect(html.indexOf('role="search"')).toBeLessThan(html.indexOf("przyklad-title"));
    expect(html).not.toContain("jak-title");
  });

  it("shows no example to an explorer with a saved collection", async () => {
    mocks.getActor.mockResolvedValue({ id, role: "user" });
    mocks.getCollection.mockResolvedValue(land(6));

    expect(await render()).not.toContain("przyklad-title");
  });

  it.each([
    ["there is no such land", () => Promise.resolve({ status: "not_found" })],
    ["it has fewer than six photos", () => Promise.resolve(land(5))],
    ["its read fails", () => Promise.reject(new Error("db down: secret-land"))],
  ])("leaves out the example only when %s", async (_, read) => {
    mocks.getCollection.mockImplementation(read);

    const html = await render();

    expect(html).not.toContain("przyklad-title");
    expect(html).toContain("jak-title");
    expect(html).toContain("Mosty i zamki");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });
});

describe("home page of a signed-in explorer", () => {
  beforeEach(() => {
    mocks.getActor.mockResolvedValue({ id, role: "user" });
  });

  it("shows the summary, the favourites with X/Y progress, the visits and the collections to discover", async () => {
    const html = await render();

    expect(html).toMatch(/<h1[^>]*>Dzień dobry, <em>Anna<\/em><\/h1>/);
    // K-37: no announcement of what is below and no "Profil" button (the menu has it).
    expect(html).not.toContain("Oto Twój album");
    expect(html).not.toContain("Profil");
    expect(html).not.toContain("Zaloguj się");
    expect(html).toMatch(/<dt>Odkryte miejsca<\/dt><dd>7<\/dd>/);
    expect(html).toMatch(/<dt>Regiony<\/dt><dd>2<\/dd>/);
    expect(html).toMatch(/<dt>Zapisane kolekcje<\/dt><dd>1<\/dd>/);
    expect(html).toContain("Wieżyce");
    expect(html).toContain("1/4");
    expect(html).toMatch(/<a [^>]*href="\/my\/collections"[^>]*>Wszystkie moje kolekcje<\/a>/);
    expect(html).toContain("Wieża ciśnień");
    expect(html).toContain("marzec 2019");
    expect(html).toContain("z przeszłości");
    expect(html).toContain("Miejsce nie jest już dostępne");
    expect(html).toContain("potwierdzona na miejscu");
    expect(html).toContain("Mosty i zamki");
    // The phone shows the first four favourites; the rest only on a wide screen.
    expect(html.match(/phoneHidden/g)?.length ?? 0).toBe(2);
  });

  it("leaves a saved collection out of the collections to discover (W-07)", async () => {
    mocks.listRecent.mockResolvedValue([
      ...discover,
      { ...discover[0], id: "c9", slug: "inna", title: "Inna kolekcja" },
    ]);
    mocks.listSaved.mockResolvedValue({ status: "ok", value: ["mosty-i-zamki"] });

    const html = await render();

    expect(html).not.toContain('href="/collections/mosty-i-zamki"');
    expect(html).toContain('href="/collections/inna"');
  });

  it("asks for more collections than it shows and trims to twelve after the filter (W-07)", async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({
      ...discover[0],
      id: `m${i}`,
      slug: `m-${i}`,
      title: `Kolekcja ${i}`,
    }));

    mocks.listSaved.mockResolvedValue({ status: "ok", value: ["m-0", "m-1"] });
    mocks.listRecent.mockResolvedValue(many);

    const html = await render();

    // All published collections are read (the nearest button picks from all); twelve of the
    // not saved ones are shown.
    expect(mocks.listRecent).toHaveBeenCalledWith(200, expect.anything());
    expect(html).not.toContain('href="/collections/m-0"');
    expect(html).not.toContain('href="/collections/m-1"');
    expect(html.match(/href="\/collections\/m-\d+"/g)).toHaveLength(12);
  });

  it("draws the twelve cards by the day in Poland", async () => {
    mocks.listRecent.mockResolvedValue(
      Array.from({ length: 30 }, (_, i) => ({
        ...discover[0],
        id: `d${i}`,
        slug: `d-${i}`,
        title: `Kolekcja ${i}`,
      })),
    );
    const today = async () =>
      [...(await render()).matchAll(/href="\/collections\/(d-\d+)"/g)].map((match) => match[1]);

    // 23:30 UTC is already the next day in Poland.
    vi.setSystemTime(new Date("2026-11-22T10:00:00Z"));
    const first = await today();

    vi.setSystemTime(new Date("2026-11-22T20:00:00Z"));
    expect(await today()).toEqual(first);

    vi.setSystemTime(new Date("2026-11-22T23:30:00Z"));
    expect(await today()).not.toEqual(first);
    expect(first).toHaveLength(12);
  });

  it("shows no collection twice: 'Do odkrycia' skips the ones shown as new", async () => {
    const many = Array.from({ length: 6 }, (_, i) => ({
      ...discover[0],
      id: `n${i}`,
      slug: `n-${i}`,
      title: `Kolekcja ${i}`,
    }));

    mocks.listRecent.mockResolvedValue(many);
    mocks.getHomePublicReads.mockResolvedValue({
      placeOfDay: null,
      newCollections: many.slice(0, 3).map((collection) => ({
        ...collection,
        firstPublishedAt: new Date("2026-11-20T10:00:00Z"),
      })),
    });

    const html = await render();
    const links = [...html.matchAll(/href="\/collections\/(n-\d+)"/g)].map((match) => match[1]);

    expect(links).toHaveLength(new Set(links).size);
    expect(links).toHaveLength(6);
  });

  it("says so when every collection is saved, and keeps the whole list when the read fails (W-07)", async () => {
    mocks.listSaved.mockResolvedValue({ status: "ok", value: ["mosty-i-zamki"] });

    const html = await render();

    expect(html).toContain("Masz zapisane wszystkie kolekcje.");
    expect(html).not.toContain("Nie ma jeszcze opublikowanych kolekcji");

    mocks.listSaved.mockRejectedValue(new Error("db down: secret-saved"));

    const failed = await render();

    expect(failed).toContain('href="/collections/mosty-i-zamki"');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });

  it("greets without a name when the profile has none, or cannot be read (K-37)", async () => {
    mocks.getProfile.mockResolvedValue({ status: "ok", value: { firstName: null } });
    expect(await render()).toMatch(/<h1[^>]*>Dzień dobry<\/h1>/);

    mocks.getProfile.mockRejectedValue(new Error("db down: secret-profile"));
    expect(await render()).toMatch(/<h1[^>]*>Dzień dobry<\/h1>/);
    expect(console.error).toHaveBeenCalledWith("Home profile read failed:", "Error");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });

  it("shows the cover of the first saved collection as a banner with progress, then the album", async () => {
    mocks.getBanner.mockResolvedValue(banner);
    const html = await render();

    expect(mocks.getBanner).toHaveBeenCalledWith("wiezyce", expect.anything());
    // The whole banner is one link; the credit stays outside it (links do not nest).
    expect(html).toMatch(/<a [^>]*href="\/collections\/wiezyce"[^>]*><img [^>]*alt=""/);
    expect(html).toContain("Kolekcja · Łódzkie");
    expect(html).toContain("1/4 odwiedzone");
    expect(html).toMatch(/<\/a><p [^>]*>[^<]*<a [^>]*href="\/places\/p9\?kolekcja=wiezyce"/);
    expect(html.indexOf("Moje kolekcje")).toBeLessThan(html.indexOf("Twój album"));
    // „Kolekcje do odkrycia” (z „Pokaż najbliższe”) idą zaraz po albumie, przed aktualnościami.
    expect(html.indexOf("Twój album")).toBeLessThan(html.indexOf("Kolekcje do odkrycia"));
  });

  // D-90 pkt 3: on a phone the search stands under "Moje kolekcje" in the DOM itself; the form
  // of the wider screen stays next to the greeting, and CSS hides one of the two.
  it("puts one search form at the greeting and the phone one under 'Moje kolekcje'", async () => {
    const html = await render();
    const order = [
      'id="start-title"',
      "wideSearch",
      'id="home-search-q"',
      'id="ulubione-title"',
      "phoneSearch",
      'id="home-search-phone-q"',
      'id="album-title"',
    ].map((mark) => html.indexOf(mark));

    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(-1);
    expect(order).not.toContain(-1);
  });

  it("keeps a calm placeholder banner when the saved collection has no photo", async () => {
    const html = await render();

    expect(html).toContain("Wieżyce");
    expect(html).toContain("1/4 odwiedzone");
    expect(html).not.toContain("<img");
  });

  it("shows the empty state on the banner photo for an explorer without a saved collection (Q6)", async () => {
    mocks.listRecent.mockResolvedValue([{ ...discover[0], cover: coverOf("ph1") }]);
    mocks.getBanner.mockResolvedValue(banner);
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: {
        ...album,
        summary: { discoveredPlaces: 0, regions: 0, savedCollections: 1 },
        favorites: [],
        recentVisits: [],
      },
    });
    const html = await render();

    expect(html).toContain("Zapisz pierwszą kolekcję, którą chcesz zbierać.");
    expect(html).toMatch(/<img [^>]*src="\/media\/p\/ph1\/main"/);
    expect(html).not.toContain("Zbuduj własną");
  });

  it("gives an explorer with a visit but no saved collection a way forward under the sentence", async () => {
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: {
        ...album,
        summary: { discoveredPlaces: 1, regions: 1, savedCollections: 0 },
        favorites: [],
      },
    });

    const html = await render();

    // A visit exists, so the page never says "you have nothing" (the golden path, scenario D).
    expect(html).not.toContain("Zapisz pierwszą kolekcję, którą chcesz zbierać.");
    expect(html).toMatch(
      /Twój album już się zaczął\. Zapisz kolekcję, którą chcesz zbierać\.<\/p><div[^>]*><a [^>]*href="#do-odkrycia"[^>]*>Zobacz kolekcje<\/a>/,
    );
    // The album block stays: there is a visit to show.
    expect(html).toContain("Twój album");
  });

  it("says the save sentence once when a visit comes with a nudge to save the started collection", async () => {
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: {
        ...album,
        summary: { discoveredPlaces: 1, regions: 1, savedCollections: 0 },
        favorites: [],
        homeReturn: {
          hasSaved: false,
          remaining: [],
          saveNudge: { id: "n1", slug: "nowa", title: "Nowa", visited: 1, total: 3 },
        },
      },
    });

    const html = await render();

    expect(html).not.toContain("Twój album już się zaczął.");
    expect(html).not.toContain("Zapisz pierwszą kolekcję, którą chcesz zbierać.");
    expect(html).toContain("Z kolekcji „Nowa” masz już 1 z 3 miejsc. Zapisz ją i zbieraj dalej.");
    expect(html).toMatch(/<a [^>]*href="#do-odkrycia"[^>]*>Zobacz kolekcje<\/a>/);
  });

  it("shows a new explorer (no visit, no saved collection) the big banner with the first step, not the zeros", async () => {
    mocks.getHomeBanner.mockResolvedValue({
      ...banner,
      focus: { wide: "50% 40%", narrow: "50% 40%" },
    });
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: {
        summary: { discoveredPlaces: 0, regions: 0, savedCollections: 0 },
        favorites: [],
        recentVisits: [],
      },
    });

    const html = await render();

    expect(html).toMatch(/<h1[^>]*>Wybierz swoją pierwszą kolekcję<\/h1>/);
    expect(html).toContain("Dzień dobry, Anna");
    expect(html).toContain(
      "Zacznij od miejsc, które masz niemal na wyciągnięcie ręki – sprawdź, co kryje się tuż obok Ciebie.",
    );
    expect(html).toMatch(/<a [^>]*href="#do-odkrycia"[^>]*>Zobacz kolekcje<\/a>/);
    expect(html).toMatch(/<img [^>]*src="\/media\/p\/ph1\/main"/);
    expect(html).not.toContain("Twój album");
    expect(html).not.toContain("Odkryte miejsca");
    expect(html).not.toContain("Nie masz jeszcze zapisanych kolekcji");
    expect(html).not.toContain("Moje kolekcje");
    expect(html).not.toContain("Zbuduj własną");
  });

  it("leaves the empty favourites with one sentence; the list of all collections is in the next heading row", async () => {
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: {
        ...album,
        summary: { discoveredPlaces: 0, regions: 0, savedCollections: 1 },
        favorites: [],
        recentVisits: [],
      },
    });

    const html = await render();

    expect(html).toContain("Zapisz pierwszą kolekcję, którą chcesz zbierać.");
    expect(html).not.toContain("Przeglądaj wszystkie kolekcje");
    expect(html).toMatch(/<a [^>]*href="\/search"[^>]*>Wszystkie kolekcje<\/a>/);
    expect(html).not.toContain("Wszystkie moje kolekcje");
    expect(html).toContain("Pierwsza wizyta jeszcze przed Tobą.");
  });

  it("leaves out the personal sections, and logs the class only, when the album read fails", async () => {
    mocks.getHomeAlbum.mockRejectedValue(new Error("db down: secret-user"));

    const html = await render();

    expect(html).not.toContain("Odkryte miejsca");
    expect(html).toContain("Mosty i zamki");
    expect(console.error).toHaveBeenCalledWith("Home album read failed:", "Error");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });

  it("leaves out the personal sections when the use case does not answer ok", async () => {
    mocks.getHomeAlbum.mockResolvedValue({ status: "unauthenticated" });

    expect(await render()).not.toContain("Odkryte miejsca");
  });

  it("shows the reasons to return from the album and leaves the saved out of the new ones", async () => {
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: {
        ...album,
        homeReturn: {
          hasSaved: true,
          remaining: [
            {
              slug: "f-0",
              title: "Ulubiona 0",
              remaining: 3,
              visited: 1,
              total: 4,
              names: ["Dwór"],
              next: { id: "p-dwor", name: "Dwór" },
            },
          ],
          saveNudge: { id: "n1", slug: "nowa", title: "Nowa", visited: 1, total: 3 },
        },
      },
    });
    mocks.listSaved.mockResolvedValue({ status: "ok", value: ["wiezyce"] });

    const html = await render();

    // The list "Do odkrycia w Twoich kolekcjach" is gone: the banner and the cards say it.
    expect(html).not.toContain("Do odkrycia w Twoich kolekcjach");
    expect(html).toContain("Z kolekcji „Nowa” masz już 1 z 3 miejsc.");
    expect(mocks.getHomePublicReads).toHaveBeenCalledWith(expect.anything(), new Set(["wiezyce"]));
  });

  it("puts the next goal of the banner collection under the banner, with a way to confirm the visit", async () => {
    const row = (slug: string, next: { id: string; name: string } | null) => ({
      slug,
      title: `Kol ${slug}`,
      remaining: 3,
      visited: 1,
      total: 4,
      names: next === null ? [] : [next.name],
      next,
    });
    const withRemaining = (remaining: ReturnType<typeof row>[]) => ({
      status: "ok",
      value: { ...album, homeReturn: { hasSaved: true, remaining, saveNudge: null } },
    });

    mocks.listSaved.mockResolvedValue({ status: "ok", value: ["wiezyce"] });
    // The banner is "wiezyce"; the goal of another collection is not its goal.
    mocks.getHomeAlbum.mockResolvedValue(
      withRemaining([
        row("f-0", { id: "p-inna", name: "Inny dwór" }),
        row("wiezyce", { id: "p-dwor", name: "Dwór" }),
      ]),
    );

    const html = await render();

    // Said with the shared wording and without a distance (the position is unknown here).
    expect(html).toMatch(
      /Kolejny cel:\s*<a [^>]*href="\/places\/p-dwor\?kolekcja=wiezyce"[^>]*>Dwór<\/a><\/p>/,
    );
    // The place opens in the context of the banner collection; the button checks the position at once.
    expect(html).toContain('href="/places/p-dwor?kolekcja=wiezyce"');
    expect(html).toMatch(
      /<a [^>]*href="\/places\/p-dwor\?kolekcja=wiezyce&amp;sprawdz=1"[^>]*>Jestem na miejscu<\/a>/,
    );
    expect(html).not.toContain("p-inna");

    // A complete banner collection (not among the unfinished ones) has no goal.
    mocks.getHomeAlbum.mockResolvedValue(
      withRemaining([row("f-0", { id: "p-inna", name: "Inny dwór" })]),
    );

    expect(await render()).not.toContain("Jestem na miejscu");
  });

  it("counts the next goal from the place of the last visit in the banner collection", async () => {
    const at = (placeId: string, position: number, latitude: number) => ({
      id: placeId,
      name: `Miejsce ${placeId}`,
      position,
      latitude,
      longitude: 18,
    });

    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: {
        ...album,
        // The first unvisited place of the list is "p-a", far from the last visit.
        homeReturn: {
          hasSaved: true,
          remaining: [
            {
              slug: "wiezyce",
              title: "Wieżyce",
              remaining: 2,
              visited: 2,
              total: 4,
              names: [],
              next: { id: "p-a", name: "Miejsce p-a" },
            },
          ],
          saveNudge: null,
        },
      },
    });
    mocks.listSaved.mockResolvedValue({ status: "ok", value: ["wiezyce"] });
    mocks.lastVisited.mockResolvedValue({ status: "ok", value: "p-c" });
    mocks.visitKinds.mockResolvedValue({
      status: "ok",
      value: [
        { placeId: "p-b", kind: "on_site" },
        { placeId: "p-c", kind: "on_site" },
      ],
    });
    mocks.getCollection.mockResolvedValue({
      status: "ok",
      value: {
        places: [at("p-a", 1, 50), at("p-b", 2, 54), at("p-c", 3, 54.01), at("p-d", 4, 54.1)],
      },
    });

    const html = await render();

    // The same rule as the place page: the nearest one from the last visit ("p-d"), not "p-a".
    expect(mocks.lastVisited).toHaveBeenCalledWith(expect.anything(), "c2", expect.anything());
    expect(html).toMatch(/Kolejny cel:\s*<a [^>]*href="\/places\/p-d\?kolekcja=wiezyce"/);
    expect(html).not.toContain("/places/p-a");

    // A failed read of the collection leaves the first unvisited place.
    mocks.getCollection.mockResolvedValue({ status: "failed" });

    expect(await render()).toMatch(/Kolejny cel:\s*<a [^>]*href="\/places\/p-a\?kolekcja=wiezyce"/);

    // So does an error: the page stays whole.
    mocks.getCollection.mockRejectedValue(new Error("boom"));

    expect(await render()).toMatch(/Kolejny cel:\s*<a [^>]*href="\/places\/p-a\?kolekcja=wiezyce"/);
  });

  it("keeps 'Moje kolekcje' to six cards: own collections fill what the saved ones leave", async () => {
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: { ...album, favorites: album.favorites.slice(0, 4) },
    });
    mocks.listOwn.mockResolvedValue({
      status: "ok",
      value: Array.from({ length: 5 }, (_, i) => ({
        id: `o${i}`,
        title: `Własna ${i}`,
        region: "dolnoslaskie",
        visited: 0,
        total: 3,
      })),
    });

    const html = await render();

    expect(html).toContain('href="/my/collections/own/o0"');
    expect(html).toContain('href="/my/collections/own/o1"');
    expect(html).not.toContain('href="/my/collections/own/o2"');
    expect(html).toContain("Wszystkie moje kolekcje");

    // Six saved ones leave no room for own ones.
    mocks.getHomeAlbum.mockResolvedValue({ status: "ok", value: album });

    expect(await render()).not.toContain('href="/my/collections/own/o0"');
  });

  it("leaves the page without own collections when their read fails", async () => {
    mocks.listOwn.mockRejectedValue(new Error("db down: secret-own"));

    const html = await render();

    expect(html).toContain("Wieżyce");
    expect(html).not.toContain("Prywatna");
    expect(console.error).toHaveBeenCalledWith("Home own collections read failed:", "Error");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });

  it("shows own collections with progress and the private label beside the saved ones", async () => {
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: { ...album, favorites: album.favorites.slice(0, 2) },
    });
    mocks.listOwn.mockResolvedValue({
      status: "ok",
      value: [
        { id: "o1", title: "Weekend w Kłodzku", region: "dolnoslaskie", visited: 2, total: 5 },
      ],
    });

    const html = await render();

    expect(html).toContain("Weekend w Kłodzku");
    expect(html).toContain('href="/my/collections/own/o1"');
    expect(html).toContain("Prywatna");
    // The own collection stands in the "Moje kolekcje" section, before "Twój album".
    const section = html.slice(
      html.indexOf('aria-labelledby="ulubione-title"'),
      html.indexOf("</section>", html.indexOf('aria-labelledby="ulubione-title"')),
    );

    expect(section).toContain("Weekend w Kłodzku");
    expect(html.indexOf("Weekend w Kłodzku")).toBeLessThan(html.indexOf("Twój album"));
  });

  it("does not greet an explorer with only an own collection as a new account", async () => {
    mocks.getHomeAlbum.mockResolvedValue({
      status: "ok",
      value: {
        ...album,
        summary: { discoveredPlaces: 0, regions: 0, savedCollections: 0 },
        favorites: [],
        homeReturn: { hasSaved: false, remaining: [], saveNudge: null },
        recentVisits: [],
      },
    });
    mocks.listOwn.mockResolvedValue({
      status: "ok",
      value: [{ id: "o1", title: "Moja trasa", region: "pomorskie", visited: 0, total: 3 }],
    });

    const html = await render();

    expect(html).not.toContain("Wybierz swoją pierwszą kolekcję");
    expect(html).toContain("Moja trasa");
    expect(html).toContain("Prywatna");
    expect(html).not.toContain("Zapisz pierwszą kolekcję, którą chcesz zbierać");
  });

  it.each([
    ["a guest, after „Jak to działa”", null, null, "jak-title"],
    ["a new account, after the example map", { id, role: "user" }, newAlbum, "start-title"],
    ["an explorer, after their album", { id, role: "user" }, null, "Twój album"],
  ])(
    "puts the place of the day once, right above the collections: %s",
    async (_, actor, album, above) => {
      mocks.getActor.mockResolvedValue(actor);

      if (album !== null) {
        mocks.getHomeAlbum.mockResolvedValue({ status: "ok", value: album() });
      }

      mocks.getHomePublicReads.mockResolvedValue({
        placeOfDay: {
          id: "pd",
          name: "Miejsce X",
          description: "Opis. Drugie zdanie.",
          collection: { slug: "k", title: "K" },
          photo: null,
        },
        newCollections: [],
      });

      const html = await render();
      const day = html.indexOf('aria-labelledby="miejsce-dnia-title"');
      const collections = html.indexOf('id="do-odkrycia"');

      expect(html.indexOf(above)).toBeGreaterThan(-1);
      expect(html.indexOf(above)).toBeLessThan(day);
      expect(day).toBeLessThan(collections);
      expect(html.match(/Miejsce dnia/g)).toHaveLength(1);
      // Nothing with a heading stands between the two.
      expect(html.slice(day, collections).match(/<h2/g)).toHaveLength(1);
    },
  );

  const described = (placeId: string, name: string) => ({
    id: placeId,
    name,
    description: `Opis miejsca ${name}. Drugie zdanie.`,
    collection: { slug: "dwory", title: "Dwory" },
    photo: { photoId: `ph-${placeId}`, width: 1600, height: 1000, altText: name },
  });

  it("shows the new descriptions right after the place of the day, to a guest too", async () => {
    mocks.getHomePublicReads.mockResolvedValue({
      placeOfDay: described("pd", "Miejsce X"),
      newCollections: [
        { ...discover[0]!, firstPublishedAt: new Date("2026-11-20T10:00:00Z"), title: "Świeże" },
      ],
    });
    mocks.getNewDescriptions.mockResolvedValue([described("n1", "Dwór w Bzowie")]);

    for (const actor of [null, { id, role: "user" }]) {
      mocks.getActor.mockResolvedValue(actor);

      const html = await render();
      const section = html.slice(
        html.indexOf('aria-labelledby="nowe-opisy-title"'),
        html.indexOf('aria-labelledby="nowe-title"'),
      );

      expect(html.indexOf("Miejsce X")).toBeLessThan(html.indexOf("Co kryją te miejsca"));
      expect(section).toContain("Co kryją te miejsca");
      expect(section).toContain('href="/places/n1"');
      expect(section).toContain("Dwór w Bzowie");
      expect(section).toContain("Opis miejsca Dwór w Bzowie.");
      expect(section).not.toContain("Drugie zdanie.");
      expect(section).toContain('href="/collections/dwory"');
      expect(section).toContain("/media/p/ph-n1/w400");
    }

    // The place of the day is left out of the new ones.
    expect(mocks.getNewDescriptions).toHaveBeenCalledWith(expect.anything(), "pd");
  });

  it("has no section of new descriptions without any", async () => {
    expect(await render()).not.toContain("Co kryją te miejsca");
    expect(mocks.getNewDescriptions).toHaveBeenCalledWith(expect.anything(), null);
  });

  it("leaves out only the new descriptions when their read fails", async () => {
    mocks.getHomePublicReads.mockResolvedValue({
      placeOfDay: described("pd", "Miejsce X"),
      newCollections: [{ ...discover[0]!, firstPublishedAt: new Date("2026-11-20T10:00:00Z") }],
    });
    mocks.getNewDescriptions.mockRejectedValue(new Error("db down: secret-new"));

    const html = await render();

    expect(html).not.toContain("Co kryją te miejsca");
    expect(html).toContain("Miejsce dnia");
    expect(html).toContain("Nowe kolekcje");
    expect(console.error).toHaveBeenCalledWith("Home new descriptions read failed:", "Error");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });

  it("leaves out only the public reasons to return when their read fails", async () => {
    mocks.getHomePublicReads.mockRejectedValue(new Error("db down: secret-public"));

    const html = await render();

    expect(html).toContain("Twój album");
    expect(html).not.toContain("Miejsce dnia");
    expect(console.error).toHaveBeenCalledWith("Home public reads failed:", "Error");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret");
  });
});
