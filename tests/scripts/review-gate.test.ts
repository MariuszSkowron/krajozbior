import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { parseReport } from "../../scripts/lib/review-gate.mjs";
import {
  minimumLevel,
  onlyAddsOwners,
  onlyVersionDiffers,
} from "../../scripts/lib/review-level.mjs";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

const changed = (path: string) => ({ path });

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
    ["src/app/request-organizations.ts", "logowanie i uprawnienia"],
    ["src/app/curator/curator-session.ts", "logowanie i uprawnienia"],
    ["src/app/media/[[...parts]]/route.ts", "trasy API i akcje serwera"],
    ["src/features/photos/http/photo-http.ts", "trasy API i akcje serwera"],
    ["src/features/catalog/application/curator-places.ts", "zapisy kuratora i operatora"],
    ["src/features/events/infrastructure/revoke.ts", "zapisy kuratora i operatora"],
    ["vitest.integration.config.mts", "ustawienia testów i kontroli"],
    [".gitleaksignore", "ustawienia testów i kontroli"],
    ["docs/agent-workflow.md", "zasady bezpieczeństwa i wdrożenia"],
    ["SDLC.md", "zasady bezpieczeństwa i wdrożenia"],
    ["tests/integration/album-access.test.ts", "testy dostępu i zabezpieczeń"],
    ["tests/scripts/block-env-read-hook.test.ts", "testy dostępu i zabezpieczeń"],
    [".github/CODEOWNERS", "właściciele plików"],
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

  it("does not raise the level for a new test and a new path of the owner", () => {
    const harmless = [
      { path: "tests/integration/new-access.test.ts", added: true },
      {
        path: ".github/CODEOWNERS",
        texts: ["* @owner\n", "* @owner\n/src/new/ @owner\n"] as [string, string],
      },
    ];

    expect(minimumLevel([changed("src/app/about/page.tsx"), ...harmless]).level).toBe("B");
    // A new test is code: somebody has to read it.
    expect(minimumLevel(harmless).level).toBe("B");
  });

  it("does not count the version number of a release", () => {
    const texts: [string, string] = ['{"version":"1.4.0"}', '{"version":"1.4.1"}'];

    expect(
      minimumLevel([
        { path: "package.json", texts },
        { path: "package-lock.json", texts },
        changed("CHANGELOG.md"),
      ]).level,
    ).toBe("C");
  });

  // A new module fails here until somebody decides whether it holds private data or writes for a
  // curator: then it goes to SENSITIVE in review-level.mjs, otherwise to this list.
  it("knows every module of the application", () => {
    const ordinary = ["legal", "media", "news", "photos", "welcome"];
    const levelB = readdirSync("src/features").filter(
      (name) =>
        minimumLevel([changed(`src/features/${name}/infrastructure/repository.ts`)]).level !== "A",
    );

    expect(levelB.sort()).toEqual(ordinary);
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

describe("onlyAddsOwners", () => {
  const before = "# Owners\n* @owner\n/src/a/ @owner\n";

  it.each([
    ["nothing changed", before, true],
    [
      "a comment and a path",
      `# Owners\n* @owner\n# New\n/src/b/ @owner # why\n/src/a/ @owner\n`,
      true,
    ],
    ["a path without an owner", `${before}/src/a/secret.ts\n`, false],
    ["a path of somebody else", `${before}/src/b/ @other\n`, false],
    ["a removed path", "# Owners\n* @owner\n", false],
    ["a changed path", "# Owners\n* @owner\n/src/b/ @owner\n", false],
    ["an owner moved into a comment", `${before}/src/b/ # @owner\n`, false],
  ])("%s", (_name, after, expected) => {
    expect(onlyAddsOwners(before, after)).toBe(expected);
    expect(onlyAddsOwners(before, after.replaceAll("\n", "\r\n"))).toBe(expected);
  });
});

const block = (pr: number, sha: string, level: string, scopes: string, verdict = "APPROVE") =>
  `PR: #${pr}\nCommit: ${sha}\nPoziom: ${level}\nZakres: ${scopes}\nWerdykt: ${verdict}\n`;

describe("parseReport", () => {
  it("reads every block of a file, also with Windows line ends", () => {
    const [one, two] = ["a".repeat(40), "b".repeat(40)];
    const text = `${block(7, one, "A", "kod, bezpieczeństwo")}\n# Raport\n\n${block(7, two, "B", "kod", "REQUEST_CHANGES")}`;
    const file = "raport.md";
    const expected = {
      reports: [
        { pr: 7, sha: one, level: "A", scopes: ["kod", "bezpieczeństwo"], approved: true, file },
        { pr: 7, sha: two, level: "B", scopes: ["kod"], approved: false, file },
      ],
      unreadable: [],
    };

    expect(parseReport(text, file)).toEqual(expected);
    expect(parseReport(`\uFEFF${text.replaceAll("\n", "\r\n")}`, file)).toEqual(expected);
  });

  const sha = "a".repeat(40);

  it.each([
    ["a shortened commit", block(7, "a".repeat(8), "A", "kod")],
    ["a missing line", `PR: #7\nCommit: ${sha}\nWerdykt: REQUEST_CHANGES\n`],
    ["bold names", block(7, sha, "A", "kod").replaceAll(/^(\w+):/gm, "**$1:**")],
    ["a note after the verdict", block(7, sha, "A", "kod", "REQUEST_CHANGES (dwie uwagi)")],
    ["a capital letter in the scope", block(7, sha, "A", "Kod")],
    ["an empty line inside", block(7, sha, "A", "kod").replace("\nPoziom", "\n\nPoziom")],
    ["one correct block and one wrong", block(7, sha, "A", "kod") + block(7, sha, "D", "kod")],
  ])("reports a header it cannot read: %s", (_name, text) => {
    expect(parseReport(text).unreadable).toEqual([7]);
  });

  it("does not take an example in a code fence or a mention in a sentence for a report", () => {
    const text = `Zmiana z PR #7.\n\n\`\`\`text\n${block(7, sha, "A", "kod")}\`\`\`\n`;

    expect(parseReport(text)).toEqual({ reports: [], unreadable: [] });
  });
});

// A real repository in a temporary folder: main, a branch with a review, then new commits.
describe("review-gate.mjs", () => {
  const script = resolve("scripts/lib/review-gate.mjs");
  let root: string;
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
    root = mkdtempSync(join(tmpdir(), "krajozbior-gate-"));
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

    // The same new line, first in one function and then in the other: the patch looks alike.
    const twoFunctions = (first: string, second: string) =>
      `function a() {\n  start();\n${first}  end();\n}\n\nfunction b() {\n  start();\n${second}  end();\n}\n`;

    git("switch", "-q", "main");
    commit("two functions", { "src/proxy.ts": twoFunctions("", "") });
    git("switch", "-q", "-c", "moved", "main");
    commit("guard in a", { "src/proxy.ts": twoFunctions("  guard();\n", "") });
    commit("guard in b", { "src/proxy.ts": twoFunctions("", "  guard();\n") });

    // A conflict with main, solved by hand.
    git("switch", "-q", "-c", "conflict", "main");
    commit("mine", { "src/app/page.tsx": "mine\n" });
    git("switch", "-q", "main");
    commit("theirs", { "src/app/page.tsx": "theirs\n" });
    git("switch", "-q", "conflict");
    spawnSync("git", ["merge", "-q", "main"], { cwd: repo });
    commit("solved", { "src/app/page.tsx": "solved by hand\n" });

    git("switch", "-q", "-c", "screen", "main");
    commit("screen", { "src/app/page.tsx": "2\n" });
    git("switch", "-q", "-c", "document", "main");
    commit("document", { "README.md": "changed\n" });

    report(".ai/security", block(1, commits.reviewed!, "A", "bezpieczeństwo"));
    report(".ai/qa", block(1, commits.reviewed!, "A", "kod"));
  });

  afterAll(() => rmSync(root, { recursive: true, force: true }));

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

  it("does not carry the review over a line moved to another function", () => {
    report(".ai/security", block(6, commits["guard in a"]!, "A", "bezpieczeństwo"));
    report(".ai/qa", block(6, commits["guard in a"]!, "A", "kod"));

    expect(gate(6, "guard in a").code).toBe(0);
    expect(gate(6, "guard in b", "--carry-over").code).toBe(1);
  });

  it("does not carry the review over a conflict solved by hand", () => {
    report(".ai/qa", block(7, commits.mine!, "B", "kod, bezpieczeństwo"));

    expect(gate(7, "mine").code).toBe(0);
    expect(gate(7, "solved", "--carry-over").code).toBe(1);
  });

  it("needs two separate reports for level A, then one for the fixes", () => {
    report(".ai/security", block(8, commits.reviewed!, "A", "kod, bezpieczeństwo"));
    expect(gate(8, "reviewed").err).toContain("poziom A wymaga dwóch osobnych raportów");

    // Two reviews of the first commit (here both negative), then one check of the fixes.
    report(".ai/security", block(9, commits.reviewed!, "A", "bezpieczeństwo", "REQUEST_CHANGES"));
    report(".ai/qa", block(9, commits.reviewed!, "A", "kod", "REQUEST_CHANGES"));
    report(".ai/security", block(9, commits["after review"]!, "A", "kod, bezpieczeństwo"));
    expect(gate(9, "after review").code).toBe(0);
    expect(gate(9, "reviewed").code).toBe(1);
  });

  it("refuses and names the file when a header cannot be read", () => {
    report(".ai/qa", block(10, commits.screen!, "B", "kod, bezpieczeństwo"));
    report(".ai/qa", block(10, commits.screen!, "B", "kod", "REQUEST_CHANGES (dwie uwagi)"));

    expect(gate(10, "screen").err).toContain(
      `raport .ai/qa/raport-${reports}.md wskazuje PR #10, ale jego nagłówek`,
    );
  });

  it("refuses to run from a copy with changed scripts", () => {
    mkdirSync(join(repo, "scripts/lib"), { recursive: true });
    writeFileSync(join(repo, "scripts/lib/review-level.mjs"), "changed\n");

    try {
      expect(gate(1, "reviewed").err).toContain("niezapisane zmiany");
    } finally {
      rmSync(join(repo, "scripts"), { recursive: true });
    }
  });

  it("refuses to run from a copy older than main", () => {
    git("switch", "-q", "-c", "newer-scripts", "main");
    commit("newer scripts", { "scripts/lib/review-level.mjs": "new rules\n" });
    git("switch", "-q", "document");

    expect(gate(1, "reviewed", "--base", "newer-scripts").err).toContain("starszą wersję");
    expect(gate(1, "reviewed").code).toBe(0);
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

  it("lets a negative report stop also a change of documents", () => {
    report(".ai/qa", block(11, commits.document!, "C", "kod", "REQUEST_CHANGES"));

    expect(gate(11, "document").err).toContain("werdykt REQUEST_CHANGES");
  });

  it("refuses when the documentation repository is missing", () => {
    expect(gate(1, "reviewed", "--docs", join(docs, "missing")).err).toContain("brak folderu");
  });
});
