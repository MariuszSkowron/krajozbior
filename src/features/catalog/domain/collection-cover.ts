// Okładka kolekcji na karcie i w podglądzie linku (E4-3). Czysta domena: adresy trasy `/media`
// i wymiary obrazu; kto może zdjęcie zobaczyć, rozstrzyga trasa (RLS), nie ta funkcja.

/** Szerokość miniatury `w400` (D-E4-5); miniatura nie jest większa niż plik główny. */
const CARD_WIDTH = 400;

export type CardCoverInput = Readonly<{
  photoId: string;
  width: number;
  height: number;
  altText: string;
}>;

export type CardCoverImage = Readonly<{
  src: string;
  /** Miniatura `w400` i plik główny do wyboru przez przeglądarkę (gęste ekrany); brak, gdy plik nie jest większy niż miniatura. */
  srcSet?: string;
  sizes?: string;
  /** Zdjęcie pokazane w całości (panorama, pion), reguła `showsWhole` (Q4). */
  whole: boolean;
  width: number;
  height: number;
  alt: string;
}>;

/**
 * Obraz okładki na karcie: miniatura `w400`, z wymiarami miniatury (rezerwują miejsce, strona nie
 * skacze). Zdjęcie węższe niż 400 px nie jest powiększane, więc miniatura ma jego wymiary. Gdy plik
 * jest większy niż miniatura, `srcSet` pozwala gęstym ekranom wziąć plik główny.
 */
export function cardCoverImage(cover: CardCoverInput | null): CardCoverImage | null {
  if (cover === null) {
    return null;
  }

  const width = Math.min(cover.width, CARD_WIDTH);
  const thumb = `/media/p/${cover.photoId}/w400`;
  const hasChoice = cover.width > CARD_WIDTH;

  return {
    src: thumb,
    srcSet: hasChoice
      ? `${thumb} ${CARD_WIDTH}w, /media/p/${cover.photoId}/main ${cover.width}w`
      : undefined,
    sizes: hasChoice ? "(min-width: 48rem) 25rem, calc(100vw - 2rem)" : undefined,
    whole: showsWhole(cover.width, cover.height),
    width,
    height: Math.max(1, Math.round((cover.height * width) / cover.width)),
    alt: cover.altText,
  };
}

export type CoverCreditInput = Readonly<{
  authorText: string;
  licenseLabel: string;
  sourceKind: "own" | "third_party" | "commons_import";
}>;

const OG_DESCRIPTION_MAX = 200;

/**
 * Krótki podpis okładki do `og:description` i `twitter:description`: większość serwisów pokazuje
 * opis w podglądzie linku, więc autor i licencja są widoczne bez kliknięcia (CC BY wymaga uznania
 * autorstwa). `alt` obrazu zostaje opisem zdjęcia. Pełny podpis jest pod okładką na stronie.
 * Domyślnie podpis okładki kolekcji; strona miejsca podaje własne słowa (`Fot. …`, `Zdjęcie`).
 */
export function ogCoverDescription(
  cover: CoverCreditInput,
  words: Readonly<{ prefix: string; bare: string }> = { prefix: "Okładka: fot. ", bare: "Okładka" },
): string {
  const source = cover.sourceKind === "commons_import" ? ", Wikimedia Commons" : "";
  const prefix = words.prefix;
  const suffix = `, ${cover.licenseLabel.trim()}${source}`;
  const author = cover.authorText.trim();

  if (prefix.length + author.length + suffix.length <= OG_DESCRIPTION_MAX) {
    return `${prefix}${author}${suffix}`;
  }

  // Licencja wymaga podania nazwy, więc skracamy tylko autora (po znakach, nie po jednostkach
  // UTF-16, żeby nie rozciąć pary zastępczej). Gdy na autora nie ma miejsca, licencja ma pierwszeństwo.
  const room = OG_DESCRIPTION_MAX - prefix.length - suffix.length - 1;

  if (room < 1) {
    return `${words.bare}${suffix}`;
  }

  return `${prefix}${Array.from(author).slice(0, room).join("")}…${suffix}`;
}

const META_DESCRIPTION_MAX = 155;

