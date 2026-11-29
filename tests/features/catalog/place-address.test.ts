import { describe, expect, it } from "vitest";

import { formatPlaceAddress } from "@/features/catalog/domain/place-address";

describe("formatPlaceAddress", () => {
  it("pomija gminę o tej samej nazwie co miejscowość", () => {
    expect(formatPlaceAddress("Lądek-Zdrój, gm. Lądek-Zdrój, woj. dolnośląskie")).toBe(
      "Lądek-Zdrój, woj. dolnośląskie",
    );
  });

  it("nie rozróżnia wielkości liter", () => {
    expect(formatPlaceAddress("Lądek-Zdrój, GM. lądek-zdrój")).toBe("Lądek-Zdrój");
  });

  it("zostawia gminę o innej nazwie", () => {
    expect(formatPlaceAddress("Radochów, gm. Lądek-Zdrój, woj. dolnośląskie")).toBe(
      "Radochów, gm. Lądek-Zdrój, woj. dolnośląskie",
    );
  });

  it("zostawia gminę bez wcześniejszej miejscowości o tej nazwie", () => {
    expect(formatPlaceAddress("gm. Lądek-Zdrój")).toBe("gm. Lądek-Zdrój");
  });

  it("nie zmienia adresu bez „gm.” ani pustego adresu", () => {
    expect(formatPlaceAddress("ul. Rynek 1, Kraków")).toBe("ul. Rynek 1, Kraków");
    expect(formatPlaceAddress("")).toBe("");
  });
});
