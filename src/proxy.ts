import { NextResponse, type NextRequest } from "next/server";

import { isSameOrigin } from "@/features/identity/domain/origin";

// Every page carries the app shell drawn for the signed-in role, so no page
// response (HTML document or RSC payload) may be kept by a shared cache: each
// one gets `Cache-Control: private, no-store`. Next.js keeps a header set here
// instead of its own. The security headers come from next.config.ts and are not
// touched. Add route-specific checks (status codes, redirects) here when a
// product page needs them.
const PRIVATE_NO_STORE = "private, no-store";

// A Server Action is a POST to a page: either a fetch with a `Next-Action`
// header, or a plain form post (multipart) with no such header. Next.js checks
// `Origin` against the host itself, but answers a mismatch with a 500 and an
// error in the log; the action is not run either way. Here the same mismatch is
// answered earlier with a quiet 403. The host is chosen like Next.js does it
// (first `x-forwarded-host`, else `host`), so the verdict is the same. A request
// with no `Origin` is let through unchanged: a script or a test sends none, and
// cannot ride on a victim's cookies. The action's own checks still apply.
function isServerActionPost(request: NextRequest): boolean {
  if (request.method !== "POST") {
    return false;
  }

  return (
    request.headers.has("next-action") ||
    (request.headers.get("content-type") ?? "").startsWith("multipart/form-data")
  );
}

function requestHost(request: NextRequest): string | null {
  const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();

  return forwarded || request.headers.get("host");
}

export function proxy(request: NextRequest) {
  if (
    isServerActionPost(request) &&
    !isSameOrigin(request.headers.get("origin"), requestHost(request))
  ) {
    return new NextResponse("Forbidden", {
      status: 403,
      headers: { "Cache-Control": PRIVATE_NO_STORE, "Content-Type": "text/plain" },
    });
  }

  const response = NextResponse.next();

  response.headers.set("Cache-Control", PRIVATE_NO_STORE);

  return response;
}

export const config = {
  // Every page route: not the API (it sets its own cache headers), not anything
  // under `media/` (the catch-all route decides per photo: `public, max-age=86400`
  // for a photo anyone may see, `private, no-store` otherwise; `proxy` would
  // overwrite both with `private, no-store`; `/media` itself is also answered by
  // that route, with the same `private, no-store`), not the build output under
  // /_next and not a static file from public/. Static files
  // are recognised by a closed list of asset extensions, not by "any dot": a
  // page path may contain a dot (`/u/jan.kowalski`) and must still get
  // `private, no-store`. A new kind of public asset adds its extension here.
  // `.json` is not on the list: only the files under `/.well-known/` (the TDM reservation) skip
  // the proxy, so a page path that happens to end in `.json` is still a page.
  matcher: [
    "/((?!api(?:/|$)|media/|_next/|\\.well-known/.*\\.json$|.*\\.(?:ico|png|jpe?g|gif|svg|webp|avif|txt|xml|webmanifest|css|js|map|woff2?)$).*)",
  ],
};
