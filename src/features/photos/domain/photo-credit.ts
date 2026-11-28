// Podpis zdjęcia (spec E4, 5.11.7, decyzje D-46 pkt 5 i 9; D-71 zmienia D-58 pkt 3): tytuł pliku
// w cudzysłowie, autor (z linkiem, gdy jest adres), źródło z linkiem, licencja z linkiem w dokładnej
// wersji (`license_label`) i słowo „zmieniono”, którego wymagają licencje CC. Co znaczy „zmieniono”,
// tłumaczy strona „Źródła danych” (`CHANGES_HREF`). Czysta domena: komponent tylko to wyświetla.

export type PhotoSourceKind = "own" | "third_party" | "commons_import";

export type PhotoCreditInput = Readonly<{
  sourceKind: PhotoSourceKind;
  title: string | null;
  authorText: string;
  authorUrl: string | null;
  sourceUrl: string | null;
  licenseCode: string;
  licenseUrl: string | null;
  licenseLabel: string;
}>;

/** Znacznik zmiany pliku, odnośnik do wyjaśnienia na stronie „Źródła danych”. */
export const CHANGED_LABEL = "zmieniono";
export const CHANGES_HREF = "/zrodla#zdjecia";

export type PhotoCredit = Readonly<{
  title: string | null;
  author: Readonly<{ text: string; url: string | null }>;
  source: Readonly<{ label: string; url: string }> | null;
  license: Readonly<{ label: string; url: string | null }>;
  /** Plik zmniejszono i zapisano w WebP: licencje CC każą to zaznaczyć. Domena publiczna nie. */
  changed: boolean;
}>;

export function buildPhotoCredit(photo: PhotoCreditInput): PhotoCredit {
  return {
    title: photo.title,
    author: { text: photo.authorText, url: photo.authorUrl },
    source:
      photo.sourceUrl === null
        ? null
        : {
            label: photo.sourceKind === "commons_import" ? "Wikimedia Commons" : "Źródło",
            url: photo.sourceUrl,
          },
    license: { label: photo.licenseLabel, url: photo.licenseUrl },
    // Wszystkie licencje CC (także CC0) dostają znacznik; znak domeny publicznej nie jest licencją
    // i niczego nie wymaga.
    changed: photo.licenseCode.startsWith("cc"),
  };
}

/** Tekst podpisu bez linków: „Miejsce · fot. Autor, Źródło · Licencja · zmieniono”. */
export function photoCreditText(placeName: string | null, credit: PhotoCredit): string {
  const photographer = [`fot. ${credit.author.text}`, credit.source?.label]
    .filter((part) => part !== undefined)
    .join(", ");

  return [placeName, photographer, credit.license.label, credit.changed ? CHANGED_LABEL : null]
    .filter((part) => part !== null)
    .join(" · ");
}
