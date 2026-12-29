// The public address of the site (SEO PR-A): one source for `metadataBase`, `robots.txt` and
// the sitemap. It comes from `BETTER_AUTH_URL`, the address the application already knows (never
// from the request: a header would let anyone plant a foreign address in canonical links).
// Only the origin is used, so a path or trailing slash in the setting never leaks into links.

const LOCAL_SITE_URL = "http://localhost:3000";

/** Origin of the site without a trailing slash; the local address when the setting is missing or invalid. */
export function siteUrl(configured: string | undefined = process.env.BETTER_AUTH_URL): string {
  if (configured === undefined || configured.trim() === "") {
    return LOCAL_SITE_URL;
  }

  try {
    const url = new URL(configured.trim());

    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : LOCAL_SITE_URL;
  } catch {
    return LOCAL_SITE_URL;
  }
}
