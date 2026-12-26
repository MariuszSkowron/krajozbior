// The lowest review level a change may have, counted from the files it touches
// (docs/agent-workflow.md, stage 3). The orchestrator may raise the level, never lower it.
//
// The list is shorter than `.github/CODEOWNERS`, which names almost the whole application: a level
// that is always the same says nothing. Three changes that only look sensitive do not raise it
// (`isHarmless`). The list was agreed with the owner; a path leaves it only with the owner's consent.

/** Each entry: what the paths hold (shown to the owner) and which paths they are. */
const SENSITIVE = [
  [
    "logowanie i uprawnienia",
    /^src\/(features\/identity|app\/(login|admin))\/|^src\/proxy\.ts$|^src\/app\/(request-[\w-]+|curator\/curator-session)\.ts$/,
  ],
  [
    "trasy API i akcje serwera",
    /^src\/app\/api\/|^src\/app\/(.+\/)?(route|([\w-]+-)?actions)\.tsx?$|^src\/features\/photos\/http\//,
  ],
  ["baza danych", /^src\/lib\/db\/|^mikro-orm\.config\.ts$/],
  // The screens of these modules only show what the layers below let through.
  [
    "dane prywatne",
    /^src\/features\/(account|visits|terms)\/|^src\/features\/(album|cards|curator-applications|organizations|own-collections|profile|reports|settings|want-to-see)\/(?!ui\/)/,
  ],
  [
    "zapisy kuratora i operatora",
    /^src\/features\/(catalog|events)\/(application|http|infrastructure)\//,
  ],
  [
    "konfiguracja bezpieczeństwa",
    /^src\/lib\/(config|email)\/|^src\/lib\/(security-headers|log-failure|request-error-log)\.ts$|^src\/instrumentation(-node)?\.ts$|^next\.config\.ts$/,
  ],
  ["zależności", /^package(-lock)?\.json$/],
  ["wdrożenie i skrypty", /^(deploy|scripts)\/|^(Dockerfile|\.dockerignore)$/],
  ["CI i ustawienia GitHub", /^\.github\/(?!CODEOWNERS$)/],
  ["właściciele plików", /^\.github\/CODEOWNERS$/],
  [
    "ustawienia agentów",
    /^\.(claude|agents|ai)\/|^(AGENTS|CLAUDE)\.md$|^(skills-lock\.json|om-sandbox\.toml)$/,
  ],
  [
    "ustawienia testów i kontroli",
    /^(vitest(\.integration)?|playwright|eslint)\.config\.(mts|mjs|ts)$|^\.(gitignore|gitleaksignore)$/,
  ],
  [
    "zasady bezpieczeństwa i wdrożenia",
    /^docs\/(agent-workflow|data-isolation|deployment)\.md$|^(SDLC|security-notes)\.md$/,
  ],
  [
    "testy dostępu i zabezpieczeń",
    /^tests\/(integration|support|scripts|features\/identity)\/|^tests\/proxy\.test\.ts$/,
  ],
];

const isDocument = ({ path }) => path.startsWith("docs/") || path.endsWith(".md");

export const LEVELS = ["C", "B", "A"];

/** Files whose old and new text `isHarmless` has to compare. */
export const needsTexts = (path) =>
  /^package(-lock)?\.json$/.test(path) || path === ".github/CODEOWNERS";

/**
 * @typedef {{ path: string, added?: boolean, texts?: [string, string] }} Change
 *   path: relative to the repository, with "/"; added: a file that did not exist before;
 *   texts: the old and the new text of a file named by `needsTexts`
 *
 * @param {readonly Change[]} changes
 * @returns {{ level: "A" | "B" | "C", reasons: string[] }}
 */
export function minimumLevel(changes) {
  const counted = changes.filter((change) => !isHarmless(change));
  const reasons = SENSITIVE.filter(([, pattern]) =>
    counted.some(({ path }) => pattern.test(path)),
  ).map(([name]) => name);

  if (reasons.length > 0) return { level: "A", reasons };

  // What is left out above still is code (a new test) or a document (a version number).
  const rest = changes.filter((change) => !isHarmless(change) || change.added === true);

  // An empty list is a mistake of the caller, not a change without risk.
  return { level: changes.length > 0 && rest.every(isDocument) ? "C" : "B", reasons };
}

/** @returns {boolean} whether a review of level `done` is enough where `needed` is required */
export function isEnough(done, needed) {
  return LEVELS.includes(done) && LEVELS.indexOf(done) >= LEVELS.indexOf(needed);
}

// A new file with tests adds protection; a line added to an old one can switch a test off.
function isHarmless({ path, added, texts }) {
  if (path.startsWith("tests/")) return added === true;
  if (texts === undefined) return false;

  return path === ".github/CODEOWNERS" ? onlyAddsOwners(...texts) : onlyVersionDiffers(...texts);
}

/** Two texts of package.json or package-lock.json that differ only in the application's version. */
export function onlyVersionDiffers(before, after) {
  const withoutVersion = (text) => {
    const data = JSON.parse(text);

    delete data.version;
    if (data.packages?.[""] !== undefined) delete data.packages[""].version;

    return JSON.stringify(data);
  };

  try {
    return withoutVersion(before) === withoutVersion(after);
  } catch {
    return false;
  }
}

/**
 * Two texts of CODEOWNERS where the new one keeps every line and adds only comments or paths of an
 * owner already named. The last matching line wins, so a path without an owner takes the owner away.
 */
export function onlyAddsOwners(before, after) {
  const ownersOf = (line) => line.split("#")[0].trim().split(/\s+/).slice(1);
  const lines = before.split(/\r?\n/);
  const known = new Set(lines.flatMap(ownersOf));
  let kept = 0;

  for (const line of after.split(/\r?\n/)) {
    if (kept < lines.length && line === lines[kept]) {
      kept += 1;
      continue;
    }
    if (line.split("#")[0].trim() === "") continue;

    const owners = ownersOf(line);

    if (owners.length === 0 || !owners.every((owner) => known.has(owner))) return false;
  }

  return kept === lines.length;
}
