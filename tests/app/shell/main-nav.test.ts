import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  usePathname: () => "/my/collections",
}));

const { MainNav } = await import("@/app/shell/main-nav");

const render = (initialCollapsed?: boolean) =>
  renderToStaticMarkup(createElement(MainNav, { initialCollapsed }));

describe("menu boczne: zwijanie", () => {
  it("domyślnie jest zwinięte, z przyciskiem „Rozwiń menu” (aria-expanded=false, aria-controls listy)", () => {
    const html = render();

    expect(html).toContain('data-collapsed="true"');
    expect(html).toMatch(/aria-expanded="false" aria-controls="main-nav-list"/);
    expect(html).toContain("Rozwiń menu</span>");
    expect(html).toContain('<ul id="main-nav-list"');
  });

  it("zwinięte: każda pozycja ma nazwę dostępną (tekst w DOM)", () => {
    const html = render(true);

    for (const label of ["Start", "Moje kolekcje", "Chcę zobaczyć", "Profil", "Aktualności"]) {
      expect(html).toMatch(new RegExp(`<a [^>]*>.*?<span[^>]*>${label}</span>`));
    }
  });

  it("rozwinięte: przycisk „Zwiń menu” z aria-expanded=true, bez znacznika zwinięcia", () => {
    const html = render(false);

    expect(html).not.toContain("data-collapsed");
    expect(html).toMatch(/aria-expanded="true" aria-controls="main-nav-list"/);
    expect(html).toContain("Zwiń menu</span>");
  });

  it("„Moje kolekcje” ma ikonę wachlarza kart (jeden prostokąt i dwie karty pod kątem)", () => {
    const link = render(true).match(/<a [^>]*href="\/my\/collections"[^>]*>(.*?)<\/a>/)?.[1] ?? "";

    expect((link.match(/<rect /g) ?? []).length).toBe(1);
    expect((link.match(/<path /g) ?? []).length).toBe(2);
  });

  it("zachowuje aria-current na bieżącej pozycji także po zwinięciu", () => {
    expect(render(true)).toMatch(/<a [^>]*aria-current="page"[^>]*>.*?Moje kolekcje/);
  });

  it("nie zapisuje wyboru: brak ciasteczka i localStorage w kodzie menu", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync("src/app/shell/main-nav.tsx", "utf8");

    expect(source).not.toMatch(/document\.cookie|localStorage|sessionStorage/);
  });
});
