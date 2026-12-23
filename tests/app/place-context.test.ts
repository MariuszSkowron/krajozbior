import { describe, expect, it } from "vitest";

import {
  contextSlug,
  pickContextCollection,
  placeHref,
  wantsImmediateCheck,
  withPlaceContext,
} from "@/app/places/[placeId]/place-context";
import { safeReturnTo } from "@/features/identity/domain/return-to";

const COLLECTIONS = [{ slug: "ziemia-klodzka" }, { slug: "wiezy-sudetow" }];

describe("placeHref", () => {
  it("carries the collection and, on request, the order to check the position", () => {
    expect(placeHref("p1", "ziemia-klodzka")).toBe("/places/p1?kolekcja=ziemia-klodzka");
    expect(placeHref("p1", "ziemia-klodzka", { check: true })).toBe(
      "/places/p1?kolekcja=ziemia-klodzka&sprawdz=1",
    );
  });

  it("encodes the slug, so it cannot add parameters or change the address", () => {
    expect(placeHref("p1", "a&sprawdz=1/../x")).toBe(
      "/places/p1?kolekcja=a%26sprawdz%3D1%2F..%2Fx",
    );
  });
});

describe("the collection in a return address", () => {
  it("passes safeReturnTo unchanged", () => {
    expect(safeReturnTo(placeHref("p1", "ziemia-klodzka"))).toBe(
      "/places/p1?kolekcja=ziemia-klodzka",
    );
  });

  it("is kept for a place and the report of a problem with it, and for no other path", () => {
    const params = new URLSearchParams("kolekcja=zamki-nad-wisla&sprawdz=1");

    expect(withPlaceContext("/places/p1", params)).toBe("/places/p1?kolekcja=zamki-nad-wisla");
    expect(withPlaceContext("/places/p1/report", params)).toBe(
      "/places/p1/report?kolekcja=zamki-nad-wisla",
    );
    expect(withPlaceContext("/places/p1/inne", params)).toBe("/places/p1/inne");
    expect(withPlaceContext("/collections/zamki", params)).toBe("/collections/zamki");
    expect(withPlaceContext("/places/p1", new URLSearchParams())).toBe("/places/p1");
  });

  it.each(["", "a&b", "Zamki", "../login", "//example.com", "a".repeat(81), "a".repeat(2100)])(
    "drops a value that cannot be a collection and keeps the place: %s",
    (slug) => {
      const path = withPlaceContext("/places/p1", new URLSearchParams({ kolekcja: slug }));

      expect(path).toBe("/places/p1");
      expect(safeReturnTo(path)).toBe("/places/p1");
    },
  );

  it("takes the first of repeated values, like the page of the place", () => {
    expect(contextSlug(["zamki", "mosty"])).toBe("zamki");
    expect(contextSlug("a".repeat(80))).toBe("a".repeat(80));
    expect(contextSlug(undefined)).toBeUndefined();
  });
});

describe("pickContextCollection", () => {
  it("takes the collection from the parameter when the place belongs to it", () => {
    expect(pickContextCollection(COLLECTIONS, "wiezy-sudetow")).toBe(COLLECTIONS[1]);
    expect(pickContextCollection(COLLECTIONS, ["wiezy-sudetow", "ziemia-klodzka"])).toBe(
      COLLECTIONS[1],
    );
  });

  it("ignores a missing or unknown collection and keeps the first one", () => {
    expect(pickContextCollection(COLLECTIONS, undefined)).toBe(COLLECTIONS[0]);
    expect(pickContextCollection(COLLECTIONS, "nie-ma-takiej")).toBe(COLLECTIONS[0]);
    expect(pickContextCollection(COLLECTIONS, "https://example.com")).toBe(COLLECTIONS[0]);
  });

  it("gives nothing for a place without collections", () => {
    expect(pickContextCollection([], "ziemia-klodzka")).toBeUndefined();
  });
});

describe("wantsImmediateCheck", () => {
  it("is true only for exactly 1", () => {
    expect(wantsImmediateCheck("1")).toBe(true);
    expect(wantsImmediateCheck(["1", "0"])).toBe(true);
    expect(wantsImmediateCheck("0")).toBe(false);
    expect(wantsImmediateCheck("true")).toBe(false);
    expect(wantsImmediateCheck(undefined)).toBe(false);
  });
});
