import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { PhotoCreditInput } from "@/features/photos/domain/photo-credit";
import { PhotoCreditText } from "@/features/photos/ui/photo-credit";

const photo: PhotoCreditInput = {
  sourceKind: "commons_import",
  title: "Zamek w Malborku",
  authorText: "Fikcyjny Autor",
  authorUrl: "https://commons.wikimedia.org/wiki/User:Fikcyjny",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Zamek.jpg",
  licenseCode: "cc-by-sa-3.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/pl/",
  licenseLabel: "CC BY-SA 3.0 PL",
};

const render = (value: PhotoCreditInput) =>
  renderToStaticMarkup(createElement(PhotoCreditText, { photo: value }));

// Podpis w slocie karty legendarnej (E6-4): ten sam format co na stronie miejsca, sam tekst.
describe("PhotoCreditText", () => {
  it("starts with the kind, then the title, the author, the source and the licence with links", () => {
    const html = render(photo);

    expect(html.startsWith("Zdjęcie: ")).toBe(true);
    expect(html).toContain("„Zamek w Malborku”, ");
    expect(html).toContain("Fikcyjny Autor");
    expect(html).toContain("Wikimedia Commons");
    expect(html).toContain(">CC BY-SA 3.0 PL</a>");
    // The mark of a changed file leads to the explanation.
    expect(html).toContain('href="/zrodla#zdjecia"');
  });

  it("is a bare text: no figcaption and no paragraph around it", () => {
    const html = render(photo);

    expect(html).not.toContain("<figcaption");
    expect(html).not.toContain("<p");
  });

  it("leaves out the title it does not have", () => {
    const html = render({ ...photo, title: null });

    expect(html.startsWith("Zdjęcie: fot.")).toBe(true);
    expect(html).not.toContain("„");
  });
});
