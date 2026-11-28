import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SourcesPage from "@/app/zrodla/page";

const html = () => renderToStaticMarkup(createElement(SourcesPage));

describe("strona „Źródła danych”", () => {
  it("tłumaczy w sekcji zdjęć, co znaczy „zmieniono” (D-71)", () => {
    const markup = html();
    const section = markup.slice(markup.indexOf('id="zdjecia"'));

    expect(section).toContain("„Zmieniono” przy zdjęciu znaczy");
    expect(section).toContain("zmniejszyliśmy je i zapisaliśmy w formacie WebP");
    expect(section).toContain("Licencja zostaje ta sama.");
  });

  it("pisze „położenie”, nie „lokalizacja” (poz. 21)", () => {
    const markup = html();

    expect(markup).toContain("(np. nazwa, rodzaj, położenie)");
    expect(markup).not.toContain("lokalizacja");
  });
});
