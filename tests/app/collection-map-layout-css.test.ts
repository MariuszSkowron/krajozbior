import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const css = readFileSync(
  fileURLToPath(new URL("../../src/app/collections/[slug]/album.module.css", import.meta.url)),
  "utf8",
);

// Układ widoku mapy na komputerze wymaga przeglądarki, więc pilnujemy go w źródle CSS.
describe("widok mapy na komputerze", () => {
  const block = /@media \(min-width: 75rem\)\s*\{([\s\S]*?)\n\}\n/.exec(css)?.[1] ?? "";

  it("od 75 rem ma dwie kolumny: karty po lewej, mapa po prawej", () => {
    expect(block).toMatch(/\.places:has\(> \.mapBlock\)\s*\{[^}]*grid-template-columns/);
    expect(block).toMatch(/\.mapBlock\s*\{[^}]*grid-column:\s*2/);
    expect(block).toMatch(/\.layout\s*\{[^}]*grid-column:\s*1/);
  });

  it("przykleja mapę przy przewijaniu", () => {
    expect(block).toMatch(/\.mapBlock\s*\{[^}]*position:\s*sticky/);
  });

  it("zostawia karty w dwóch kolumnach obok mapy", () => {
    expect(block).toMatch(/\.grid\s*\{[^}]*repeat\(2,/);
  });
});
