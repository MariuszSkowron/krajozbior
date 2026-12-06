import { describe, expect, it } from "vitest";

import { PREVIOUS_LEGAL_DOCUMENTS } from "@/features/legal/content";
import {
  CONTACT_ADDRESSES,
  CONTACT_EMAIL,
  LEGAL_PAGES,
  type LegalSlug,
  isLegalPath,
  legalPage,
} from "@/features/legal/domain/legal-pages";

describe("the legal pages", () => {
  it("are five public routes with distinct addresses", () => {
    expect(LEGAL_PAGES.map((page) => page.path)).toEqual([
      "/regulamin",
      "/polityka-prywatnosci",
      "/zasady",
      "/oswiadczenie-o-zdjeciach",
      "/umowa-powierzenia",
    ]);
    expect(new Set(LEGAL_PAGES.map((page) => page.slug)).size).toBe(5);
  });

  it("find a page by its slug", () => {
    expect(legalPage("zasady")).toEqual({
      slug: "zasady",
      path: "/zasady",
      title: "Najważniejsze zasady",
    });
  });

  it("name the contact address of the decision D-63", () => {
    expect(CONTACT_EMAIL).toBe("kontakt@krajozbior.pl");
    expect(Object.values(CONTACT_ADDRESSES).sort()).toEqual([
      "bezpieczenstwo@krajozbior.pl",
      "kontakt@krajozbior.pl",
      "partnerzy@krajozbior.pl",
      "prywatnosc@krajozbior.pl",
      "reklamacje@krajozbior.pl",
      "zgloszenia@krajozbior.pl",
    ]);
  });
});

describe("isLegalPath", () => {
  it.each([
    "/regulamin",
    "/regulamin/",
    "/regulamin?x=1",
    "/regulamin#rozdzial-1",
    "/polityka-prywatnosci",
    "/zasady",
    "/oswiadczenie-o-zdjeciach?a=b",
    "/regulamin/1.1",
    "/polityka-prywatnosci/1.1/",
  ])("recognises %s", (url) => {
    expect(isLegalPath(url)).toBe(true);
  });

  it("recognises the address of every previous version that has its own text", () => {
    for (const [slug, document] of Object.entries(PREVIOUS_LEGAL_DOCUMENTS)) {
      expect(isLegalPath(`${legalPage(slug as LegalSlug).path}/${document.version}`)).toBe(true);
    }
  });

  it.each([
    "/",
    "/my",
    "/regulamin-2",
    "/regulamin/x",
    "/regulamin/1.2",
    "/zasady/1.1",
    "/Regulamin",
    "/my/regulamin",
    "/?next=/regulamin",
    "",
  ])("does not recognise %j", (url) => {
    expect(isLegalPath(url)).toBe(false);
  });
});
