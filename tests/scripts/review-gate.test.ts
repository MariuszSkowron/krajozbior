import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { beforeAll, describe, expect, it, vi } from "vitest";

import { parseReport } from "../../scripts/lib/review-gate.mjs";
import { minimumLevel, onlyVersionDiffers } from "../../scripts/lib/review-level.mjs";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const changed = (path: string, deletions = 1) => ({ path, deletions });

describe("minimumLevel", () => {
  it.each([
    ["src/features/identity/domain/roles.ts", "logowanie i uprawnienia"],
    ["src/proxy.ts", "logowanie i uprawnienia"],
    ["src/app/api/me/route.ts", "trasy API i akcje serwera"],
    ["src/app/shell/theme-actions.ts", "trasy API i akcje serwera"],
    ["src/app/curator/reports/actions.ts", "trasy API i akcje serwera"],
    ["src/lib/db/migrations/Migration1.ts", "baza danych"],
    ["src/features/visits/ui/button.tsx", "dane prywatne"],
    ["src/features/album/infrastructure/album.ts", "dane prywatne"],
    ["src/lib/security-headers.ts", "konfiguracja bezpieczeństwa"],
    ["package-lock.json", "zależności"],
    ["deploy/compose.yaml", "wdrożenie i skrypty"],
    ["scripts/review-status.ps1", "wdrożenie i skrypty"],
    [".github/workflows/ci.yml", "CI i ustawienia GitHub"],
    [".claude/settings.json", "ustawienia agentów"],
    ["AGENTS.md", "ustawienia agentów"],
    ["tests/integration/album-access.test.ts", "osłabienie testów dostępu"],
    [".github/CODEOWNERS", "zmiana właścicieli plików"],
  ])("needs level A for %s", (path, reason) => {
    expect(minimumLevel([changed("src/app/about/page.tsx"), changed(path)])).toEqual({
      level: "A",
      reasons: [reason],
    });
  });

  it("needs level B for a screen, a private module's screen and a test", () => {
    for (const path of [
      "src/app/about/page.tsx",
      "src/features/cards/ui/card.tsx",
      "src/features/catalog/domain/search.ts",
      "e2e/about.spec.ts",
    ]) {
      expect(minimumLevel([changed(path)]), path).toEqual({ level: "B", reasons: [] });
    }
  });

  it("needs level C only when every file is a document", () => {
    expect(minimumLevel([changed("docs/testing.md"), changed("CHANGELOG.md")]).level).toBe("C");
    expect(minimumLevel([changed("docs/testing.md"), changed("src/app/a.tsx")]).level).toBe("B");
  });

  it("does not raise the level for a new line in a file that protects", () => {
    expect(
      minimumLevel([
        changed("src/app/about/page.tsx"),
        changed(".github/CODEOWNERS", 0),
        changed("tests/integration/new-access.test.ts", 0),
      ]).level,
    ).toBe("B");
  });

  it("does not count the version number of a release", () => {
    expect(
      minimumLevel([
        { path: "package.json", deletions: 1, versionOnly: true },
        { path: "package-lock.json", deletions: 2, versionOnly: true },
        changed("CHANGELOG.md"),
      ]).level,
    ).toBe("C");
  });

  // A new module fails here until somebody decides whether it holds private data: then it goes to
  // SENSITIVE in review-level.mjs, otherwise to this list.
  it("knows every module of the application", () => {
    const withoutPrivateData = [
      ...["catalog", "events", "legal", "media", "news", "photos", "welcome"],
    ];
    const levelB = readdirSync("src/features").filter(
      (name) =>
        minimumLevel([changed(`src/features/${name}/infrastructure/repository.ts`)]).level !== "A",
    );

    expect(levelB.sort()).toEqual(withoutPrivateData);
  });

  it("does not call an empty list a change without risk", () => {
    expect(minimumLevel([]).level).toBe("B");
  });
});

describe("onlyVersionDiffers", () => {
  const lock = (version: string, dependency = "1.0.0") =>
    JSON.stringify({
      version,
      packages: { "": { version }, "node_modules/zod": { version: dependency } },
    });

  it("tells a release from a change of a dependency", () => {
    expect(onlyVersionDiffers(lock("1.4.0"), lock("1.4.1"))).toBe(true);
    expect(onlyVersionDiffers(lock("1.4.0"), lock("1.4.1", "1.0.1"))).toBe(false);
    expect(onlyVersionDiffers("{", lock("1.4.1"))).toBe(false);
  });
});

const block = (pr: number, sha: string, level: string, scopes: string, verdict = "APPROVE") =>
  `PR: #${pr}\nCommit: ${sha}\nPoziom: ${level}\nZakres: ${scopes}\nWerdykt: ${verdict}\n`;

describe("parseReport", () => {
  it("reads every block of a file, also with Windows line ends", () => {
    const [one, two] = ["a".repeat(40), "b".repeat(40)];
    const text = `${block(7, one, "A", "kod, bezpieczeństwo")}\n# Raport\n\n${block(7, two, "B", "kod", "REQUEST_CHANGES")}`;
    const expected = [
      { pr: 7, sha: one, level: "A", scopes: ["kod", "bezpieczeństwo"], approved: true },
      { pr: 7, sha: two, level: "B", scopes: ["kod"], approved: false },
    ];

    expect(parseReport(text)).toEqual(expected);
    expect(parseReport(text.replaceAll("\n", "\r\n"))).toEqual(expected);
  });

  it("ignores an incomplete block and a shortened commit", () => {
    expect(parseReport(`PR: #7\nCommit: ${"a".repeat(40)}\nWerdykt: APPROVE\n`)).toEqual([]);
    expect(parseReport(block(7, "a".repeat(8), "A", "kod"))).toEqual([]);
  });
});

