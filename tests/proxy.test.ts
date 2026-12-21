import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { config, proxy } from "@/proxy";

const at = (path: string) => proxy(new NextRequest(`http://127.0.0.1:3000${path}`));

// Every page carries the shell drawn for the signed-in role.
describe("proxy coverage and caching", () => {
  it.each([
    "/",
    "/about",
    "/login",
    "/login?returnTo=%2Fmy",
    "/my",
    // The page of a collection shows the signed-in explorer's cards (E6-5, PRIV).
    "/collections/wieze-a1b2c3",
    "/collections/wieze-a1b2c3?stan=odwiedzone&widok=mapa",
    "/nie-ma-takiej-strony",
    "/apiary",
    // `media-kit` is a page, only the `/media` route is left out (E4-2b).
    "/media-kit",
    "/mediateka/zdjecia",
    // `/media` itself is answered by the route under `media`, with the same `private, no-store`.
    "/media",
    // A page path with a dot is still a page: it must not leave shared caches open.
    "/u/jan.kowalski",
    "/raport.2026",
    // Only the files under `/.well-known/` skip the proxy, not every path that ends in `.json`.
    "/raport.json",
    "/u/jan.json",
    "/places/abc.json",
    "/tdmrep.json",
    "/foo/.well-known/tdmrep.json",
  ])("runs on the page %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(true);
  });

  it.each([
    "/api/health",
    "/api/auth/logout",
    "/api",
    // The /media route sets `Cache-Control` per photo (public for a photo anyone may see).
    "/media/p/0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b/main",
    "/media/p/0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b/w400",
    "/media/e/0b6f3a52-7c41-4b7e-9d0a-1c2d3e4f5a6b/main",
    "/media/a/b/c/d",
    "/_next/static/chunks/main.js",
    "/_next/image?url=%2Fx.png",
    "/favicon.ico",
    "/next.svg",
    "/robots.txt",
    "/.well-known/security.txt",
    "/.well-known/tdmrep.json",
    "/llms.txt",
    "/fonts/inter.woff2",
  ])("skips %s", (url) => {
    expect(unstable_doesMiddlewareMatch({ config, url })).toBe(false);
  });

  it.each([
    "/",
    "/about",
    "/login",
    "/my",
    "/collections/wieze-a1b2c3",
    "/collections/wieze-a1b2c3?stan=odwiedzone",
    "/nie-ma-takiej-strony",
    "/raport.json",
  ])("keeps %s out of shared caches and lets it through", (path) => {
    const response = at(path);

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  describe("Server Action posts from another origin", () => {
    const post = (headers: Record<string, string>, path = "/") =>
      proxy(
        new NextRequest(`http://127.0.0.1:3000${path}`, {
          method: "POST",
          headers: { host: "127.0.0.1:3000", ...headers },
        }),
      );
    const fetchAction = { "next-action": "40abc" };
    const formAction = { "content-type": "multipart/form-data; boundary=x" };

    it.each([
      ["a fetch action", fetchAction],
      ["a form action", formAction],
    ])("answers %s with a quiet 403, not Next.js's 500", (_name, kind) => {
      for (const origin of ["http://localhost:3000", "https://evil.example", "null"]) {
        const response = post({ ...kind, origin });

        expect(response.status).toBe(403);
        expect(response.headers.get("x-middleware-next")).toBeNull();
        expect(response.headers.get("cache-control")).toBe("private, no-store");
      }
    });

    it("compares with x-forwarded-host first, like Next.js", () => {
      const forwarded = { "x-forwarded-host": "app.example, proxy.internal" };

      expect(post({ ...fetchAction, ...forwarded, origin: "https://app.example" }).status).toBe(
        200,
      );
      expect(post({ ...fetchAction, ...forwarded, origin: "http://127.0.0.1:3000" }).status).toBe(
        403,
      );
    });

    it("lets through a same-origin action", () => {
      const response = post({ ...fetchAction, origin: "http://127.0.0.1:3000" });

      expect(response.status).toBe(200);
      expect(response.headers.get("x-middleware-next")).toBe("1");
    });

    it("lets through an action with no Origin, as before", () => {
      expect(post(fetchAction).status).toBe(200);
      expect(post(formAction).status).toBe(200);
    });

    it("does not touch a GET or a plain POST that is not an action", () => {
      const get = proxy(
        new NextRequest("http://127.0.0.1:3000/", {
          headers: { host: "127.0.0.1:3000", origin: "https://evil.example" },
        }),
      );

      expect(get.status).toBe(200);
      expect(post({ origin: "https://evil.example", "content-type": "text/plain" }).status).toBe(
        200,
      );
    });
  });

  it("does not set the security headers, which come from next.config.ts", () => {
    const response = at("/");

    expect(response.headers.get("content-security-policy")).toBeNull();
    expect(response.headers.get("x-frame-options")).toBeNull();
  });
});
