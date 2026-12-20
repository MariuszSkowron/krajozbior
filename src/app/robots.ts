import type { MetadataRoute } from "next";

import { siteUrl } from "@/lib/site-url";

// The address comes from the setting read at run time, not at build (the image is built without it).
export const dynamic = "force-dynamic";

// Robots that fetch pages to train models: the terms (chapter 11, clause 3) reserve text and data
// mining, so the reservation is also written here in a machine-readable form.
export const TRAINING_BOTS = [
  "GPTBot",
  "Google-Extended",
  "CCBot",
  "ClaudeBot",
  "Applebot-Extended",
  "meta-externalagent",
  "Bytespider",
] as const;

// Search and citing robots stay welcome: they answer a question with a link to the source.
// They follow the rules of `*` (no own group), so the private paths stay closed for them too.
export const SEARCH_BOTS = [
  "OAI-SearchBot",
  "ChatGPT-User",
  "PerplexityBot",
  "Perplexity-User",
  "Claude-SearchBot",
  "Claude-User",
  "Googlebot",
  "Bingbot",
] as const;

// Private or useless for search. `/media/` stays open (images of link previews) and `/login`
// carries `noindex`, which a robot sees only when it may open the page. The same holds for
// `/search?q=` (results of a phrase: `noindex` in the page), so it is not listed here: a closed
// address would hide that `noindex` from the robot. A rule is a prefix, so the folders end with a
// slash and do not catch other paths that merely begin with the same letters; `/witaj` has no
// such neighbour (and the page itself is `noindex`).
export const DISALLOWED_PATHS = [
  "/my/",
  "/curator/",
  "/admin/",
  "/api/",
  "/witaj",
  "/places/*/report",
] as const;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: [...TRAINING_BOTS], disallow: "/" },
      // A group names a robot completely, so the search robots get their own copy of the rules.
      {
        userAgent: [...SEARCH_BOTS, "*"],
        allow: "/",
        disallow: [...DISALLOWED_PATHS],
      },
    ],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
