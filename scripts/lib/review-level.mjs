// The lowest review level a change may have, counted from the files it touches
// (docs/agent-workflow.md, stage 3). The orchestrator may raise the level, never lower it.
//
// This list is short on purpose. `.github/CODEOWNERS` names almost the whole application, so
// "everything with an owner is level A" would send nearly every pull request to the most expensive
// review, and a level that is always the same says nothing. Checked on 60 merged pull requests:
// a plain list of paths gave level A to 49 of them, mostly for a version number, a new line in
// CODEOWNERS or a new test. Those are recognised below.

/** Each entry: what the paths hold (shown to the owner) and which paths they are. */
const SENSITIVE = [
  [
    "logowanie i uprawnienia",
    /^src\/(features\/identity|app\/(login|admin))\/|^src\/(proxy|app\/request-actor)\.ts$/,
  ],
  ["trasy API i akcje serwera", /^src\/app\/api\/|^src\/app\/(.+\/)?([\w-]+-)?actions\.ts$/],
  ["baza danych", /^src\/lib\/db\/|^mikro-orm\.config\.ts$/],
  // The screens of these modules only show what the layers below let through.
  [
    "dane prywatne",
    /^src\/features\/(account|visits|terms)\/|^src\/features\/(album|cards|curator-applications|organizations|own-collections|profile|reports|settings|want-to-see)\/(?!ui\/)/,
  ],
  [
    "konfiguracja bezpieczeństwa",
    /^src\/lib\/(config|email)\/|^src\/lib\/(security-headers|log-failure|request-error-log)\.ts$|^src\/instrumentation(-node)?\.ts$|^next\.config\.ts$/,
  ],
  ["zależności", /^package(-lock)?\.json$/],
  ["wdrożenie i skrypty", /^(deploy|scripts)\/|^(Dockerfile|\.dockerignore)$/],
  ["CI i ustawienia GitHub", /^\.github\/(?!CODEOWNERS$)/],
  [
    "ustawienia agentów",
    /^\.(claude|agents|ai)\/|^(AGENTS|CLAUDE)\.md$|^(skills-lock\.json|om-sandbox\.toml)$/,
  ],
];

// Files that protect: a new line in them only adds protection, a removed or changed one may take
// it away. A new test of refused access is not a risk, a weaker old one is.
const PROTECTIVE = [
  ["osłabienie testów dostępu", /^tests\/(integration|support)\//],
  ["zmiana właścicieli plików", /^\.github\/CODEOWNERS$/],
];

const DOCUMENT = /^docs\/|\.md$/;

export const LEVELS = ["C", "B", "A"];

/**
 * @typedef {{ path: string, deletions: number, versionOnly?: boolean }} Change
 *   path: relative to the repository, with "/"; deletions: removed (or replaced) lines;
 *   versionOnly: a package file in which only the version of this application changed.
 *
 * @param {readonly Change[]} changes
 * @returns {{ level: "A" | "B" | "C", reasons: string[] }}
 */
export function minimumLevel(changes) {
  const reasons = [
    ...SENSITIVE.filter(([, pattern]) =>
      changes.some((change) => pattern.test(change.path) && change.versionOnly !== true),
    ),
    ...PROTECTIVE.filter(([, pattern]) =>
      changes.some((change) => pattern.test(change.path) && change.deletions > 0),
    ),
  ].map(([name]) => name);

  if (reasons.length > 0) return { level: "A", reasons };

  const rest = changes.filter((change) => change.versionOnly !== true);

  // An empty list is a mistake of the caller, not a change without risk.
  return {
    level: changes.length > 0 && rest.every(({ path }) => DOCUMENT.test(path)) ? "C" : "B",
    reasons,
  };
}

/** @returns {boolean} whether a review of level `done` is enough where `needed` is required */
export function isEnough(done, needed) {
  return LEVELS.includes(done) && LEVELS.indexOf(done) >= LEVELS.indexOf(needed);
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
