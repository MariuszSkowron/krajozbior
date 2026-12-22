import { existsSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";

import AboutPage, { metadata } from "@/app/o-krajozbiorze/page";

import { jsonLdOf, withoutJsonLd } from "../support/json-ld-html";

const photoFile = join(process.cwd(), "public", "mariusz-skowron.webp");
const html = () => renderToStaticMarkup(createElement(AboutPage));

/** The text of the headings and paragraphs, one per line, as the reader gets it. */
const textLines = (markup: string) =>
  [...markup.matchAll(/<(h1|h2|p)[^>]*>(.*?)<\/\1>/g)].map((match) =>
    (match[2] ?? "").replace(/<[^>]+>/g, ""),
  );

describe("strona „O Krajozbiorze”", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("ma zaakceptowany tekst co do znaku", () => {
    expect(textLines(withoutJsonLd(html()))).toEqual([
      "O Krajozbiorze",
      "Krajozbiór to album miejsc w Polsce: tych, które warto zobaczyć, i tych, które masz już za sobą. Wybierasz gotową kolekcję, na przykład zamki, cerkwie czy wieże ciśnień. Jedziesz, potwierdzasz wizytę na miejscu, a kolekcja się zapełnia.",
      "Skąd się biorą kolekcje",
      "Kolekcje przygotowuje redakcja serwisu. Dane o miejscach pochodzą z Wikidanych, rejestru zabytków Narodowego Instytutu Dziedzictwa, Wikipedii i OpenStreetMap, a zdjęcia z Wikimedia Commons. Przy każdym miejscu podajemy źródło i licencję. Przy opisach pomaga sztuczna inteligencja. Redakcja je sprawdza i poprawia, także po Twoich zgłoszeniach.",
      "Kto za tym stoi",
      "Nazywam się Mariusz Skowron. Od zawsze ciągnie mnie w drogę: do zamków, wież i miejsc, o których mało kto słyszał. Krajozbiór zbudowałem, żeby takie miejsca łatwiej było znaleźć i żeby po podróży zostało coś więcej niż zdjęcia w telefonie.",
      "Nie jestem programistą. Na co dzień projektuję agentów AI i tak powstał Krajozbiór: kod piszą agenci, a ja decyduję, co i jak ma działać. Projekt dostał wyróżnienie „Best Project” na kursie AI Tech Leaders.",
      "Napisz: kontakt@krajozbior.pl · Więcej o mnie: mariuszskowron.pl",
    ]);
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

  it("prowadzi do poczty i na stronę autora", () => {
    const markup = html();

    expect(markup).toContain('href="mailto:kontakt@krajozbior.pl"');
    expect(markup).toContain('href="https://mariuszskowron.pl" rel="noopener noreferrer"');
  });

  it("pokazuje zdjęcie z tekstem alternatywnym, wymiarami pliku i bez EXIF", async () => {
    const image = html().match(/<img [^>]*>/)?.[0] ?? "";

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

  it("ma dane strukturalne AboutPage z założycielem", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://krajozbior.pl");

    expect(jsonLdOf(html())).toEqual([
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
