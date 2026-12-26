import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PlaceUnavailableNotice } from "@/app/places/[placeId]/place-unavailable-notice";

const render = (props: Partial<Parameters<typeof PlaceUnavailableNotice>[0]> = {}) =>
  renderToStaticMarkup(
    createElement(PlaceUnavailableNotice, {
      until: "2027-03-15",
      reason: "works",
      message: "Trwa remont dachu wieży.",
      today: "2026-12-10",
      ...props,
    }),
  );

describe("PlaceUnavailableNotice", () => {
  it("names the last day in the heading, with a machine readable date", () => {
    const html = render();

    expect(html).toContain("Tymczasowo zamknięte do ");
    expect(html).toContain('<time dateTime="2027-03-15">15 marca 2027</time>');
    expect(html).toMatch(/<h2[^>]*>/);
    expect(html).toContain("aria-labelledby=");
  });

  it("is a heading and a sentence, without a coloured label (D-81)", () => {
    expect(render()).toMatch(
      /^<section [^>]*><h2 id="[^"]+">Tymczasowo zamknięte do <time[^>]*>15 marca 2027<\/time>\.<\/h2> <p>Remont lub prace\. Trwa remont dachu wieży\.<\/p><\/section>$/,
    );
  });

  it("gives the reason and the message of the curator", () => {
    const html = render();

    expect(html).toContain("Remont lub prace.");
    expect(html).toContain("Trwa remont dachu wieży.");
  });

  it("writes the message as plain text, never as markup", () => {
    const html = render({ message: "Uwaga <script>alert(1)</script> & dalej" });

    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("still shows on the last day and is gone the day after", () => {
    expect(render({ until: "2026-12-10" })).toContain("Tymczasowo zamknięte");
    expect(render({ until: "2026-12-09" })).toBe("");
  });

  it("is empty without a state or with a part of it missing", () => {
    expect(render({ until: null, reason: null, message: null })).toBe("");
    expect(render({ reason: null })).toBe("");
    expect(render({ message: null })).toBe("");
  });
});
