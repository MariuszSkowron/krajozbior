import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  search: vi.fn(),
  listAll: vi.fn(),
  suggest: vi.fn(),
}));

vi.mock("@/features/catalog/application/search-suggestion", () => ({
  suggestSearchPhrase: mocks.suggest,
}));
vi.mock("@/features/catalog/application/public-search", () => ({
  searchPublicCatalog: mocks.search,
  listAllPublishedCollections: mocks.listAll,
}));
vi.mock("@/features/catalog/infrastructure/catalog-deps", () => ({ getCatalogDeps: () => ({}) }));
vi.mock("@/app/request-actor", () => ({ logReadFailure: vi.fn() }));
vi.mock("@/app/search/result-announcer", async () => {
  const { createElement } = await import("react");

  return {
    ResultAnnouncer: ({ message }: { message: string }) =>
      createElement("p", { "data-message": message }),
  };
});
vi.mock("next/form", async () => {
  const { createElement } = await import("react");

  return {
    default: ({ children, ...props }: { children: React.ReactNode }) =>
      createElement("form", props, children),
  };
});

const { default: SearchPage, generateMetadata } = await import("@/app/search/page");

describe("the metadata of the search page (SEO PR-A)", () => {
  const meta = (params: Record<string, string>) =>
    generateMetadata({ searchParams: Promise.resolve(params) });

  it("is indexed without a phrase and points to its own address", async () => {
    const metadata = await meta({});

    expect(metadata.alternates?.canonical).toBe("/search");
    expect(metadata.robots).toBeUndefined();
  });

  it("keeps a region list as its own page", async () => {
    const metadata = await meta({ region: "pomorskie" });

    expect(metadata.alternates?.canonical).toBe("/search?region=pomorskie");
    expect(metadata.robots).toBeUndefined();
  });

  it("keeps the results of a phrase out of search results but follows their links", async () => {
    const metadata = await meta({ q: "zamek", region: "pomorskie" });

    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates?.canonical).toBe("/search?region=pomorskie");
  });

  it("ignores an unknown region in the canonical address", async () => {
    expect((await meta({ region: "nie-ma" })).alternates?.canonical).toBe("/search");
  });

  it("has its own description and a preview (SEO PR-B), not the slogan of the site", async () => {
    const all = await meta({});

    expect(all.description).toBe(
      "Kolekcje zamków, cerkwi, synagog, wież i rezerwatów w całej Polsce, według krain i tematów.",
    );
    expect(all.openGraph).toMatchObject({
      title: "Wszystkie kolekcje — Krajozbiór",
      description: all.description,
      url: "/search",
      images: [{ url: "/og-default.jpg" }],
    });

    const region = await meta({ region: "malopolskie" });

    expect(region.description).toBe(
      "Województwo małopolskie: kolekcje zamków, cerkwi, wież i innych ciekawych miejsc.",
    );
    expect(region.openGraph).toMatchObject({ url: "/search?region=malopolskie" });
  });

  it("describes the list, not the phrase, on a page of results", async () => {
    const metadata = await meta({ q: "zamek" });

    expect(metadata.title).toBe("Wyniki dla „zamek” — Krajozbiór");
    expect(metadata.description).not.toContain("zamek");
    expect(metadata.openGraph?.url).toBe("/search");
  });
});

function card(title: string, kind: "land" | "theme", extra: Record<string, unknown> = {}) {
  return {
    id: title,
    slug: title.toLowerCase().replaceAll(" ", "-"),
    title,
    region: "pomorskie",
    extraRegions: [],
    kind,
    organization: { name: "Gmina A" },
    placeCount: 14,
    cover: null,
    ...extra,
  };
}

async function render(params: Record<string, string> = {}) {
  return renderToStaticMarkup(await SearchPage({ searchParams: Promise.resolve(params) }));
}

