import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PhotoCreditLine } from "@/app/places/[placeId]/photo-credit";
import { PlacePhoto } from "@/app/places/[placeId]/place-photo";
import type { PlaceCover } from "@/features/catalog/application/catalog-types";

const cover: PlaceCover = {
  photoId: "0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b",
  width: 1280,
  height: 853,
  altText: "Zamek w Malborku",
  title: "Zamek w Malborku",
  authorText: "Fikcyjny Autor",
  authorUrl: "https://commons.wikimedia.org/wiki/User:Fikcyjny",
  sourceUrl: "https://commons.wikimedia.org/wiki/File:Zamek.jpg",
  sourceKind: "commons_import",
  licenseCode: "cc-by-sa-3.0",
  licenseUrl: "https://creativecommons.org/licenses/by-sa/3.0/pl/",
  licenseLabel: "CC BY-SA 3.0 PL",
};

const render = (value: PlaceCover) =>
  renderToStaticMarkup(createElement(PlacePhoto, { cover: value, placeName: "Malbork, zamek" }));

describe("PlacePhoto", () => {
  it("shows the cover with srcset, size and alt text", () => {
    const html = render(cover);

    expect(html).toContain(`src="/media/p/${cover.photoId}/main"`);
    expect(html).toContain(
      `srcSet="/media/p/${cover.photoId}/w400 400w, /media/p/${cover.photoId}/main 1280w"`,
    );
    expect(html).toContain('width="1280"');
    expect(html).toContain('height="853"');
    // The alt text is the name of the place, not the title (the caption already says it).
    expect(html).toContain('alt="Malbork, zamek"');
    expect(html).not.toContain('alt="Zamek w Malborku"');
  });

  it("does not say 'zmieniono' for a public domain photo (it is not a licence)", () => {
    const html = render({
      ...cover,
      licenseCode: "public-domain",
      licenseLabel: "domena publiczna",
    });

    expect(html).toContain("domena publiczna");
    expect(html).not.toContain("zmieniono");
    expect(html).not.toContain("Licencja:");
  });

  it("gives a photo not wider than the thumbnail a single file", () => {
    const html = render({ ...cover, width: 400 });

    expect(html).not.toContain("srcSet");
    expect(html).not.toContain("sizes=");
  });

  it("shows the full credit with links to author, Commons file and exact licence", () => {
    const html = render(cover);

    expect(html).toContain('<a href="https://commons.wikimedia.org/wiki/User:Fikcyjny"');
    expect(html).toContain(">Fikcyjny Autor</a>");
    expect(html).toContain('<a href="https://commons.wikimedia.org/wiki/File:Zamek.jpg"');
    expect(html).toContain(">Wikimedia Commons</a>");
    expect(html).toContain('<a href="https://creativecommons.org/licenses/by-sa/3.0/pl/"');
    expect(html).toContain(">CC BY-SA 3.0 PL</a>");
    // DW-2: no sentences about WebP and the licence of the copy; "zmieniono" links to /zrodla.
    expect(html).not.toContain("WebP");
    expect(html).not.toContain("Tę kopię udostępniamy");
    expect(html).toContain('href="/zrodla#zdjecia">zmieniono</a>');
    // The credit names the file in quotes; the title is plain text, not a bold or separate element.
    expect(html).toContain("„Zamek w Malborku”, fot. <a ");
    expect(html).not.toContain("<strong");
    expect(html).toContain("<figcaption");
  });

  it("marks the link to the author of the photo as ugc and nofollow, in the full and the short credit", () => {
    const rel = 'rel="ugc nofollow noopener noreferrer"';

    expect(render(cover)).toContain(
      `<a href="https://commons.wikimedia.org/wiki/User:Fikcyjny" ${rel}>`,
    );
    expect(
      renderToStaticMarkup(createElement(PhotoCreditLine, { photo: cover, place: null })),
    ).toContain(`href="https://commons.wikimedia.org/wiki/User:Fikcyjny" ${rel}>`);
  });

  it("leaves out the links and the title it does not have, and escapes the author", () => {
    const html = render({
      ...cover,
      title: null,
      authorUrl: null,
      sourceUrl: null,
      licenseUrl: null,
      authorText: "<script>x</script>",
    });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;x&lt;/script&gt;");
    expect(html).not.toContain("Wikimedia Commons");
    // Only the link of "zmieniono" is left (to the page with the explanation).
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('href="/zrodla#zdjecia"');
  });

  describe("the slot above the photo (R3)", () => {
    const withState = (props: { state?: "undiscovered" | "visited" | "past" }) =>
      renderToStaticMarkup(
        createElement(PlacePhoto, { cover, placeName: "Malbork, zamek", ...props }),
      );

    it("names 'Do odkrycia' for a place the explorer has not visited, without a number (poz. 54)", () => {
      const html = withState({ state: "undiscovered" });

      expect(html).toContain("Do odkrycia");
      expect(html).not.toContain(">01<");
      expect(html).not.toContain("aria-hidden");
    });

    it("names 'Odwiedzone' for a visited place", () => {
      const html = withState({ state: "visited" });

      expect(html).toContain("Odwiedzone");
      expect(html).not.toContain("Do odkrycia");
    });

    it("names 'Z przeszłości' for a place with only a past visit", () => {
      const html = withState({ state: "past" });

      expect(html).toContain("Z przeszłości");
      expect(html).not.toContain("Do odkrycia");
    });

    it("shows a guest the photo without a state row", () => {
      const html = withState({});

      expect(html).not.toContain("Do odkrycia");
      expect(html).not.toContain("Odwiedzone");
      expect(html).toContain(`src="/media/p/${cover.photoId}/main"`);
    });
  });
});
