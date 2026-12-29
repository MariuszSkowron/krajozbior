import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  parseAuthEnv,
  parseEmailEnv,
  parseOpsEnv,
  parseReportDigestEnv,
  parseServerEnv,
} from "@/lib/config/env";

// The variables of the operator file (ops.env) per command. The `ops` container runs with
// NODE_ENV=production (deploy/compose.yaml), so this set must satisfy the production rules of
// parseAuthEnv. It MUST match the lists in docs/deployment.md ("Co ma zawierać plik operatora"):
// the last test compares them, so a change in only one place fails in CI.
const OPERATOR_VARIABLES = {
  "auth:create-admin": [
    "DATABASE_OPS_URL",
    "DATABASE_AUTH_URL",
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_URL",
    "AUTH_CLIENT_IP_HEADER",
  ],
  "auth:throttle": [
    "DATABASE_AUTH_URL",
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_URL",
    "AUTH_CLIENT_IP_HEADER",
  ],
  // Timer krajozbior-cleanup-abandoned (scripts/ops/server/cleanup-abandoned.sh): the script loads
  // the same sign-in module as `auth:throttle`, so it needs the same sign-in settings.
  "auth:cleanup-abandoned": [
    "DATABASE_AUTH_URL",
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_URL",
    "AUTH_CLIENT_IP_HEADER",
  ],
} as const;

// `catalog:import --target server` (F-K6, run by `wdroz.ps1 -Import`): the load goes through the
// app role (DATABASE_URL), the audit and the curator lookup through the ops role, and the host to
// confirm comes from BETTER_AUTH_URL. It reads no sign-in settings (no parseAuthEnv).
const CATALOG_IMPORT_VARIABLES = ["DATABASE_URL", "DATABASE_OPS_URL", "BETTER_AUTH_URL"] as const;

// `news:import` (E7-R, run by `wdroz.ps1 -Aktualnosci`): the whole file is written through the ops
// role only (one transaction, audit entries of the same transaction), and in production the host
// to confirm comes from BETTER_AUTH_URL, as for `catalog:import`. [P] of E7-R2b: E7-R2a, which
// writes the command, confirms the set (it may add a variable, never drop DATABASE_OPS_URL).
const NEWS_IMPORT_VARIABLES = ["DATABASE_OPS_URL", "BETTER_AUTH_URL"] as const;

// `photos:fetch` (E4-2z, run by `wdroz.ps1 -Zdjecia`): ops role (DATABASE_OPS_URL) and the site
// address for the User-Agent (BETTER_AUTH_URL). MEDIA_ROOT comes from `environment:` of the `ops`
// service, not from ops.env.
const PHOTOS_FETCH_VARIABLES = ["DATABASE_OPS_URL", "BETTER_AUTH_URL"] as const;

// `reports:digest` (timer krajozbior-report-digest): the daily e-mail to the teams. The only command
// with the mail key. It reads NO sign-in settings: no session secret (a command that holds the mail
// key must not be able to forge a session) and no client-IP header. It needs the connection of the
// sign-in role (addresses of the members), the public address (the link) and the mail settings.
const REPORT_DIGEST_VARIABLES = [
  "DATABASE_AUTH_URL",
  "BETTER_AUTH_URL",
  "EMAIL_TRANSPORT",
  "BREVO_API_KEY",
  "EMAIL_FROM",
] as const;

const DOCUMENTED_VARIABLES: Record<string, readonly string[]> = {
  ...OPERATOR_VARIABLES,
  "reports:digest": REPORT_DIGEST_VARIABLES,
  "news:import": NEWS_IMPORT_VARIABLES,
  "catalog:import": CATALOG_IMPORT_VARIABLES,
  "photos:fetch": PHOTOS_FETCH_VARIABLES,
};

// Dummy values, only for this test.
const DUMMY_VALUES: Record<string, string> = {
  DATABASE_URL: "postgres://app:dummy@db:5432/krajozbior",
  DATABASE_OPS_URL: "postgres://ops:dummy@db:5432/krajozbior",
  DATABASE_AUTH_URL: "postgres://auth:dummy@db:5432/krajozbior",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://krajozbior.example.com",
  AUTH_CLIENT_IP_HEADER: "x-real-ip",
  EMAIL_TRANSPORT: "brevo",
  BREVO_API_KEY: "k".repeat(32),
  EMAIL_FROM: "noreply@krajozbior.example.com",
};

function productionEnv(names: readonly string[]): Record<string, string> {
  return {
    NODE_ENV: "production",
    ...Object.fromEntries(names.map((name) => [name, DUMMY_VALUES[name]])),
  };
}