describe("the page of all collections", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.search.mockResolvedValue({ status: "none", region: null });
    mocks.suggest.mockResolvedValue(null);
  });

  it("lists the collections in the given order under a heading with their number", async () => {
    mocks.listAll.mockResolvedValue({
      region: null,
      lands: [card("Kaszuby", "land"), card("Żuławy", "land")],
      themes: [card("Wieże", "theme")],
      truncated: false,
    });

    const html = await render();

    expect(html).toContain("<h1>Wszystkie kolekcje</h1>");
    expect(html).toContain("Kaszuby");
    expect(html).toContain("Wieże");
    expect(html).toContain(">2 krainy</h2>");
    expect(html).toContain(">1 kolekcja tematyczna</h2>");
    expect(html).toContain('data-message="Wszystkie kolekcje: 2 krainy i 1 kolekcja tematyczna."');
    expect(html.indexOf("Kaszuby")).toBeLessThan(html.indexOf("Żuławy"));
    expect(html.indexOf("Żuławy")).toBeLessThan(html.indexOf("Wieże"));
    // lands come first, then the theme collections
    expect(html.indexOf('id="krainy"')).toBeLessThan(html.indexOf('id="kolekcje-tematyczne"'));
    expect(html.indexOf('id="kolekcje-tematyczne"')).toBeLessThan(html.indexOf("Wieże"));
  });

  it("links to both parts, and the targets take focus", async () => {
    mocks.listAll.mockResolvedValue({
      region: null,
      lands: Array.from({ length: 89 }, (_, i) => card(`Kraina ${i}`, "land")),
      themes: Array.from({ length: 36 }, (_, i) => card(`Temat ${i}`, "theme")),
      truncated: false,
    });

    const html = await render();

    expect(html).toContain('<nav aria-label="Rodzaje kolekcji"');
    expect(html).toContain('<a href="#krainy">Krainy (89)</a>');
    expect(html).toContain('<a href="#kolekcje-tematyczne">Kolekcje tematyczne (36)</a>');
    expect(html).toMatch(/<h2 id="krainy" tabindex="-1"[^>]*>89 krain<\/h2>/);
    expect(html).toMatch(
      /<h2 id="kolekcje-tematyczne" tabindex="-1"[^>]*>36 kolekcji tematycznych<\/h2>/,
    );
    // every card of the list is a compact row
    expect(html.match(/_row_/g)).toHaveLength(125);
  });

  it("leaves out the empty part and its link", async () => {
    mocks.search.mockResolvedValue({ status: "none", region: "slaskie" });
    mocks.listAll.mockResolvedValue({
      region: "slaskie",
      lands: [card("Zagłębie", "land")],
      themes: [],
      truncated: false,
    });

    const html = await render({ region: "slaskie" });

    expect(html).toContain('id="krainy"');
    expect(html).not.toContain("kolekcje-tematyczne");
    expect(html).not.toContain("<nav");
    expect(html).not.toContain("0 kolekcji tematycznych");
    expect(html).toContain('data-message="Kolekcje: śląskie: 1 kraina."');
  });

  it("shows the results of a phrase as compact rows", async () => {
    mocks.search.mockResolvedValue({
      status: "ok",
      phrase: "zamek",
      region: null,
      collections: [card("Zamki", "theme")],
      places: [],
      moreCollections: false,
      morePlaces: false,
    });

    const html = await render({ q: "zamek" });

    expect(html).toContain("Znaleziono 1 kolekcję");
    expect(html.match(/_row_/g)).toHaveLength(1);
  });

  it("announces the voivodeship when nothing was found in it", async () => {
    const nothing = {
      status: "ok",
      phrase: "Malbrok",
      collections: [],
      places: [],
      moreCollections: false,
      morePlaces: false,
    };

    mocks.search.mockResolvedValue({ ...nothing, region: "warminsko_mazurskie" });
    expect(await render({ q: "Malbrok", region: "warminsko_mazurskie" })).toContain(
      'data-message="Nic nie znaleziono dla „Malbrok” w województwie warmińsko-mazurskim."',
    );

    mocks.search.mockResolvedValue({ ...nothing, region: null });

    const html = await render({ q: "Malbrok" });

    expect(html).toContain('data-message="Nic nie znaleziono dla „Malbrok”."');
    expect(html).not.toContain("Może chodziło o");
  });

  it("ends the spoken suggestion with one full stop", async () => {
    mocks.suggest.mockResolvedValue("Sandomierz.");
    mocks.search.mockResolvedValue({
      status: "ok",
      phrase: "Sandomeirz.",
      region: null,
      collections: [],
      places: [],
      moreCollections: false,
      morePlaces: false,
    });

    const html = await render({ q: "Sandomeirz." });

    expect(html).toContain("Może chodziło o: Sandomierz.");
    expect(html).not.toContain("Sandomierz..");
  });

  it("offers the suggestion as a link and says it, keeping the voivodeship", async () => {
    mocks.suggest.mockResolvedValue("Świdnica");
    mocks.search.mockResolvedValue({
      status: "ok",
      phrase: "swidnca",
      region: "dolnoslaskie",
      collections: [],
      places: [],
      moreCollections: false,
      morePlaces: false,
    });

    const html = await render({ q: "swidnca", region: "dolnoslaskie" });

    expect(mocks.suggest).toHaveBeenCalledWith(
      "swidnca",
      "dolnoslaskie",
      expect.anything(),
      expect.any(Function),
    );
    expect(html).toContain('href="/search?q=%C5%9Awidnica&amp;region=dolnoslaskie"');
    expect(html).toContain("Może chodziło o: Świdnica</a>");
    expect(html).toContain(
      'data-message="Nic nie znaleziono dla „swidnca” w województwie dolnośląskim. Może chodziło o: Świdnica."',
    );
    expect(html.indexOf("Może chodziło o")).toBeLessThan(html.indexOf("Szukaj w całej Polsce"));
  });

  it("does not ask for a suggestion when there are results", async () => {
    mocks.search.mockResolvedValue({
      status: "ok",
      phrase: "zamek",
      region: null,
      collections: [card("Zamki", "theme")],
      places: [],
      moreCollections: false,
      morePlaces: false,
    });

    await render({ q: "zamek" });

    expect(mocks.suggest).not.toHaveBeenCalled();
  });

  it("says that a region has no collections", async () => {
    mocks.search.mockResolvedValue({ status: "none", region: "opolskie" });
    mocks.listAll.mockResolvedValue({
      region: "opolskie",
      lands: [],
      themes: [],
      truncated: false,
    });

    const html = await render({ region: "opolskie" });

    expect(html).toContain("Kolekcje: opolskie");
    expect(html).toContain("W województwie opolskim nie ma jeszcze opublikowanych kolekcji.");
  });

  it("says when nothing is published, and when the list is cut", async () => {
    mocks.listAll.mockResolvedValue({ region: null, lands: [], themes: [], truncated: false });
    expect(await render()).toContain("Nie ma jeszcze opublikowanych kolekcji.");

    mocks.listAll.mockResolvedValue({
      region: null,
      lands: [card("Kaszuby", "land")],
      themes: [],
      truncated: true,
    });
    expect(await render()).toContain("Pokazujemy pierwszych 200 kolekcji.");
  });
});
