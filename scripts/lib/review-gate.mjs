#!/usr/bin/env node
// Decides whether scripts/review-status.ps1 may set the review statuses to `success`:
//   1. counts the lowest review level of the pull request (review-level.mjs),
//   2. looks for the reports of the reviewers in the documentation repository next to this one,
//   3. refuses when a report is missing, is about another commit, has a lower level or is negative.
// It protects against a mistake (a status without a review), not against a malicious agent: the
// same bot writes the reports. That boundary is the approval of the owner (docs/agent-workflow.md).
//
// A report counts when it contains this block, on lines that follow each other:
//   PR: #244
//   Commit: <40 hex digits>
//   Poziom: A
//   Zakres: kod, bezpieczeństwo
//   Werdykt: APPROVE
// A file may hold several blocks (a review and its later supplement).
//
// Usage: node scripts/lib/review-gate.mjs --pr <n> --sha <40 hex> [--level A|B|C] [--carry-over]
//        [--only agent-review|security-review] [--docs <dir>] [--base <ref>] [--no-fetch]
// Prints `level=<A|B|C>` and the reasons (exit 0) or the refusals on stderr (exit 1).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { isEnough, LEVELS, minimumLevel, onlyVersionDiffers } from "./review-level.mjs";

const REPORT_DIRECTORIES = [".ai/security", ".ai/qa"];
const SCOPES = { "agent-review": "kod", "security-review": "bezpieczeństwo" };
const BLOCK =
  /^PR: #(\d+)[ \t]*\r?\nCommit: ([0-9a-f]{40})[ \t]*\r?\nPoziom: ([ABC])[ \t]*\r?\nZakres: ([^\r\n]+)\r?\nWerdykt: (APPROVE|REQUEST_CHANGES)[ \t]*$/gmu;

/** @returns {{ pr: number, sha: string, level: string, scopes: string[], approved: boolean }[]} */
export function parseReport(text) {
  return [...text.matchAll(BLOCK)].map(([, pr, sha, level, scopes, verdict]) => ({
    pr: Number(pr),
    sha,
    level,
    scopes: scopes.split(",").map((scope) => scope.trim()),
    approved: verdict === "APPROVE",
  }));
}

/**
 * The reasons to refuse, empty when the reports are enough.
 * @param {{ pr: number, level: string, statuses: string[], accepted: ReadonlySet<string>,
 *   reports: ReturnType<typeof parseReport> }} input accepted: commits whose review still holds
 */
export function refusals({ pr, level, statuses, accepted, reports }) {
  if (level === "C") return [];

  const current = reports.filter((report) => report.pr === pr && accepted.has(report.sha));

  return statuses.flatMap((status) => {
    const scope = SCOPES[status];
    const matching = current.filter((report) => report.scopes.includes(scope));

    if (matching.some((report) => !report.approved)) {
      return [`${status}: raport (${scope}) dla tego commita ma werdykt REQUEST_CHANGES`];
    }
    if (matching.some((report) => isEnough(report.level, level))) return [];

    return [
      matching.length > 0
        ? `${status}: raport (${scope}) ma za niski poziom, potrzebny ${level}`
        : `${status}: brak raportu (${scope}) dla tego commita`,
    ];
  });
}

function repository(cwd) {
  const git = (args, options = {}) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...options });

  return {
    fetch: () => git(["fetch", "--quiet", "origin"]),
    root: () =>
      path.dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim()),
    mergeBase: (base, sha) => git(["merge-base", base, sha]).trim(),
    show: (ref, file) => git(["show", `${ref}:${file}`]),
    has(sha) {
      try {
        git(["cat-file", "-e", `${sha}^{commit}`], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    },
    isAncestor(older, newer) {
      try {
        git(["merge-base", "--is-ancestor", older, newer], { stdio: "ignore" });
        return true;
      } catch {
        return false;
      }
    },
    numstat: (from, to) => git(["diff", "--numstat", "--no-renames", "-z", from, to]),
    // What the branch adds to main, without the line numbers, so a clean merge of main keeps it.
    contribution(from, to) {
      const input = git(["diff", "--no-ext-diff", "--no-textconv", "--binary", from, to]);

      return input === ""
        ? ""
        : git(["patch-id", "--verbatim"], { input, stdio: ["pipe", "pipe", "inherit"] }).split(
            " ",
          )[0];
    },
  };
}

