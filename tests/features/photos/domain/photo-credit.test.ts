import { describe, expect, it } from "vitest";

import {
  buildPhotoCredit,
  CHANGED_LABEL,
  CHANGES_HREF,
  photoCreditText,
  type PhotoCreditInput,
} from "@/features/photos/domain/photo-credit";

const base: PhotoCreditInput = {
  sourceKind: "commons_import",
  title: "Zamek w Malborku",
  authorText: "Fikcyjny Autor",
  authorUrl: "https://commons.wikimedia.org/wiki/User:Fikcyjny",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Zamek.jpg",
  licenseCode: "cc-by-sa-3.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/pl/",
  licenseLabel: "CC BY-SA 3.0 PL",
};

describe("buildPhotoCredit", () => {
  it("names author, source and the exact licence version with their links", () => {
    expect(buildPhotoCredit(base)).toEqual({
      title: "Zamek w Malborku",
      author: { text: "Fikcyjny Autor", url: "https://commons.wikimedia.org/wiki/User:Fikcyjny" },
      source: {
        label: "Wikimedia Commons",
        url: "https://commons.wikimedia.org/wiki/File:Zamek.jpg",
      },
      license: {
        label: "CC BY-SA 3.0 PL",
        url: "https://creativecommons.org/licenses/by-sa/3.0/pl/",
      },
      changed: true,
    });
  });

  it("marks the file as changed for every CC licence (BY-SA, BY, CC0)", () => {
    for (const [licenseCode, licenseLabel] of [
      ["cc-by-sa-4.0", "CC BY-SA 4.0"],
      ["cc-by-4.0", "CC BY 4.0"],
      ["cc0-1.0", "CC0 1.0"],
    ] as const) {
      expect(buildPhotoCredit({ ...base, licenseCode, licenseLabel }).changed).toBe(true);
    }
  });

  it("does not mark a change for the public domain mark, which is not a licence", () => {
    expect(
      buildPhotoCredit({ ...base, licenseCode: "public-domain", licenseLabel: "domena publiczna" })
        .changed,
    ).toBe(false);
  });

  it("keeps missing optional parts as null", () => {
    const credit = buildPhotoCredit({
      ...base,
      title: null,
      authorUrl: null,
      sourceUrl: null,
      licenseUrl: null,
    });

    expect(credit.title).toBeNull();
    expect(credit.author.url).toBeNull();
    expect(credit.source).toBeNull();
    expect(credit.license.url).toBeNull();
  });

  it("labels the source of a photo that does not come from Commons neutrally", () => {
    expect(buildPhotoCredit({ ...base, sourceKind: "third_party" }).source?.label).toBe("Źródło");
  });
});

describe("photoCreditText", () => {
  it("is one line: place, 'fot.' author with source, licence and 'zmieniono'", () => {
    expect(photoCreditText("Zamek w Malborku", buildPhotoCredit(base))).toBe(
      "Zamek w Malborku · fot. Fikcyjny Autor, Wikimedia Commons · CC BY-SA 3.0 PL · zmieniono",
    );
  });

  it("has no sentence about WebP or the licence of the copy (DW-2)", () => {
    const text = photoCreditText(null, buildPhotoCredit(base));

    expect(text).not.toContain("Tę kopię udostępniamy");
    expect(text).not.toContain("WebP");
    expect(text).not.toContain("zmniejszon");
    expect(text).not.toContain("Autor:");
    expect(text.startsWith("fot. Fikcyjny Autor")).toBe(true);
  });

  it("points 'zmieniono' at the explanation on the sources page", () => {
    expect(CHANGED_LABEL).toBe("zmieniono");
    expect(CHANGES_HREF).toBe("/zrodla#zdjecia");
  });

  it("says nothing about changes for the public domain mark and skips a missing source", () => {
    const credit = buildPhotoCredit({
      ...base,
      sourceUrl: null,
      licenseCode: "public-domain",
      licenseLabel: "domena publiczna",
    });

    expect(photoCreditText("Most", credit)).toBe("Most · fot. Fikcyjny Autor · domena publiczna");
  });
});
