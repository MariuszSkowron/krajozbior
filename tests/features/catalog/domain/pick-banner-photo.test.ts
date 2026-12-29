import { describe, expect, it } from "vitest";

import { pickBannerPhoto } from "@/features/catalog/domain/collection-cover";

const photo = (id: string, width: number, height: number, chosenByCurator = false) => ({
  id,
  width,
  height,
  chosenByCurator,
});

describe("pickBannerPhoto (poziome zdjęcie na baner kolekcji)", () => {
  it("prefers a landscape photo over an earlier portrait one", () => {
    const chosen = pickBannerPhoto([
      photo("pion", 800, 1200),
      photo("poziom", 1600, 1000),
      photo("poziom-2", 1500, 1000),
    ]);

    expect(chosen?.id).toBe("poziom");
  });

  it("keeps the cover chosen by the curator even when it is portrait and a landscape one exists", () => {
    const chosen = pickBannerPhoto([
      photo("wybor-pion", 800, 1200, true),
      photo("poziom", 1600, 1000),
    ]);

    expect(chosen?.id).toBe("wybor-pion");
  });

  it("keeps the first candidate when it is already landscape", () => {
    expect(pickBannerPhoto([photo("a", 1500, 1000), photo("b", 1600, 1000)])?.id).toBe("a");
  });

  it("skips a panorama too and falls back to the first candidate when none is landscape", () => {
    expect(pickBannerPhoto([photo("pion", 800, 1200), photo("pano", 3000, 1000)])?.id).toBe("pion");
  });

  it("is null without candidates", () => {
    expect(pickBannerPhoto([])).toBeNull();
  });
});
