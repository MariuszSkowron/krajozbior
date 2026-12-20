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

  it("states the month the data was retrieved", () => {
    const html = renderToStaticMarkup(createElement(SourcesPage));

    expect(html).toContain("Dane pobrano: listopad 2026.");
  });
});
