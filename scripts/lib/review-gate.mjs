#!/usr/bin/env node
// Decides whether scripts/review-status.ps1 may set the review statuses to `success`:
//   1. counts the lowest review level of the pull request (review-level.mjs),
//   2. looks for the reports of the reviewers in the documentation repository next to this one,
//   3. refuses when a report is missing, is about another commit, has a lower level, is negative
//      or has a header that cannot be read.
// It protects against a mistake (a status without a review), not against a malicious agent: the
// same bot writes the reports. That boundary is the approval of the owner (docs/agent-workflow.md).
//
// A report counts when it contains this block, on lines that follow each other:
//   PR: #244
//   Commit: <40 hex digits>
//   Poziom: A
//   Zakres: kod, bezpieczeństwo
//   Werdykt: APPROVE
// A file may hold several blocks (a review and its later supplement). Fenced code is skipped, so
// an example of the block is not a report.
//
// Usage: node scripts/lib/review-gate.mjs --pr <n> --sha <40 hex> [--level A|B|C] [--carry-over]
//        [--only agent-review|security-review] [--docs <dir>] [--base <ref>] [--no-fetch]
// Prints `level=<A|B|C>` and the reasons (exit 0) or the refusals on stderr (exit 1).
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { isEnough, LEVELS, minimumLevel, needsTexts } from "./review-level.mjs";

const REPORT_DIRECTORIES = [".ai/security", ".ai/qa"];
const SCOPES = { "agent-review": "kod", "security-review": "bezpieczeństwo" };
const OWN_FILES = [
  "scripts/review-status.ps1",
  "scripts/lib/review-gate.mjs",
  "scripts/lib/review-level.mjs",
];
const BLOCK =
  /^PR: #(\d+)[ \t]*\nCommit: ([0-9a-f]{40})[ \t]*\nPoziom: ([ABC])[ \t]*\nZakres: (kod|bezpieczeństwo|kod, bezpieczeństwo)[ \t]*\nWerdykt: (APPROVE|REQUEST_CHANGES)[ \t]*$/gmu;
