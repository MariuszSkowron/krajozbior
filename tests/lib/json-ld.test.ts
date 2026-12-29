import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { jsonLd, present, serializeJsonLd } from "@/lib/seo/json-ld";
import { JsonLdScript } from "@/lib/seo/json-ld-script";

describe("serializeJsonLd", () => {
  it("escapes the characters that could end the script element", () => {
    const text = serializeJsonLd({
      name: "</script><script>alert(1)</script> & <!-- a\u2028b\u2029c",
    });

    expect(text).not.toMatch(/[<>&\u2028\u2029]/);
    expect(text).toContain("\\u003c/script\\u003e");
    expect(text).toContain("\\u0026");
    expect(text).toContain("\\u2028");
    expect(JSON.parse(text)).toEqual({
      name: "</script><script>alert(1)</script> & <!-- a\u2028b\u2029c",
    });
  });

  it("leaves ordinary Polish text readable", () => {
    expect(serializeJsonLd({ name: "Zamek w Łańcucie" })).toBe('{"name":"Zamek w Łańcucie"}');
  });
});

describe("jsonLd and present", () => {
  it("puts the context and the type first", () => {
    expect(jsonLd("Place", { name: "A" })).toEqual({
      "@context": "https://schema.org",
      "@type": "Place",
      name: "A",
    });
  });

  it("drops undefined, null and empty values but keeps zero and false", () => {
    expect(present({ a: undefined, b: null, c: "", d: 0, e: false, f: "x" })).toEqual({
      d: 0,
      e: false,
      f: "x",
    });
  });
});

describe("JsonLdScript", () => {
  it("renders one ld+json script whose body cannot leave the element", () => {
    const html = renderToStaticMarkup(
      createElement(JsonLdScript, { data: { name: "</script><script>x" } }),
    );

    expect(html.startsWith('<script type="application/ld+json">')).toBe(true);
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
  });
});
