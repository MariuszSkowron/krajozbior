import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PlaceCollections } from "@/app/places/[placeId]/place-collections";
import type { PlaceCollection } from "@/features/catalog/application/catalog-types";

function collection(cover: PlaceCollection["cover"]): PlaceCollection {
  return {
    id: "c1",
    slug: "mosty",
    title: "Mosty",
    region: "pomorskie",
    extraRegions: [],
    position: 1,
    placeCount: 3,
    contentUpdatedAt: new Date(2026, 10, 1),
    cover,
  };
}

function render(cover: PlaceCollection["cover"]): string {
  return renderToStaticMarkup(
    createElement(PlaceCollections, { collections: [collection(cover)], progress: new Map() }),
  );
}

describe("PlaceCollections: karta bez okładki", () => {
  it("pokazuje pinezkę (ozdobną), jak pozostałe karty kolekcji bez zdjęcia", () => {
    const html = render(null);

    expect(html).toContain("<svg");
    expect(html).toContain("imagePin");
    expect(html).not.toContain("<img");
  });

  it("ze zdjęciem okładki nie ma pinezki", () => {
    const html = render({ photoId: "p1", width: 800, height: 600 } as PlaceCollection["cover"]);

    expect(html).toContain("<img");
    expect(html).not.toContain("imagePin");
  });
});