// A line that wants to be the start of a block, whatever its decoration ("**PR:** #244").
const HEADER = /^[ \t>*_#-]*PR[*_]*:[*_ \t]*#?(\d+)/gimu;

const plain = (text) =>
  text
    .replace(/^\uFEFF/, "")
    .replaceAll("\r\n", "\n")
    .replace(/^ {0,3}```[\s\S]*?^ {0,3}```/gm, "");

/**
 * @typedef {{ pr: number, sha: string, level: string, scopes: string[], approved: boolean,
 *   file: string }} Report
 *
 * @returns {{ reports: Report[], unreadable: number[] }} unreadable: the pull requests whose
 *   header in this file is not a correct block
 */
export function parseReport(text, file = "") {
  const body = plain(text);
  const reports = [...body.matchAll(BLOCK)].map(([, pr, sha, level, scopes, verdict]) => ({
    pr: Number(pr),
    sha,
    level,
    scopes: scopes.split(", "),
    approved: verdict === "APPROVE",
    file,
  }));
  const announced = [...body.matchAll(HEADER)].map(([, pr]) => Number(pr));

  return {
    reports,
    unreadable: [...new Set(announced)].filter(
      (pr) =>
        announced.filter((other) => other === pr).length >
        reports.filter((report) => report.pr === pr).length,
    ),
  };
}

/**
 * The reasons to refuse, empty when the reports are enough.
 * @param {{ level: string, statuses: string[], reports: readonly Report[],
 *   current: ReadonlySet<string> }} input reports: of this pull request; current: the commits
 *   whose review still holds
 */
export function refusals({ level, statuses, reports, current }) {
  const valid = reports.filter((report) => current.has(report.sha));
  const covering = (scope) => valid.filter((report) => report.scopes.includes(scope));
  const enough = (scope) =>
    covering(scope).filter((report) => report.approved && isEnough(report.level, level));
  const problems = statuses.flatMap((status) => {
    const scope = SCOPES[status];
    const negative = covering(scope).find((report) => !report.approved);

    if (negative !== undefined) {
      return [`${status}: raport ${negative.file} ma dla tego commita werdykt REQUEST_CHANGES`];
    }
    if (level === "C" || enough(scope).length > 0) return [];

    return [
      covering(scope).length > 0
        ? `${status}: raport (${scope}) ma za niski poziom, potrzebny ${level}`
        : `${status}: brak raportu (${scope}) dla tego commita`,
    ];
  });

  if (level === "A" && problems.length === 0 && !hasTwoReviews(reports, enough)) {
    problems.push(
      "poziom A wymaga dwóch osobnych raportów: przeglądu kodu i przeglądu bezpieczeństwa",
    );
  }

  return problems;
}

// Level A means two reviewers. Fixes after them are checked by one person, so one report with both
// scopes is enough for a commit only when the pull request already had its two separate reviews.
function hasTwoReviews(reports, enough) {
  const separate = (code, security) =>
    code.some((one) => security.some((other) => one.file !== other.file));

  if (separate(enough("kod"), enough("bezpieczeństwo"))) return true;

  const single = (scope) =>
    reports.filter(
      (report) => report.level === "A" && report.scopes.length === 1 && report.scopes[0] === scope,
    );

  return separate(single("kod"), single("bezpieczeństwo"));
}

function repository(cwd) {
  const git = (args) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  const succeeds = (args) => {
    try {
      execFileSync("git", args, { cwd, stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };

  return {
    fetch: () => git(["fetch", "--quiet", "origin"]),
    root: () =>
      path.dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim()),
    mergeBase: (base, sha) => git(["merge-base", base, sha]).trim(),
    show: (ref, file) => git(["show", `${ref}:${file}`]),
    has: (sha) => succeeds(["cat-file", "-e", `${sha}^{commit}`]),
    isAncestor: (older, newer) => succeeds(["merge-base", "--is-ancestor", older, newer]),
    changedFiles: (from, to) => git(["diff", "--name-status", "--no-renames", "-z", from, to]),
    lastChange: (ref, files) => git(["log", "-1", "--format=%H", ref, "--", ...files]).trim(),
    isClean: (files) => git(["status", "--porcelain", "--", ...files]).trim() === "",
    tree: (sha) => git(["rev-parse", `${sha}^{tree}`]).trim(),
    // The tree git itself makes of the two commits; undefined when they conflict.
    mergedTree(one, other) {
      try {
        return execFileSync("git", ["merge-tree", "--write-tree", one, other], {
          cwd,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
      } catch {
        return undefined;
      }
    },
  };
}

function changesOf(git, from, to) {
  // `-z` gives the state and the path as separate entries: "M", "src/a.ts", "A", "src/b.ts", …
  const entries = git.changedFiles(from, to).split("\0").filter(Boolean);
  const changes = [];

  for (let index = 0; index < entries.length; index += 2) {
    const [state, file] = [entries[index], entries[index + 1]];

    changes.push({
      path: file,
      added: state === "A",
      ...(state === "M" && needsTexts(file)
        ? { texts: [git.show(from, file), git.show(to, file)] }
        : {}),
    });
  }

  return changes;
}

function readReports(docs) {
  return REPORT_DIRECTORIES.map((directory) => path.join(docs, directory))
    .filter((directory) => existsSync(directory))
    .flatMap((directory) =>
      readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
        .map((entry) => {
          const file = path.join(entry.parentPath, entry.name);
          const name = path.relative(docs, file).replaceAll("\\", "/");

          return { name, ...parseReport(readFileSync(file, "utf8"), name) };
        }),
    );
}

/** @returns {{ level: string, reasons: string[], problems: string[] }} */
export function checkReview({ cwd, pr, sha, level, carryOver, statuses, docs, base }) {
  const git = repository(cwd);
  const from = git.mergeBase(base, sha);
  const minimum = minimumLevel(changesOf(git, from, sha));

  if (level !== undefined && !isEnough(level, minimum.level)) {
    const why = minimum.reasons.length > 0 ? ` (${minimum.reasons.join(", ")})` : "";

    return { ...minimum, problems: [`poziom ${level} jest za niski: ${minimum.level}${why}`] };
  }

  const needed = level ?? minimum.level;
  const result = { level: needed, reasons: minimum.reasons };

  if (!existsSync(docs)) return { ...result, problems: [`brak folderu dokumentacji: ${docs}`] };

  const files = readReports(docs);
  const unreadable = files.filter((file) => file.unreadable.includes(pr));

  // A negative report with a slip in its header must not disappear without a word.
  if (unreadable.length > 0) {
    return {
      ...result,
      problems: unreadable.map(
        ({ name }) =>
          `raport ${name} wskazuje PR #${pr}, ale jego nagłówek nie ma pięciu poprawnych wierszy`,
      ),
    };
  }

  const reports = files.flatMap((file) => file.reports).filter((report) => report.pr === pr);
  const current = new Set([sha]);

  // A review holds after an update from main only when HEAD is exactly what git makes of the
  // reviewed commit and main: no conflict solved by hand and nothing added on the way.
  if (carryOver) {
    for (const { sha: older } of reports) {
      if (
        !current.has(older) &&
        git.has(older) &&
        git.isAncestor(older, sha) &&
        git.mergedTree(older, from) === git.tree(sha)
      ) {
        current.add(older);
      }
    }
  }

  return { ...result, problems: refusals({ level: needed, statuses, reports, current }) };
}

/** An old copy of these scripts would set a status by old rules, so it must refuse to run. */
export function outdatedCopy(cwd, base) {
  const git = repository(cwd);

  if (!git.isClean(OWN_FILES)) {
    return "skrypty przeglądu w tej kopii mają niezapisane zmiany";
  }

  const newest = git.lastChange(base, OWN_FILES);

  return newest === "" || git.isAncestor(newest, "HEAD")
    ? undefined
    : "ta kopia ma starszą wersję skryptów przeglądu niż main; zaktualizuj ją albo uruchom skrypt z aktualnej";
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
  if (values.only !== undefined && !Object.hasOwn(SCOPES, values.only)) {
    throw new Error("--only to agent-review albo security-review.");
  }

  const cwd = process.cwd();
  const git = repository(cwd);

  if (!values["no-fetch"]) git.fetch();

  const outdated = outdatedCopy(cwd, values.base);

  if (outdated !== undefined) throw new Error(outdated);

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
