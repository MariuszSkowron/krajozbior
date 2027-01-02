import { describe, expect, it } from "vitest";

import {
  directionsUrl,
  isNatureReserve,
  mapPointUrl,
  reviewsUrl,
} from "@/features/catalog/domain/place-directions";

const paramsOf = (url: string) => Object.fromEntries(new URL(url).searchParams);

describe("directionsUrl", () => {
  it("leads to the coordinates of the place, with a decimal point, and names no start", () => {
    const url = directionsUrl({ latitude: 50.8339, longitude: 15.6447 });

    expect(url).toBe("https://www.google.com/maps/dir/?api=1&destination=50.8339%2C15.6447");
    expect(paramsOf(url)).toEqual({ api: "1", destination: "50.8339,15.6447" });
  });
});

describe("mapPointUrl", () => {
  it("shows the same point as the route", () => {
    const place = { latitude: 54, longitude: 18.5 };

    expect(mapPointUrl(place)).toBe("https://www.google.com/maps/search/?api=1&query=54%2C18.5");
    expect(paramsOf(mapPointUrl(place)).query).toBe(paramsOf(directionsUrl(place)).destination);
  });
});

describe("reviewsUrl", () => {
  it("searches for the name with the address the page shows", () => {
    expect(
      paramsOf(
        reviewsUrl({
          name: "Zamek w Lesku",
          address: "Lesko, gm. Lesko, woj. podkarpackie",
        }),
      ),
    ).toEqual({ api: "1", query: "Zamek w Lesku, Lesko, woj. podkarpackie" });
  });

  it("searches for the name alone without an address", () => {
    expect(paramsOf(reviewsUrl({ name: "Kopiec", address: "" })).query).toBe("Kopiec");
  });

  it("keeps &, a Polish quotation mark, ł, # and + as part of the name", () => {
    const name = "Młyn „Łąka” & Syn #2 + wieża";
    const url = reviewsUrl({ name, address: "Łódź" });

    expect(paramsOf(url)).toEqual({ api: "1", query: `${name}, Łódź` });
    expect(new URL(url).hash).toBe("");
  });
});

describe("isNatureReserve", () => {
  it.each(["Rezerwat Łężczok", "Rezerwat przyrody Cisy", " rezerwat Bór", "Rezerwat"])(
    "recognises %s",
    (name) => {
      expect(isNatureReserve(name)).toBe(true);
    },
  );

  it.each(["Zamek Chojnik", "Dwór przy rezerwacie", "Rezerwatowa Chata"])(
    "leaves out %s",
    (name) => {
      expect(isNatureReserve(name)).toBe(false);
    },
  );
});