function changesOf(git, from, to) {
  return git
    .numstat(from, to)
    .split("\0")
    .filter(Boolean)
    .map((row) => {
      const [, deleted, file] = /^\S+\t(\S+)\t([\s\S]+)$/.exec(row) ?? [];
      const change = { path: file, deletions: deleted === "-" ? 1 : Number(deleted) };

      if (!/^package(-lock)?\.json$/.test(file)) return change;

      let versionOnly = false;

      try {
        versionOnly = onlyVersionDiffers(git.show(from, file), git.show(to, file));
      } catch {
        // Added or removed as a whole: not a change of the version.
      }

      return { ...change, versionOnly };
    });
}

function readReports(docs) {
  return REPORT_DIRECTORIES.map((directory) => path.join(docs, directory))
    .filter((directory) => existsSync(directory))
    .flatMap((directory) =>
      readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        .flatMap((entry) =>
          parseReport(readFileSync(path.join(entry.parentPath, entry.name), "utf8")),
        ),
    );
}

/** @returns {{ level: string, reasons: string[], problems: string[] }} */
export function checkReview({ cwd, pr, sha, level, carryOver, statuses, docs, base }) {
  const git = repository(cwd);
  const from = git.mergeBase(base, sha);
  const minimum = minimumLevel(changesOf(git, from, sha));

  if (level !== undefined && !isEnough(level, minimum.level)) {
    return {
      ...minimum,
      problems: [`poziom ${level} jest za niski: ${minimum.level} (${minimum.reasons.join(", ")})`],
    };
  }

  const needed = level ?? minimum.level;
  const result = { level: needed, reasons: minimum.reasons };

  if (needed === "C") return { ...result, problems: [] };
  if (!existsSync(docs)) return { ...result, problems: [`brak folderu dokumentacji: ${docs}`] };

  const reports = readReports(docs);
  const accepted = new Set([sha]);

  if (carryOver) {
    const contribution = git.contribution(from, sha);

    for (const { pr: reported, sha: older } of reports) {
      if (reported !== pr || accepted.has(older) || !git.has(older)) continue;
      if (
        git.isAncestor(older, sha) &&
        git.contribution(git.mergeBase(base, older), older) === contribution
      ) {
        accepted.add(older);
      }
    }
  }

  return { ...result, problems: refusals({ pr, level: needed, statuses, accepted, reports }) };
}

function main() {
  const { values } = parseArgs({
    options: {
      pr: { type: "string" },
      sha: { type: "string" },
      level: { type: "string" },
      only: { type: "string" },
      docs: { type: "string" },
      base: { type: "string", default: "origin/main" },
      "carry-over": { type: "boolean", default: false },
      "no-fetch": { type: "boolean", default: false },
    },
  });

  if (!/^[1-9]\d{0,5}$/.test(values.pr ?? "") || !/^[0-9a-f]{40}$/.test(values.sha ?? "")) {
    throw new Error("Podaj --pr <numer> i --sha <40 znaków>.");
  }
  if (values.level !== undefined && !LEVELS.includes(values.level)) {
    throw new Error("--level to A, B albo C.");
  }
  if (values.only !== undefined && !(values.only in SCOPES)) {
    throw new Error("--only to agent-review albo security-review.");
  }

  const cwd = process.cwd();
  const git = repository(cwd);

  if (!values["no-fetch"]) git.fetch();

  const root = git.root();
  const { level, reasons, problems } = checkReview({
    cwd,
    pr: Number(values.pr),
    sha: values.sha,
    level: values.level,
    carryOver: values["carry-over"],
    statuses: values.only === undefined ? Object.keys(SCOPES) : [values.only],
    docs: values.docs ?? path.join(path.dirname(root), `${path.basename(root)}-docs`),
    base: values.base,
  });

  console.log(`level=${level}`);
  if (reasons.length > 0) console.log(`powody: ${reasons.join(", ")}`);
  for (const problem of problems) console.error(`ODMOWA: ${problem}`);
  if (problems.length > 0) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    main();
  } catch (error) {
    console.error(`BLAD: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
