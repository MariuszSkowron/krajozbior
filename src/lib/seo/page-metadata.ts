import type { Metadata } from "next";

// The preview of a link (Open Graph and the X/Twitter card), the same for every public page
// (SEO PR-B). Next.js merges metadata shallowly: an `openGraph` set by a page replaces the whole
// `openGraph` of the layout, so the shared fields (`siteName`, `locale`, the image with its size)
// are added here, in one place, and every page goes through this function.

export const SITE_NAME = "Krajozbiór";

/** The description of the site: the home page and every page that has no description of its own. */
export const SITE_DESCRIPTION =
  "89 krain Polski, od Kaszub po Bieszczady. Wybierz swoją, odkrywaj miejsce po miejscu i zachowaj ślad po każdej wyprawie. Bezpłatnie.";

/** The title of the home page: the words people type into a search engine, then the name. */
export const HOME_TITLE = "Krajozbiór — krainy, zabytki i ciekawe miejsca w Polsce";

export type PreviewImage = Readonly<{ url: string; width: number; height: number; alt: string }>;

/**
 * The default image 1200×630 (`public/og-default.jpg`): a photo from the pool of the home banner
 * and the logo, with the credit of the photo drawn on it. A relative address: `metadataBase`
 * (layout) makes it absolute.
 */
export const DEFAULT_PREVIEW_IMAGE: PreviewImage = {
  url: "/og-default.jpg",
  width: 1200,
  height: 630,
  alt: "Zamek w Kórniku i logo Krajozbioru",
};

/**
 * The preview file of a photo (`/media/p/<id>/og`) is always 1200×630, cropped from the photo by
 * the media worker (SEO PR-D). Files made before that stay 1200 px wide with the original
 * proportion until the operator recounts them (`photos:fetch --regen-og`, `docs/deployment.md`).
 */
export const PHOTO_PREVIEW_WIDTH = 1200;
export const PHOTO_PREVIEW_HEIGHT = 630;

/** The preview image of a photo: its address (`null` when the site does not know its own address). */
export function photoPreviewImage(url: string | null, alt: string): PreviewImage | null {
  return url === null
    ? null
    : { url, width: PHOTO_PREVIEW_WIDTH, height: PHOTO_PREVIEW_HEIGHT, alt };
}

type PageOpenGraphInput = Readonly<{
  title: string;
  description: string;
  /** The canonical path of the page (`/places/…`), made absolute by `metadataBase`; without it no `og:url`. */
  path?: string;
  /** The photo of the page; without it the default image of the site. */
  image?: PreviewImage | null;
  /** A news item: `og:type` is `article` with the time of publishing. */
  publishedTime?: string;
  /** A text of the X/Twitter card different from the description (e.g. with the credit of the photo). */
  twitterDescription?: string;
}>;

/** The `openGraph` and `twitter` fields of a page: the shared ones plus the image, never without one. */
export function pageOpenGraph(input: PageOpenGraphInput): Pick<Metadata, "openGraph" | "twitter"> {
  const { title, description, path, publishedTime } = input;
  const image = input.image ?? DEFAULT_PREVIEW_IMAGE;

  return {
    openGraph: {
      type: publishedTime === undefined ? "website" : "article",
      ...(publishedTime === undefined ? {} : { publishedTime }),
      siteName: SITE_NAME,
      locale: "pl_PL",
      ...(path === undefined ? {} : { url: path }),
      title,
      description,
      images: [{ url: image.url, width: image.width, height: image.height, alt: image.alt }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description: input.twitterDescription ?? description,
      images: [{ url: image.url, alt: image.alt }],
    },
  };
}
