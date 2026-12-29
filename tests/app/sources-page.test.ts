import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import SourcesPage, { metadata } from "@/app/zrodla/page";

describe("sources page", () => {
  it("has a description of its own and a preview (SEO PR-B)", () => {
    expect(metadata.description).toBe(
      "Skąd pochodzą dane o miejscach: rejestr zabytków NID, Wikidane, OpenStreetMap, Wikipedia i Wikimedia Commons, z licencjami.",
    );
    expect(metadata.openGraph).toMatchObject({
      title: "Źródła danych — Krajozbiór",
      url: "/zrodla",
      images: [{ url: "/og-default.jpg", width: 1200, height: 630 }],
    });
  });

  it("says where the descriptions come from and whom to write to (D-79)", () => {
    const html = renderToStaticMarkup(createElement(SourcesPage));

    expect(html).toContain("Na stronie każdego takiego miejsca widać, skąd pochodzą jego dane.");
    expect(html).toContain(
      "<p>Opisy miejsc w kolekcjach redakcji powstają na podstawie źródeł wymienionych na tej stronie oraz stron muzeów, gmin, parafii, lokalnych mediów i serwisów o zabytkach, a czasem książek i artykułów naukowych. Korzystamy z narzędzi, w tym ze sztucznej inteligencji. Redakcja na bieżąco przegląda i poprawia opisy, także po zgłoszeniach odkrywców. Opisy swoich miejsc kuratorzy przygotowują sami.</p>",
    );
    expect(html).toContain(
      "<p>Jeśli jesteś autorem któregoś ze źródeł i coś się nie zgadza, napisz do nas na adres z dołu strony.</p>",
    );
  });

  it("states the month the data was retrieved", () => {
    const html = renderToStaticMarkup(createElement(SourcesPage));

    expect(html).toContain("Dane pobrano: listopad 2026.");
  });
});
