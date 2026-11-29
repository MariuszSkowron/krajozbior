import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));

const { DeleteCollectionButton } = await import("@/app/my/collections/own/own-collection-actions");

describe("DeleteCollectionButton", () => {
  it("nie rozciąga przycisku „Usuń kolekcję” na całą szerokość sekcji", () => {
    const html = renderToStaticMarkup(
      createElement(DeleteCollectionButton, { collectionId: "c1" }),
    );

    expect(html).toContain("Usuń kolekcję");
    expect(html).toMatch(/class="button button--outline [^"]*deleteOpen[^"]*"/);
  });
});
