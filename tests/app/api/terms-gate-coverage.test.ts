import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

// Każdy zapis zalogowanego konta wywołuje bramkę regulaminu, chyba że jest na liście wyjątków niżej:
// - trasa zapisu (POST, PUT, PATCH, DELETE) w dowolnym pliku `route.*` pod `src/app/**`
//   wywołuje `requireAcceptedTerms` albo `withAcceptedTerms`;
// - akcja serwera (plik z `"use server"` w `src/**`) wywołuje `shellTermsAccepted` albo jedną
//   z powyższych w każdej eksportowanej funkcji.
// Nowy zapis bez bramki i bez wpisu na liście wyjątków wywala ten test. Bramkę uznajemy tylko
// za wywołanie w kodzie (komentarze są usuwane przed sprawdzeniem) wraz z importem w pliku.
const SRC_ROOT = join(process.cwd(), "src");
const APP_ROOT = join(SRC_ROOT, "app");

// Uzasadnienia: docs/data-isolation.md, sekcja o bramce regulaminu, i komentarz w terms-gate.ts.
// Wyjątek to plik i lista metod bez bramki: nowa metoda zapisu w takim pliku musi wołać bramkę.
const EXEMPT_ROUTES: Readonly<Record<string, readonly string[]>> = {
  "api/auth/code/request/route.ts": ["POST"],
  "api/auth/code/verify/route.ts": ["POST"],
  "api/auth/login/route.ts": ["POST"],
  "api/auth/logout/route.ts": ["POST"],
  "api/me/terms-acceptance/route.ts": ["POST"],
  "api/me/terms-decline/route.ts": ["POST"],
  "api/me/account/deletion/route.ts": ["POST"],
};

// Wyjątki akcji serwera: plik (względem `src`) i nazwy eksportów, które nie wołają bramki.
const EXEMPT_ACTIONS: Readonly<Record<string, readonly string[]>> = {
  // Motyw to ustawienie wyglądu bez danych osobowych; zapis jest dozwolony przed akceptacją.
  "app/shell/theme-actions.ts": ["setTheme"],
  // Czyści tylko ciasteczko z adresem w kroku logowania i nie dotyka danych konta.
  "app/login/actions.ts": ["changeLoginAddress"],
};

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const ROUTE_FILE = /^route\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
const SOURCE_FILE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;

const ROUTE_GATE_CALL = /\b(?:requireAcceptedTerms|withAcceptedTerms)\s*\(/;
const ROUTE_GATE_IMPORT = /^import\b[^;]*\b(?:requireAcceptedTerms|withAcceptedTerms)\b[^;]*;/m;
const ACTION_GATE_CALL = /\b(?:shellTermsAccepted|requireAcceptedTerms|withAcceptedTerms)\s*\(/;
const ACTION_GATE_IMPORT =
  /^import\b[^;]*\b(?:shellTermsAccepted|requireAcceptedTerms|withAcceptedTerms)\b[^;]*;/m;

/** Usuwa komentarze (liniowe i blokowe), zostawiając napisy; napis w cudzysłowie kończy się na końcu wiersza. */
export function stripComments(source: string): string {
  let out = "";
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") {
        index += 1;
      }
    } else if (char === "/" && next === "*") {
      const end = source.indexOf("*/", index + 2);

      index = end === -1 ? source.length : end + 2;
      out += " ";
    } else if (char === '"' || char === "'" || char === "`") {
      out += char;
      index += 1;

      while (index < source.length && source[index] !== char) {
        if (source[index] === "\n" && char !== "`") {
          break;
        }

        if (source[index] === "\\") {
          out += source[index];
          index += 1;
        }

        out += source[index] ?? "";
        index += 1;
      }

      if (source[index] === char) {
        out += char;
        index += 1;
      }
    } else {
      out += char;
      index += 1;
    }
  }

  return out;
}

type Binding = { exported: string; local: string; reexport: boolean };

