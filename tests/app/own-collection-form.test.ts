import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));

const { OwnCollectionForm } = await import("@/app/my/collections/own/own-collection-form");

const selectedOption = (html: string) =>
  html.match(/<option[^>]*selected[^>]*>[^<]*<\/option>/)?.[0] ?? "";

describe("OwnCollectionForm area", () => {
  it("starts a new collection with the whole of Poland chosen and no empty option", () => {
    const html = renderToStaticMarkup(createElement(OwnCollectionForm, { mode: "create" }));
    const select = html.match(/<select[^>]*name="region"[^>]*>/)?.[0] ?? "";

    expect(select).toContain("required");
    expect(selectedOption(html)).toContain('value="polska"');
    expect(selectedOption(html)).toContain("Cała Polska");
    expect(html).not.toContain('<option value=""');
    expect(html).toContain(">Obszar<");
    expect(html).not.toContain("Region (obowiązkowy)");
    expect(html).not.toContain("Wybierz region");
  });

  it("keeps the saved area of an existing collection", () => {
    const html = renderToStaticMarkup(
      createElement(OwnCollectionForm, {
        mode: "edit",
        collection: {
          id: "c1",
          version: 1,
          title: "Wieże",
          summary: "",
          region: "pomorskie",
        },
      }),
    );

    expect(selectedOption(html)).toContain('value="pomorskie"');
    expect(html).not.toContain("Wybierz region");
  });
});
