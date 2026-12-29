import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

const notFound = await import("@/app/not-found");

describe("strona „Nie znaleziono”", () => {
  it("ma dwa wyjścia: strona główna i lista kolekcji", () => {
    const html = renderToStaticMarkup(notFound.default());

    expect(html).toContain('href="/">Wróć na stronę główną</a>');
    expect(html).toContain('href="/search">Zobacz kolekcje</a>');
  });
});
