import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Każdy test uruchamia osobny proces PowerShell (1-3 s, przy obciążonym komputerze kilka razy
// dłużej), więc domyślne 5 s nie wystarcza. Limit dotyczy tylko tego pliku.
vi.setConfig({ testTimeout: 30_000 });

// scripts/review-status.ps1: only the dry run is exercised, so nothing talks to
// GitHub and no token is needed.
const script = "scripts/review-status.ps1";
const shell = ["powershell", "pwsh"].find(
  (name) => spawnSync(name, ["-NoProfile", "-Command", "exit 0"]).status === 0,
);

function run(args: string[]) {
  const result = spawnSync(
    shell!,
    ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, ...args],
    { encoding: "utf8" },
  );
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
}

describe("review-status.ps1 source", () => {
  const source = readFileSync(script, "utf8");

  it("keeps the file ASCII so Windows PowerShell 5.1 reads it correctly", () => {
    expect(/^[\x00-\x7f]*$/.test(source)).toBe(true);
  });

  it("never reads or prints the token", () => {
    expect(source).not.toMatch(/auth token|auth status|git credential/);
  });
});

// The real script in a temporary copy, with a stand-in for `gh` (it writes its arguments to a file)
// and for the gate (its own answers are tested in review-gate.test.ts).
describe.skipIf(!shell)("review-status.ps1 and the gate", () => {
  const sha = "a".repeat(40);
  let directory: string;

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "krajozbior-status-"));
    for (const name of ["scripts/lib", ".github", "bin"]) {
      mkdirSync(join(directory, name), { recursive: true });
    }
    cpSync(script, join(directory, "scripts/review-status.ps1"));
    cpSync(".github/bot.json", join(directory, ".github/bot.json"));
    writeFileSync(
      join(directory, "bin/gh.mjs"),
      `import { appendFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "pr") console.log("${sha}");
else { appendFileSync(process.env.GH_CALLS, JSON.stringify(args) + "\\n"); console.log("success"); }
`,
    );
    writeFileSync(join(directory, "bin/gh.cmd"), '@node "%~dp0gh.mjs" %*\r\n');
    writeFileSync(
      join(directory, "bin/gh"),
      '#!/bin/sh\nexec node "$(dirname "$0")/gh.mjs" "$@"\n',
      {
        mode: 0o755,
      },
    );
  });

  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  let runs = 0;

  function status(gate: string, ...args: string[]) {
    const file = join(directory, `calls-${(runs += 1)}.txt`);

    writeFileSync(join(directory, "scripts/lib/review-gate.mjs"), gate);
    const result = spawnSync(
      shell!,
      [
        ...["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"],
        ...[join(directory, "scripts/review-status.ps1"), "-SkipToken", ...args],
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${join(directory, "bin")}${delimiter}${process.env.PATH ?? ""}`,
          GH_CALLS: file,
        },
      },
    );
    const calls = existsSync(file)
      ? readFileSync(file, "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line) as string[])
      : [];

    return { code: result.status, calls };
  }

  it("sets no status when the gate refuses", () => {
    const refusal = 'console.log("level=A"); console.error("ODMOWA: x"); process.exitCode = 1;';

    expect(status(refusal, "-Pr", "41")).toEqual({ code: 1, calls: [] });
  });

  it("sets no status when the gate answers something else", () => {
    expect(status('console.log("ok");', "-Pr", "41")).toEqual({ code: 1, calls: [] });
  });

  it("sets both statuses, with the level, when the gate agrees", () => {
    const { code, calls } = status('console.log("level=A");', "-Pr", "41");

    expect(code).toBe(0);
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      expect(call).toContain(`repos/MariuszSkowron/krajozbior/statuses/${sha}`);
      expect(call.find((part) => part.startsWith("description="))).toMatch(/ \(poziom A\)$/);
    }
  });

  it("passes its options on to the gate", () => {
    const echo =
      'import { writeFileSync } from "node:fs"; writeFileSync(process.env.GH_CALLS + ".gate", process.argv.slice(2).join(" ")); console.log("level=A");';

    status(echo, "-Pr", "41", "-CarryOver", "-Level", "a", "-Only", "agent-review");
    expect(readFileSync(join(directory, `calls-${runs}.txt.gate`), "utf8")).toBe(
      `--pr 41 --sha ${sha} --level A --only agent-review --carry-over`,
    );
  });

  it("does not ask the gate for a negative status", () => {
    const { code, calls } = status("process.exitCode = 1;", "-Pr", "41", "-State", "failure");

    expect(code).toBe(0);
    expect(calls).toHaveLength(2);
  });
});

describe.skipIf(!shell)("review-status.ps1 dry run", () => {
  it("builds the gh api call for both statuses without calling GitHub", () => {
    const { code, out } = run(["-Pr", "41", "-DryRun"]);
    expect(code).toBe(0);
    expect(out).toContain("PR #41 -> <SHA>");
    expect(out).toContain("repos/MariuszSkowron/krajozbior/statuses/<SHA>");
    expect(out).toContain("state=success");
    expect(out).toContain("context=agent-review");
    expect(out).toContain("context=security-review");
  });

  it("limits to one status and supports failure", () => {
    const { code, out } = run([
      "-Pr",
      "41",
      "-Only",
      "security-review",
      "-State",
      "failure",
      "-DryRun",
    ]);
    expect(code).toBe(0);
    expect(out).toContain("state=failure");
    expect(out).toContain("context=security-review");
    expect(out).not.toContain("context=agent-review");
  });

  it("appends the carry-over note", () => {
    const { out } = run(["-Pr", "41", "-CarryOver", "-DryRun"]);
    expect(out).toContain("przeniesione po aktualizacji z main");
  });

  it("handles several PRs", () => {
    const { out } = run(["-Pr", "38,40", "-DryRun"]);
    expect(out).toContain("PR #38");
    expect(out).toContain("PR #40");
  });

  // Each case starts a separate PowerShell process (about 1 s on CI), so each gets its own test
  // and a generous timeout. Only the refusal (non-zero exit code) is checked, not the message,
  // which differs between Windows PowerShell 5.1 and pwsh.
  it.each([
    ["number zero", ["-Pr", "0", "-DryRun"]],
    ["non-numeric PR", ["-Pr", "abc", "-DryRun"]],
    ["unknown state", ["-Pr", "41", "-State", "pending", "-DryRun"]],
    ["unknown status name", ["-Pr", "41", "-Only", "other", "-DryRun"]],
    ["carry-over with failure", ["-Pr", "41", "-CarryOver", "-State", "failure", "-DryRun"]],
    ["missing PR", ["-DryRun"]],
  ])(
    "refuses bad parameters: %s",
    (_name, args) => {
      expect(run(args as string[]).code).not.toBe(0);
    },
    30_000,
  );
});
