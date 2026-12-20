import type { Metadata } from "next";

// Pages that must stay out of search results (SEO PR-A): the private areas of an account and the
// panel of curators (nothing there is worth crawling), and the result pages of a free-text search
// (endless addresses; the links on them are still worth following).
export const NOINDEX_PRIVATE: Metadata = { robots: { index: false, follow: false } };

export const NOINDEX_FOLLOW: Metadata = { robots: { index: false, follow: true } };