/**
 * Opis strony kolekcji dla wyszukiwarek i podglądu linku: streszczenie kolekcji z pojedynczymi
 * spacjami, przycięte na granicy słowa (z wielokropkiem) do ok. 155 znaków. Pusty tekst, gdy
 * kolekcja nie ma streszczenia (strona zostaje wtedy przy opisie serwisu).
 */
export function metaDescription(summary: string, max = META_DESCRIPTION_MAX): string {
  const text = summary.replace(/\s+/g, " ").trim();
  const chars = Array.from(text);

  if (chars.length <= max) {
    return text;
  }

  const cut = chars.slice(0, max - 1).join("");
  const space = cut.lastIndexOf(" ");
  const word = space > max / 2 ? cut.slice(0, space) : cut;

  return `${word.replace(/[\s,;:.\-–—]+$/, "")}…`;
}

const OG_SUMMARY_MIN = 40;

/**
 * Opis podglądu linku: streszczenie i podpis okładki w jednym opisie do `total` znaków. Podpis
 * zostaje cały; streszczenie skracamy do reszty miejsca, a gdy zostaje go mniej niż ok. 40 znaków
 * (sam ułamek zdania nic nie mówi), w opisie jest sam podpis.
 */
export function ogDescription(summary: string, credit: string, total: number): string {
  const room = total - Array.from(credit).length - 1;

  if (room < OG_SUMMARY_MIN) {
    return credit;
  }

  const short = metaDescription(summary, room);

  return short === "" ? credit : `${short} ${credit}`;
}

/**
 * Adres obrazu do `og:image` (JPEG 1200 px) pod adresem serwisu albo `null`, gdy kolekcja nie ma
 * okładki albo serwis nie zna swojego adresu (`BETTER_AUTH_URL`): podgląd linku wymaga adresu
 * bezwzględnego, a odgadywanie go z nagłówka żądania pozwalałoby podstawić cudzy adres.
 */
export function ogImageUrl(
  publicBaseUrl: string | undefined,
  cover: Pick<CardCoverInput, "photoId"> | null,
): string | null {
  if (cover === null || publicBaseUrl === undefined || publicBaseUrl.trim() === "") {
    return null;
  }

  let origin: string;

  try {
    origin = new URL(publicBaseUrl).origin;
  } catch {
    return null;
  }

  return `${origin}/media/p/${cover.photoId}/og?v=${OG_IMAGE_VERSION}`;
}

/**
 * Wersja adresu obrazu podglądu. Serwisy z podglądem linków (Facebook, WhatsApp) trzymają obraz
 * według adresu, więc po zmianie formatu pliku (1200×630, SEO PR-D) podnosimy liczbę i dostają
 * nowy adres. Trasa `/media` ignoruje zapytanie: o pliku decyduje tylko ścieżka.
 */
export const OG_IMAGE_VERSION = 2;

/**
 * Czy zdjęcie pokazać w całości (bez przycinania): panoramy i zdjęcia pionowe, czyli proporcje
 * poza zakresem 4:3–16:9 (Q4). Jedna reguła dla okładki kolekcji i miniatury kafelka miejsca.
 */
export function showsWhole(width: number, height: number): boolean {
  const ratio = width / height;

  return ratio < 4 / 3 || ratio > 16 / 9;
}

/**
 * Zdjęcie na poziomy baner kolekcji. Wybór kuratora ma zawsze pierwszeństwo (także pionowy:
 * baner pokaże go w całości). Gdy kurator nie wybrał okładki, bierzemy pierwsze zdjęcie, które
 * nie wymaga pokazania w całości (proporcje 4:3–16:9), z kandydatów w dotychczasowej kolejności
 * (miejsca wg pozycji); gdy takiego nie ma, zostaje pierwszy kandydat.
 */
export function pickBannerPhoto<
  T extends Readonly<{ width: number; height: number; chosenByCurator: boolean }>,
>(candidates: readonly T[]): T | null {
  const chosen = candidates.find((c) => c.chosenByCurator);

  if (chosen !== undefined) {
    return chosen;
  }

  return candidates.find((c) => !showsWhole(c.width, c.height)) ?? candidates[0] ?? null;
}