describe("operator file variables (NODE_ENV=production)", () => {
  it.each(Object.entries(OPERATOR_VARIABLES))(
    "%s: the documented set is enough for the sign-in settings",
    (_command, names) => {
      expect(() => parseAuthEnv(productionEnv(names))).not.toThrow();
    },
  );

  it.each(Object.entries(OPERATOR_VARIABLES))(
    "%s: dropping any documented sign-in variable makes the command refuse",
    (_command, names) => {
      for (const name of names.filter((variable) => variable !== "DATABASE_OPS_URL")) {
        const without = names.filter((variable) => variable !== name);

        expect(() => parseAuthEnv(productionEnv(without)), name).toThrow(name);
      }
    },
  );

  it("auth:create-admin: the documented set also satisfies the operator role settings", () => {
    expect(() => parseOpsEnv(productionEnv(OPERATOR_VARIABLES["auth:create-admin"]))).not.toThrow();
  });

  it("catalog:import: the documented set satisfies both database settings", () => {
    const env = productionEnv(CATALOG_IMPORT_VARIABLES);

    expect(() => parseServerEnv(env)).not.toThrow();
    expect(() => parseOpsEnv(env)).not.toThrow();
    expect(new URL(env.BETTER_AUTH_URL ?? "").hostname).toBe("krajozbior.example.com");
  });

  it("catalog:import: dropping a database variable makes the command refuse with its name", () => {
    const withoutApp = productionEnv(CATALOG_IMPORT_VARIABLES.filter((n) => n !== "DATABASE_URL"));
    const withoutOps = productionEnv(
      CATALOG_IMPORT_VARIABLES.filter((n) => n !== "DATABASE_OPS_URL"),
    );

    expect(() => parseServerEnv(withoutApp)).toThrow("DATABASE_URL");
    expect(() => parseOpsEnv(withoutOps)).toThrow("DATABASE_OPS_URL");
  });

  it("news:import: the documented set satisfies the operator role settings, with no app role", () => {
    const env = productionEnv(NEWS_IMPORT_VARIABLES);

    expect(() => parseOpsEnv(env)).not.toThrow();
    expect(env).not.toHaveProperty("DATABASE_URL");
    expect(new URL(env.BETTER_AUTH_URL ?? "").hostname).toBe("krajozbior.example.com");
  });

  it("news:import: dropping the ops database variable makes the command refuse with its name", () => {
    const without = productionEnv(NEWS_IMPORT_VARIABLES.filter((n) => n !== "DATABASE_OPS_URL"));

    expect(() => parseOpsEnv(without)).toThrow("DATABASE_OPS_URL");
  });

  it("photos:fetch: the documented set satisfies the operator role settings", () => {
    expect(() => parseOpsEnv(productionEnv(PHOTOS_FETCH_VARIABLES))).not.toThrow();
  });

  it("photos:fetch: without DATABASE_OPS_URL the command refuses with its name", () => {
    expect(() =>
      parseOpsEnv(
        productionEnv(PHOTOS_FETCH_VARIABLES.filter((name) => name !== "DATABASE_OPS_URL")),
      ),
    ).toThrow("DATABASE_OPS_URL");
  });

  it("reports:digest: the documented set satisfies its own settings, with no session secret", () => {
    const env = productionEnv(REPORT_DIGEST_VARIABLES);

    expect(() => parseReportDigestEnv(env)).not.toThrow();
    expect(() => parseEmailEnv(env)).not.toThrow();
    expect(env).not.toHaveProperty("BETTER_AUTH_SECRET");
    expect(env).not.toHaveProperty("AUTH_CLIENT_IP_HEADER");
    // The sign-in settings are not read by this command; they would refuse without the secret.
    expect(() => parseAuthEnv(env)).toThrow("BETTER_AUTH_SECRET");
  });

  it("reports:digest: dropping any variable makes the command refuse with its name", () => {
    for (const name of REPORT_DIGEST_VARIABLES) {
      const env = productionEnv(REPORT_DIGEST_VARIABLES.filter((item) => item !== name));
      const parse = () => {
        parseReportDigestEnv(env);
        parseEmailEnv(env);
      };

      expect(parse, name).toThrow(name);
    }
  });

  it("the mail key belongs to reports:digest only", () => {
    const allSets: Record<string, readonly string[]> = {
      ...DOCUMENTED_VARIABLES,
      "db:roles": [],
      "db:migrate": [],
      "ops:curator": [],
    };
    const withKey = Object.entries(allSets)
      .filter(([, names]) => names.includes("BREVO_API_KEY"))
      .map(([command]) => command);

    expect(withKey).toEqual(["reports:digest"]);

    const lib = readFileSync(resolve(process.cwd(), "scripts/ops/server/lib.sh"), "utf8");
    const keyLines = lib
      .split("\n")
      .filter((row) => /^\s+[a-z:-]+\) echo ".*BREVO_API_KEY/.test(row));

    expect(keyLines).toHaveLength(1);
    expect(keyLines[0]).toContain("reports:digest)");
  });

  it("matches the lists in docs/deployment.md and in lib.sh", () => {
    const doc = readFileSync(resolve(process.cwd(), "docs/deployment.md"), "utf8");
    const lib = readFileSync(resolve(process.cwd(), "scripts/ops/server/lib.sh"), "utf8");

    expect(lib).toContain(`catalog:import) echo "${CATALOG_IMPORT_VARIABLES.join(" ")}" ;;`);
    expect(lib).toContain(`news:import) echo "${NEWS_IMPORT_VARIABLES.join(" ")}" ;;`);

    expect(lib).toContain(`photos:fetch) echo "${PHOTOS_FETCH_VARIABLES.join(" ")}" ;;`);
    expect(lib).toContain(`reports:digest) echo "${REPORT_DIGEST_VARIABLES.join(" ")}" ;;`);

    for (const [command, names] of Object.entries(DOCUMENTED_VARIABLES)) {
      const line = doc.split("\n").find((row) => row.trimStart().startsWith(`- \`${command}\`:`));

      expect(line, command).toBeDefined();

      const documented = [...(line ?? "").matchAll(/`([A-Z][A-Z0-9_]+)`/g)].map(
        (match) => match[1],
      );

      expect(documented.sort(), command).toEqual([...names].sort());
    }
  });
});