// A real repository in a temporary folder: main, a branch with a review, then new commits.
describe("review-gate.mjs", () => {
  const script = resolve("scripts/lib/review-gate.mjs");
  let repo: string;
  let docs: string;
  const commits: Record<string, string> = {};

  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        ...["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"],
        ...["-c", "core.autocrlf=false", ...args],
      ],
      { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    ).trim();

  function commit(name: string, files: Record<string, string>) {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, file)), { recursive: true });
      writeFileSync(join(repo, file), text);
    }
    git("add", "-A");
    git("commit", "-q", "-m", name);
    commits[name] = git("rev-parse", "HEAD");
  }

  let reports = 0;
  const report = (directory: string, text: string) => {
    mkdirSync(join(docs, directory), { recursive: true });
    writeFileSync(join(docs, directory, `raport-${(reports += 1)}.md`), text);
  };

  function gate(pr: number, name: string, ...args: string[]) {
    const result = spawnSync(
      process.execPath,
      [
        ...[script, "--pr", String(pr), "--sha", commits[name] ?? "", "--docs", docs],
        ...["--base", "main", "--no-fetch", ...args],
      ],
      { cwd: repo, encoding: "utf8" },
    );

    return { code: result.status, out: result.stdout, err: result.stderr };
  }

  beforeAll(() => {
    const root = mkdtempSync(join(tmpdir(), "krajozbior-gate-"));

    repo = join(root, "app");
    docs = join(root, "app-docs");
    mkdirSync(repo);
    mkdirSync(docs);
    git("init", "-q", "-b", "main");
    commit("start", { "README.md": "start\n", "src/app/page.tsx": "1\n", "src/proxy.ts": "1\n" });

    git("switch", "-q", "-c", "sensitive");
    commit("reviewed", { "src/proxy.ts": "2\n" });
    git("switch", "-q", "main");
    commit("main moves", { "src/app/other.tsx": "1\n" });
    git("switch", "-q", "sensitive");
    git("merge", "-q", "--no-edit", "main");
    commits.merged = git("rev-parse", "HEAD");
    commit("after review", { "src/proxy.ts": "3\n" });

    git("switch", "-q", "-c", "screen", "main");
    commit("screen", { "src/app/page.tsx": "2\n" });
    git("switch", "-q", "-c", "document", "main");
    commit("document", { "README.md": "changed\n" });

    report(".ai/security", block(1, commits.reviewed!, "A", "bezpieczeństwo"));
    report(".ai/qa", block(1, commits.reviewed!, "A", "kod"));
  });

  it("accepts a commit with both reports of level A", () => {
    expect(gate(1, "reviewed")).toMatchObject({
      code: 0,
      out: expect.stringContaining("level=A") as string,
    });
  });

  it("refuses a commit without a report", () => {
    const { code, err } = gate(2, "reviewed");

    expect(code).toBe(1);
    expect(err).toContain("agent-review: brak raportu (kod)");
    expect(err).toContain("security-review: brak raportu (bezpieczeństwo)");
  });

  it("refuses a level lower than the counted one", () => {
    const { code, err } = gate(1, "reviewed", "--level", "B");

    expect(code).toBe(1);
    expect(err).toContain("poziom B jest za niski: A (logowanie i uprawnienia)");
  });

  it("carries the review over a clean merge of main, only when asked", () => {
    expect(gate(1, "merged").code).toBe(1);
    expect(gate(1, "merged", "--carry-over").code).toBe(0);
  });

  it("does not carry the review over a new commit with code", () => {
    expect(gate(1, "after review", "--carry-over").code).toBe(1);
  });

  it("refuses a review of a lower level than needed", () => {
    report(".ai/qa", block(3, commits.screen!, "B", "kod, bezpieczeństwo"));

    expect(gate(3, "screen").code).toBe(0);
    // The orchestrator raised the level, so the report of level B is no longer enough.
    expect(gate(3, "screen", "--level", "A").err).toContain("ma za niski poziom, potrzebny A");
  });

  it("refuses when any report of the commit asks for changes", () => {
    report(".ai/qa", block(4, commits.screen!, "B", "kod, bezpieczeństwo"));
    report(".ai/qa", block(4, commits.screen!, "B", "kod", "REQUEST_CHANGES"));

    expect(gate(4, "screen").err).toContain("werdykt REQUEST_CHANGES");
    expect(gate(4, "screen", "--only", "security-review").code).toBe(0);
  });

  it("needs no report for documents alone", () => {
    expect(gate(5, "document")).toMatchObject({ code: 0, out: "level=C\n" });
  });

  it("refuses when the documentation repository is missing", () => {
    expect(gate(1, "reviewed", "--docs", join(docs, "missing")).err).toContain("brak folderu");
  });
});