function exportedBindings(code: string): Binding[] {
  const bindings: Binding[] = [];

  for (const match of code.matchAll(/^export\s+(?:async\s+)?function\s*\*?\s*(\w+)/gm)) {
    bindings.push({ exported: match[1], local: match[1], reexport: false });
  }

  for (const match of code.matchAll(/^export\s+(?:const|let|var)\s+(\w+)/gm)) {
    bindings.push({ exported: match[1], local: match[1], reexport: false });
  }

  for (const match of code.matchAll(/^export\s*\{([^}]*)\}(\s*from\s*["'][^"']+["'])?/gm)) {
    for (const part of match[1].split(",")) {
      const names = part.trim().split(/\s+as\s+/);
      const local = names[0]?.trim() ?? "";

      if (local !== "") {
        bindings.push({
          exported: (names[1] ?? names[0]).trim(),
          local,
          reexport: match[2] !== undefined,
        });
      }
    }
  }

  if (/^export\s*\*/m.test(code)) {
    bindings.push({ exported: "*", local: "*", reexport: true });
  }

  // Eksport domyślny nie ma stałej nazwy, więc nie da się go rzetelnie sprawdzić: liczy się jako błąd.
  if (/^export\s+default\b/m.test(code)) {
    bindings.push({ exported: "default", local: "default", reexport: true });
  }

  return bindings;
}

const TOP_LEVEL =
  /^(?:export\b|import\b|(?:async\s+)?function\b|const\b|let\b|var\b|class\b|type\b|interface\b)/gm;

/** Treść definicji o podanej nazwie, do następnej instrukcji w kolumnie 0; pusta, gdy brak definicji. */
function definitionBody(code: string, local: string): string {
  const definition = new RegExp(
    `^(?:export\\s+)?(?:(?:async\\s+)?function\\s*\\*?\\s*${local}\\b|(?:const|let|var)\\s+${local}\\b)`,
    "m",
  ).exec(code);

  if (definition === null) {
    return "";
  }

  const start = definition.index;
  const next = [...code.matchAll(TOP_LEVEL)].find((match) => (match.index ?? 0) > start);

  return code.slice(start, next?.index ?? code.length);
}

type Gate = { call: RegExp; imported: RegExp };

function ungatedExports(
  source: string,
  gate: Gate,
  include: (exported: string) => boolean,
  exempt: readonly string[] = [],
): string[] {
  const code = stripComments(source);
  const importsGate = gate.imported.test(code);

  return exportedBindings(code)
    .filter(({ exported }) => include(exported) && !exempt.includes(exported))
    .filter(({ local, reexport }) => {
      if (reexport) {
        return true;
      }

      return !(importsGate && gate.call.test(definitionBody(code, local)));
    })
    .map(({ exported }) => exported);
}

/** Procedury zapisu trasy (POST, PUT, PATCH, DELETE), które nie wołają bramki regulaminu (poza wymienionymi metodami). */
export function ungatedWriteHandlers(
  source: string,
  exemptMethods: readonly string[] = [],
): string[] {
  return ungatedExports(
    source,
    { call: ROUTE_GATE_CALL, imported: ROUTE_GATE_IMPORT },
    (name) => WRITE_METHODS.has(name) || name === "*",
    exemptMethods,
  );
}

