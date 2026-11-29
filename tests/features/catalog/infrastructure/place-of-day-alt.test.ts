import { describe, expect, it } from "vitest";

import { postgresCatalogRepository } from "@/features/catalog/infrastructure/postgres-catalog-repository";

// D-71 pkt 3: tekst alternatywny zdjęcia „Miejsca dnia” to nazwa miejsca, nie tytuł pliku z Commons.
describe("findPlaceOfDayAt", () => {
  it("uses the place name as the alt text of the photo", async () => {
    const row = {
      id: "p1",
      name: "Zamek Królewski",
      description: "Opis.",
      collectionSlug: "zamki",
      collectionTitle: "Zamki",
      photoId: "ph1",
      width: 1000,
      height: 700,
      // Tytuł pliku z Commons: nie może trafić do atrybutu alt.
      altText: "File:Zamek_Krolewski_2019.jpg",
    };
    const tx = { em: { execute: async () => [row] } };

    const place = await postgresCatalogRepository.findPlaceOfDayAt(tx as never, 0);

    expect(place?.photo.altText).toBe("Zamek Królewski");
  });
});
