import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

// Każda trasa zapisu w `src/app/api/**` (POST, PUT, PATCH, DELETE) wywołuje bramkę regulaminu
// (`requireAcceptedTerms` albo `withAcceptedTerms`), chyba że jest na liście wyjątków niżej.
// Nowa trasa zapisu bez bramki i bez wpisu na liście wywala ten test.
const API_ROOT = join(process.cwd(), "src", "app", "api");

// Uzasadnienia: docs/data-isolation.md, sekcja o bramce regulaminu, i komentarz w terms-gate.ts.
const EXEMPT = new Set([
  "auth/code/request/route.ts",
  "auth/code/verify/route.ts",
  "auth/login/route.ts",
  "auth/logout/route.ts",
  "me/terms-acceptance/route.ts",
  "me/terms-decline/route.ts",
  "me/account/deletion/route.ts",
]);

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);

    return statSync(path).isDirectory() ? routeFiles(path) : name === "route.ts" ? [path] : [];
  });
}

const WRITE_EXPORT = /export async function (POST|PUT|PATCH|DELETE)\b/g;

describe("the terms gate on write routes", () => {
  const files = routeFiles(API_ROOT).map((path) => ({
    path,
    key: relative(API_ROOT, path).split(sep).join("/"),
  }));

  it("finds the route files", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  for (const { path, key } of files) {
    const source = readFileSync(path, "utf8");
    const starts = [...source.matchAll(WRITE_EXPORT)];

    if (starts.length === 0 || EXEMPT.has(key)) {
      continue;
    }

    it(`${key} calls the gate in every write handler`, () => {
      for (const [index, start] of starts.entries()) {
        const from = start.index ?? 0;
        const to = starts[index + 1]?.index ?? source.length;
        const body = source.slice(from, to);

        expect(body, `${start[1]} in ${key}`).toMatch(/requireAcceptedTerms|withAcceptedTerms/);
      }
    });
  }

  it("keeps the exemptions to routes that exist", () => {
    const keys = new Set(files.map((file) => file.key));

    for (const exempt of EXEMPT) {
      expect(keys.has(exempt), exempt).toBe(true);
    }
  });
});
