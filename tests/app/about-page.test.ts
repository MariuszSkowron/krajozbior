import { existsSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { jsonLdOf, withoutJsonLd } from "../support/json-ld-html";

const mocks = vi.hoisted(() => ({ connection: vi.fn(), getCollection: vi.fn() }));

vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/features/identity/infrastructure", () => ({ getIdentityProvider: () => ({}) }));
vi.mock("@/features/catalog/infrastructure/catalog-deps", () => ({ getCatalogDeps: () => ({}) }));
vi.mock("@/features/catalog/application/public-catalog", () => ({
  getPublishedCollection: mocks.getCollection,
}));

const { default: AboutPage, metadata } = await import("@/app/o-krajozbiorze/page");
const { ABOUT_COLLECTION_SLUG } = await import("@/app/o-krajozbiorze/about-collection-slug");

const photoFile = join(process.cwd(), "public", "mariusz-skowron.webp");
const html = async () => renderToStaticMarkup(await AboutPage());

const COVER = {
  photoId: "11111111-1111-4111-8111-111111111111",
  width: 1600,
  height: 1026,
  altText: "Zamek z okrągłą wieżą",
  sourceKind: "commons_import",
  title: "Zamek testowy",
  authorText: "Fikcyjny Autor",
  authorUrl: null,
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Zamek_testowy.jpg",
  licenseCode: "cc-by-sa-3.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/",
  licenseLabel: "CC BY-SA 3.0",
  placeId: "22222222-2222-4222-8222-222222222222",
  placeName: "Zamek w Testowie",
};

const COLLECTION = {
  slug: ABOUT_COLLECTION_SLUG,
  title: "Murowane zamki testowe",
  placeCount: 12,
  cover: COVER,
};

/** The text between the tags of one element. */
const textOf = (element: string) =>
  [...element.matchAll(/>([^<]*)</g)].map((match) => match[1]).join("");

/** The text of the headings and paragraphs, one per line, as the reader gets it. */
const textLines = (markup: string) =>
  [...markup.matchAll(/<(h1|h2|p)[^>]*>.*?<\/\1>/g)].map((match) => textOf(match[0]));

const ACCEPTED_TEXT = [
  "O Krajozbiorze",
  "Krajozbiór to album miejsc w Polsce: tych, które warto zobaczyć, i tych, które masz już za sobą. Wybierasz gotową kolekcję, na przykład zamki, cerkwie czy wieże ciśnień. Jedziesz, potwierdzasz wizytę na miejscu, a kolekcja się zapełnia.",
  "Skąd się biorą kolekcje",
  "Kolekcje przygotowuje redakcja serwisu. Dane o miejscach pochodzą z Wikidanych, rejestru zabytków Narodowego Instytutu Dziedzictwa, Wikipedii i OpenStreetMap, a zdjęcia z Wikimedia Commons. Przy każdym miejscu podajemy źródło i licencję. Przy opisach pomaga sztuczna inteligencja. Redakcja je sprawdza i poprawia, także po Twoich zgłoszeniach.",
  "Kto za tym stoi",
  "Nazywam się Mariusz Skowron. Od zawsze ciągnie mnie w drogę: do zamków, wież i miejsc, o których mało kto słyszał. Krajozbiór zbudowałem, żeby takie miejsca łatwiej było znaleźć i żeby po podróży zostało coś więcej niż zdjęcia w telefonie.",
  "Nie jestem programistą. Na co dzień projektuję agentów AI i tak powstał Krajozbiór: kod piszą agenci, a ja decyduję, co i jak ma działać. Projekt dostał wyróżnienie „Best Project” na kursie AI Tech Leaders.",
  "Napisz: kontakt@krajozbior.pl · Więcej o mnie: mariuszskowron.pl",
];

describe("strona „O Krajozbiorze”", () => {
  beforeEach(() => {
    mocks.connection.mockReset().mockResolvedValue(undefined);
    mocks.getCollection.mockReset().mockResolvedValue({ status: "not_found" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("ma zaakceptowany tekst co do znaku", async () => {
    expect(textLines(withoutJsonLd(await html()))).toEqual(ACCEPTED_TEXT);
  });

  it("pokazuje wybraną kolekcję ze zdjęciem, liczbą miejsc i podpisem autora", async () => {
    mocks.getCollection.mockResolvedValue({ status: "ok", value: COLLECTION });

    const markup = await html();
    const figure = markup.match(/<figure.*?<\/figure>/)?.[0] ?? "";
    const tile = figure.match(/<a [^>]*>.*?<\/a>/)?.[0] ?? "";

    expect(mocks.getCollection).toHaveBeenCalledWith(ABOUT_COLLECTION_SLUG, expect.anything());
    expect(tile).toContain(`href="/collections/${ABOUT_COLLECTION_SLUG}"`);
    expect(tile).toContain(`src="/media/p/${COVER.photoId}/main"`);
    // The title names the link, so the photo is a decoration for a screen reader.
    expect(tile).toContain('alt=""');
    expect(textOf(tile)).toBe("Murowane zamki testowe 12 miejsc");

    const credit = figure.match(/<figcaption>.*<\/figcaption>/)?.[0] ?? "";

    expect(textOf(credit)).toBe(
      "„Zamek testowy”, fot. Fikcyjny Autor, Wikimedia Commons · CC BY-SA 3.0 · zmieniono",
    );
    expect(credit).toContain(`href="${COVER.licenseUrl}"`);
    expect(credit).toContain(`href="/places/${COVER.placeId}?kolekcja=${ABOUT_COLLECTION_SLUG}"`);
  });

  it.each([
    ["jest nieopublikowana", async () => ({ status: "not_found" })],
    ["nie ma okładki", async () => ({ status: "ok", value: { ...COLLECTION, cover: null } })],
    [
      "nie daje się odczytać",
      async () => {
        throw new Error("no database");
      },
    ],
  ])("zostaje z samym tekstem, gdy kolekcja %s", async (_, read) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.getCollection.mockImplementation(read);

    const markup = withoutJsonLd(await html());

    expect(markup).not.toContain("<figure");
    expect(textLines(markup)).toEqual(ACCEPTED_TEXT);
  });

  it("ma tytuł, opis, adres kanoniczny i podgląd odnośnika", () => {
    const description =
      "Krajozbiór to album miejsc w Polsce: tych, które warto zobaczyć, i tych, które masz już za sobą.";

    expect(metadata.title).toBe("O Krajozbiorze — Krajozbiór");
    expect(metadata.description).toBe(description);
    expect(metadata.alternates).toEqual({ canonical: "/o-krajozbiorze" });
    expect(metadata.openGraph).toMatchObject({
      title: "O Krajozbiorze — Krajozbiór",
      description,
      url: "/o-krajozbiorze",
      images: [{ url: "/og-default.jpg", width: 1200, height: 630 }],
    });
  });

  it("prowadzi do poczty i na stronę autora", async () => {
    const markup = await html();

    expect(markup).toContain('href="mailto:kontakt@krajozbior.pl"');
    expect(markup).toContain('href="https://mariuszskowron.pl" rel="noopener noreferrer"');
  });

  it("pokazuje zdjęcie z tekstem alternatywnym, wymiarami pliku i bez EXIF", async () => {
    const image = (await html()).match(/<img [^>]*>/)?.[0] ?? "";

    expect(existsSync(photoFile)).toBe(true);
    const { width, height, exif, xmp } = await sharp(photoFile).metadata();

    expect(exif).toBeUndefined();
    expect(xmp).toBeUndefined();
    expect(image).toContain('src="/mariusz-skowron.webp"');
    expect(image).toContain('alt="Mariusz Skowron"');
    expect(image).toContain(`width="${width}"`);
    expect(image).toContain(`height="${height}"`);
    expect(image).toContain('loading="lazy"');
  });

  it("ma dane strukturalne AboutPage z założycielem", async () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://krajozbior.pl");

    expect(jsonLdOf(await html())).toEqual([
      {
        "@context": "https://schema.org",
        "@type": "AboutPage",
        "@id": "https://krajozbior.pl/o-krajozbiorze#page",
        name: "O Krajozbiorze",
        url: "https://krajozbior.pl/o-krajozbiorze",
        description: metadata.description,
        inLanguage: "pl",
        isPartOf: { "@type": "WebSite", "@id": "https://krajozbior.pl/#website" },
        mainEntity: {
          "@type": "Organization",
          "@id": "https://krajozbior.pl/#organization",
          name: "Krajozbiór",
          url: "https://krajozbior.pl/",
          logo: { "@type": "ImageObject", url: "https://krajozbior.pl/apple-icon.png" },
          founder: {
            "@type": "Person",
            "@id": "https://krajozbior.pl/o-krajozbiorze#founder",
            name: "Mariusz Skowron",
            url: "https://mariuszskowron.pl",
            sameAs: "https://www.linkedin.com/in/skowronm",
          },
        },
      },
    ]);
  });
});