/** Eksportowane akcje serwera, które nie wołają bramki regulaminu (poza jawnymi wyjątkami). */
export function ungatedServerActions(source: string, exempt: readonly string[] = []): string[] {
  const code = stripComments(source);

  if (!/["']use server["']/.test(code)) {
    return [];
  }

  const gate = { call: ACTION_GATE_CALL, imported: ACTION_GATE_IMPORT };

  // Dyrektywa wewnątrz funkcji (nie na początku pliku): cały plik jest jedną całością.
  if (!/^\s*["']use server["']/.test(code)) {
    return gate.imported.test(code) && gate.call.test(code) ? [] : ["(inline use server)"];
  }

  return ungatedExports(source, gate, () => true, exempt);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);

    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const posix = (path: string, root: string) => relative(root, path).split(sep).join("/");

describe("the terms gate on write routes", () => {
  const files = walk(APP_ROOT)
    .filter((path) => ROUTE_FILE.test(path.split(sep).pop() ?? ""))
    .map((path) => ({ path, key: posix(path, APP_ROOT) }));

  it("finds the route files", () => {
    expect(files.length).toBeGreaterThan(20);
  });

  for (const { path, key } of files) {
    it(`${key} calls the gate in every write handler`, () => {
      expect(
        ungatedWriteHandlers(readFileSync(path, "utf8"), EXEMPT_ROUTES[key] ?? []),
        key,
      ).toEqual([]);
    });
  }

  it("keeps the exemptions to routes and methods that exist", () => {
    const sources = new Map(files.map((file) => [file.key, readFileSync(file.path, "utf8")]));

    for (const [key, methods] of Object.entries(EXEMPT_ROUTES)) {
      const source = sources.get(key);

      expect(source, key).toBeDefined();

      for (const method of methods) {
        expect(source, `${key}: ${method}`).toMatch(
          new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b`),
        );
      }
    }
  });
});

describe("the terms gate on server actions", () => {
  const actionFiles = walk(SRC_ROOT)
    .filter((path) => SOURCE_FILE.test(path))
    .map((path) => ({ path, key: posix(path, SRC_ROOT), source: readFileSync(path, "utf8") }))
    .filter(({ source }) => /["']use server["']/.test(stripComments(source)));

  it("finds the server action files", () => {
    expect(actionFiles.length).toBeGreaterThanOrEqual(3);
  });

  for (const { key, source } of actionFiles) {
    it(`${key} calls the gate in every exported action`, () => {
      expect(ungatedServerActions(source, EXEMPT_ACTIONS[key] ?? []), key).toEqual([]);
    });
  }

  it("keeps the exemptions to actions that exist", () => {
    const sources = new Map(actionFiles.map((file) => [file.key, file.source]));

    for (const [key, names] of Object.entries(EXEMPT_ACTIONS)) {
      const source = sources.get(key);

      expect(source, key).toBeDefined();

      for (const name of names) {
        expect(source, `${key}: ${name}`).toMatch(
          new RegExp(`export\\s+(?:async\\s+)?function\\s+${name}\\b`),
        );
      }
    }
  });
});

describe("the guard detects every way of writing a handler (in-memory sources)", () => {
  const IMPORT = 'import { requireAcceptedTerms, withAcceptedTerms } from "@/gate";\n';

  it("flags an async function export without the gate", () => {
    expect(ungatedWriteHandlers("export async function POST() {\n  return ok();\n}\n")).toEqual([
      "POST",
    ]);
  });

  it("flags a function export without async", () => {
    expect(ungatedWriteHandlers("export function DELETE() {\n  return ok();\n}\n")).toEqual([
      "DELETE",
    ]);
  });

  it("flags const, let and var exports", () => {
    expect(ungatedWriteHandlers("export const POST = async () => ok();\n")).toEqual(["POST"]);
    expect(ungatedWriteHandlers("export let PUT = async () => ok();\n")).toEqual(["PUT"]);
    expect(ungatedWriteHandlers("export var PATCH = async () => ok();\n")).toEqual(["PATCH"]);
  });

  it("flags a re-export and an aliased export list", () => {
    expect(ungatedWriteHandlers('export { POST } from "./other";\n')).toEqual(["POST"]);
    expect(ungatedWriteHandlers('export { handler as PATCH, GET } from "./other";\n')).toEqual([
      "PATCH",
    ]);
    expect(ungatedWriteHandlers("async function save() {}\nexport { save as PUT };\n")).toEqual([
      "PUT",
    ]);
    expect(ungatedWriteHandlers('export * from "./other";\n')).toEqual(["*"]);
  });

  it("treats a gate that only appears in a comment as missing", () => {
    expect(
      ungatedWriteHandlers(
        `${IMPORT}// requireAcceptedTerms(request)\nexport async function POST() {\n  /* withAcceptedTerms(request, run) */\n  return ok();\n}\n`,
      ),
    ).toEqual(["POST"]);
  });

  it("treats a gate that is called but not imported as missing", () => {
    expect(
      ungatedWriteHandlers(
        "export async function POST(r) {\n  await requireAcceptedTerms(r);\n}\n",
      ),
    ).toEqual(["POST"]);
  });

  it("does not let the gate in another handler excuse a write handler", () => {
    expect(
      ungatedWriteHandlers(
        `${IMPORT}export async function POST() {\n  return ok();\n}\n\nexport async function GET(r) {\n  return requireAcceptedTerms(r);\n}\n`,
      ),
    ).toEqual(["POST"]);
  });

  it("accepts handlers that call the gate", () => {
    expect(
      ungatedWriteHandlers(
        `${IMPORT}export async function POST(r) {\n  const denied = await requireAcceptedTerms(r);\n  return denied ?? ok();\n}\n\nexport const DELETE = (r) => withAcceptedTerms(r, () => ok());\n`,
      ),
    ).toEqual([]);
  });

  it("exempts only the listed methods of an exempt route file", () => {
    const source = "export async function POST() {}\nexport async function DELETE() {}\n";

    expect(ungatedWriteHandlers(source, ["POST"])).toEqual(["DELETE"]);
    expect(ungatedWriteHandlers(source, ["POST", "DELETE"])).toEqual([]);
  });

  it("flags a default export in a server action file", () => {
    expect(
      ungatedServerActions(
        '"use server";\n\nexport default async function save() {\n  return 1;\n}\n',
      ),
    ).toEqual(["default"]);
    expect(
      ungatedServerActions(
        `"use server";\n${'import { shellTermsAccepted } from "@/app/shell/terms-state";\n'}\nexport default async function save() {\n  await shellTermsAccepted();\n}\n`,
      ),
    ).toEqual(["default"]);
  });

  it("ignores read handlers and type exports", () => {
    expect(
      ungatedWriteHandlers("export async function GET() {}\nexport type { POST } from './t';\n"),
    ).toEqual([]);
  });

  it("recognises every route file extension", () => {
    for (const name of ["route.ts", "route.tsx", "route.js", "route.jsx", "route.mjs"]) {
      expect(ROUTE_FILE.test(name), name).toBe(true);
    }

    expect(ROUTE_FILE.test("route.test.ts")).toBe(false);
  });

  const ACTION_IMPORT = 'import { shellTermsAccepted } from "@/app/shell/terms-state";\n';

  it("flags an exported server action without the gate", () => {
    expect(
      ungatedServerActions('"use server";\n\nexport async function save() {\n  return 1;\n}\n'),
    ).toEqual(["save"]);
    expect(ungatedServerActions('"use server";\n\nexport const save = async () => 1;\n')).toEqual([
      "save",
    ]);
  });

  it("accepts a server action that calls the gate and skips explicit exemptions", () => {
    expect(
      ungatedServerActions(
        `"use server";\n${ACTION_IMPORT}\nexport async function save() {\n  if (!(await shellTermsAccepted())) {\n    return;\n  }\n}\n`,
      ),
    ).toEqual([]);
    expect(
      ungatedServerActions('"use server";\n\nexport async function setTheme() {}\n', ["setTheme"]),
    ).toEqual([]);
  });

  it("flags an inline server action without the gate and ignores files without the directive", () => {
    expect(
      ungatedServerActions(
        "export function Form() {\n  async function save() {\n    'use server';\n  }\n}\n",
      ),
    ).toEqual(["(inline use server)"]);
    expect(ungatedServerActions("export async function save() {}\n")).toEqual([]);
  });

  it("does not take a directive written in a comment for a server action file", () => {
    expect(ungatedServerActions('// "use server"\nexport async function save() {}\n')).toEqual([]);
  });
});
