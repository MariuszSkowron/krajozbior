import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { requestErrorLine } from "@/lib/request-error-log";

// Starting Git Bash processes is slow on Windows under load (review F-K4, N3).
vi.setConfig({ testTimeout: 30_000 });

// F-K4 (E11): the server-side deployment scripts are checked without a server. Every script must
// parse (`bash -n`); the pure functions of scripts/ops/server/lib.sh run against temporary files.
// Nothing here starts a container or opens a connection.

const root = process.cwd();
const SERVER_DIR = join(root, "scripts/ops/server");
const SCRIPTS = [
  "lib.sh",
  "bootstrap.sh",
  "remote.sh",
  "backup.sh",
  "restore-test.sh",
  "restore-media.sh",
  "health-report.sh",
  "cleanup-abandoned.sh",
  "report-digest.sh",
  "showcase.sh",
];

// On Windows `bash` on PATH can be WSL; Git Bash is the one the repository uses.
function findBash(): string | undefined {
  const candidates =
    process.platform === "win32"
      ? ["C:\\Program Files\\Git\\bin\\bash.exe", "C:\\Program Files\\Git\\usr\\bin\\bash.exe"]
      : ["bash"];

  for (const candidate of candidates) {
    if (process.platform === "win32" && !existsSync(candidate)) continue;
    try {
      execFileSync(candidate, ["-c", "true"], { stdio: "ignore" });

      return candidate;
    } catch {
      // try the next one
    }
  }

  return undefined;
}

const bash = findBash();
const requireBash = process.env.CI === "true";

if (bash === undefined && !requireBash) {
  console.warn("tests/scripts/ops-server-lib: bash is not installed, so these tests are skipped.");
}

const bashIt = it.skipIf(bash === undefined && !requireBash);

type Run = { status: number; stdout: string };

function runLib(script: string, env: Record<string, string> = {}): Run {
  const result = spawnSync(bash ?? "bash", ["-c", `set -euo pipefail; . "$KZ_LIB"; ${script}`], {
    encoding: "utf8",
    env: { ...process.env, KZ_LIB: join(SERVER_DIR, "lib.sh").replaceAll("\\", "/"), ...env },
  });

  return { status: result.status ?? -1, stdout: `${result.stdout}${result.stderr}` };
}

// Stub programs (docker, age, ss, curl) in a temporary directory placed first on PATH. Unlike
// stubbed shell functions they leave the real code of lib.sh, bootstrap.sh and remote.sh in the
// path under test (review F-K4: B2-B5 hid behind function stubs).
function stubBin(programs: Record<string, string>): string {
  const directory = mkdtempSync(join(tmpdir(), "krajozbior-ops-bin-"));

  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(directory, name), `#!/usr/bin/env bash\n${body}`, { mode: 0o755 });
  }

  return directory.replaceAll("\\", "/");
}

// Prefix for a bash script: puts STUB_BIN first on PATH (cygpath turns C:/x into /c/x in Git Bash).
const WITH_STUBS =
  'PATH="$(cygpath -u "$STUB_BIN" 2>/dev/null || printf %s "$STUB_BIN"):$PATH"; export PATH;';

function sandbox(envProduction: string): { root: string; run: string } {
  const directory = mkdtempSync(join(tmpdir(), "krajozbior-ops-test-"));
  const kzRoot = join(directory, "srv");
  const kzRun = join(directory, "run");

  execFileSync(
    bash ?? "bash",
    ["-c", `mkdir -p "$0" "$1"`, kzRoot, kzRun].map((a) => a.replaceAll("\\", "/")),
  );
  writeFileSync(join(kzRoot, ".env.production"), envProduction);

  return { root: kzRoot.replaceAll("\\", "/"), run: kzRun.replaceAll("\\", "/") };
}

const ENV_PRODUCTION = [
  "KRAJOZBIOR_APP_DB_PASSWORD=app-pw-0123456789abcdef",
  "KRAJOZBIOR_AUTH_DB_PASSWORD=auth-pw-0123456789abcdef",
  "DATABASE_URL=postgres://krajozbior_app:app-pw-0123456789abcdef@db:5432/krajozbior",
  "DATABASE_AUTH_URL=postgres://krajozbior_auth:auth-pw-0123456789abcdef@db:5432/krajozbior",
  "BETTER_AUTH_SECRET=old-secret",
  "export BETTER_AUTH_SECRET=session-secret-0123456789abcdef0123456789",
  "BETTER_AUTH_URL=https://krajozbior.example",
  "AUTH_CLIENT_IP_HEADER=x-real-ip",
  "EMAIL_TRANSPORT=brevo",
  "BREVO_API_KEY=brevo-key-never-in-ops",
  "EMAIL_FROM=noreply@krajozbior.example",
  "",
].join("\n");

const PAYLOAD_SECRETS = {
  KZ_OWNER_PW: "owner-pw-0123456789abcdef",
  KZ_OPS_PW: "ops-pw-0123456789abcdef",
};

// Kept in step with docs/deployment.md ("Co ma zawierać plik operatora") and
// tests/lib/config/operator-env.test.ts (PR #60).
const OPS_ENV: Record<string, string[]> = {
  "db:roles": [
    "DATABASE_ADMIN_URL",
    "KRAJOZBIOR_OWNER_DB_PASSWORD",
    "KRAJOZBIOR_APP_DB_PASSWORD",
    "KRAJOZBIOR_AUTH_DB_PASSWORD",
    "KRAJOZBIOR_OPS_DB_PASSWORD",
  ],
  "db:migrate": ["DATABASE_MIGRATION_URL"],
  "ops:curator": ["DATABASE_OPS_URL"],
  "ops:revoke-cards": ["DATABASE_OPS_URL"],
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
  "auth:cleanup-abandoned": [
    "DATABASE_AUTH_URL",
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_URL",
    "AUTH_CLIENT_IP_HEADER",
  ],
  "news:import": ["DATABASE_OPS_URL", "BETTER_AUTH_URL"],
  "catalog:import": ["DATABASE_URL", "DATABASE_OPS_URL", "BETTER_AUTH_URL"],
  "photos:fetch": ["DATABASE_OPS_URL", "BETTER_AUTH_URL"],
  // The only command with the mail key; no session secret (tests/lib/config/operator-env.test.ts).
  "reports:digest": [
    "DATABASE_AUTH_URL",
    "BETTER_AUTH_URL",
    "EMAIL_TRANSPORT",
    "BREVO_API_KEY",
    "EMAIL_FROM",
  ],
  "legal:final": [],
};

describe("server scripts parse", () => {
  for (const script of SCRIPTS) {
    bashIt(`bash -n ${script}`, () => {
      const result = spawnSync(
        bash ?? "bash",
        ["-n", join(SERVER_DIR, script).replaceAll("\\", "/")],
        {
          encoding: "utf8",
        },
      );

      expect(result.status, result.stderr).toBe(0);
    });
  }

  it("are ASCII-only (the payload also passes through Windows PowerShell 5.1)", () => {
    for (const script of SCRIPTS) {
      expect(readFileSync(join(SERVER_DIR, script), "utf8"), script).toMatch(/^[\t\n\x20-\x7e]*$/);
    }
  });

  it("never print the contents of secret files or variables", () => {
    for (const script of SCRIPTS) {
      const text = readFileSync(join(SERVER_DIR, script), "utf8");

      expect(text, script).not.toMatch(/cat\s+"?\$KZ_(ENV|OPS_ENV)/);
      expect(text, script).not.toMatch(
        /echo\s+"?\$KZ_(OWNER_PW|OPS_PW|ADMIN_PW|BREVO_KEY|RESTORE_KEY|GATE_PW)/,
      );
      expect(text, script).not.toContain("set -x");
    }
  });
});

describe("operator file /run/krajozbior/ops.env (kz_ops_env_write)", () => {
  for (const [command, names] of Object.entries(OPS_ENV)) {
    bashIt(`holds exactly the variables of ${command}`, () => {
      const box = sandbox(ENV_PRODUCTION);
      const result = runLib(`kz_ops_env_write ${command}`, {
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        ...PAYLOAD_SECRETS,
        KZ_PG_BOOTSTRAP_PW: "bootstrap-pw-0123456789",
      });

      expect(result.status, result.stdout).toBe(0);
      expect(result.stdout).toBe("");

      const file = join(box.run, "ops.env");
      const lines = readFileSync(file, "utf8").split("\n").filter(Boolean);

      expect(lines.map((line) => line.split("=")[0])).toEqual(names);
      // The mail key reaches only the file of the command that sends mail.
      if (command === "reports:digest") {
        expect(lines).toContain("BREVO_API_KEY=brevo-key-never-in-ops");
        expect(lines.join("\n")).not.toContain("BETTER_AUTH_SECRET");
      } else {
        expect(lines.join("\n")).not.toContain("brevo-key-never-in-ops");
        expect(lines.map((line) => line.split("=")[0])).not.toContain("BREVO_API_KEY");
      }

      if (process.platform !== "win32") {
        expect(statSync(file).mode & 0o777).toBe(0o600);
      }
    });
  }

  bashIt("builds the owner and ops URLs from the payload, the rest from .env.production", () => {
    const box = sandbox(ENV_PRODUCTION);

    runLib("kz_ops_env_write auth:create-admin", {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      ...PAYLOAD_SECRETS,
    });
    const adminEnv = readFileSync(join(box.run, "ops.env"), "utf8");

    expect(adminEnv).toContain(
      "DATABASE_OPS_URL=postgres://krajozbior_ops:ops-pw-0123456789abcdef@db:5432/krajozbior\n",
    );
    // The last assignment wins, an `export` prefix is accepted.
    expect(adminEnv).toContain("BETTER_AUTH_SECRET=session-secret-0123456789abcdef0123456789\n");

    runLib("kz_ops_env_write db:migrate", {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      ...PAYLOAD_SECRETS,
    });

    expect(readFileSync(join(box.run, "ops.env"), "utf8")).toBe(
      "DATABASE_MIGRATION_URL=postgres://krajozbior_owner:owner-pw-0123456789abcdef@db:5432/krajozbior\n",
    );
  });

  bashIt("refuses with the variable name only when a value is missing", () => {
    const box = sandbox(ENV_PRODUCTION);
    const result = runLib("kz_ops_env_write db:roles", {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      ...PAYLOAD_SECRETS,
    });

    // Without the one-time superuser password db:roles is impossible after the first deployment.
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("brak wartosci DATABASE_ADMIN_URL dla db:roles");
    expect(result.stdout).not.toContain("pw-0123456789");
    expect(existsSync(join(box.run, "ops.env"))).toBe(false);
  });

  bashIt("refuses an unknown operator command", () => {
    const box = sandbox(ENV_PRODUCTION);
    const result = runLib("kz_ops_env_write db:seed:demo", { KZ_ROOT: box.root, KZ_RUN: box.run });

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("nieznane polecenie operatora: db:seed:demo");
  });
});

describe("operator commands at the same time (kz_ops)", () => {
  // The daily e-mail timer and a deployment can overlap: each call needs its own variable file,
  // so no command reads the variables (or the mail key) of another one, and no file stays behind.
  const DOCKER_READS_FILE = `case "$*" in
  *reports:digest*) name=digest ;;
  *db:migrate*) name=migrate ;;
  *) exit 0 ;;
esac
sleep 1
cut -d= -f1 "$KRAJOZBIOR_OPS_ENV_FILE" | tr '\\n' ' ' >"$OUT/$name" || echo "no file" >"$OUT/$name"
`;

  bashIt("gives two simultaneous commands their own variables", () => {
    const box = sandbox(ENV_PRODUCTION);
    const out = join(box.root, "out").replaceAll("\\", "/");

    execFileSync(bash ?? "bash", ["-c", 'mkdir -p "$0"', out]);
    const result = runLib(`${WITH_STUBS} kz_ops db:migrate & kz_ops reports:digest & wait`, {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      OUT: out,
      STUB_BIN: stubBin({ docker: DOCKER_READS_FILE }),
      ...PAYLOAD_SECRETS,
    });

    expect(result.status, result.stdout).toBe(0);
    expect(readFileSync(join(out, "migrate"), "utf8")).toBe("DATABASE_MIGRATION_URL ");
    expect(readFileSync(join(out, "digest"), "utf8")).toBe(
      "DATABASE_AUTH_URL BETTER_AUTH_URL EMAIL_TRANSPORT BREVO_API_KEY EMAIL_FROM ",
    );
    expect(readdirSync(box.run)).toEqual([]);
  });

  bashIt("removes its file when the command is stopped by a signal", () => {
    const box = sandbox(ENV_PRODUCTION);
    // The first stubbed step sends TERM to the process that owns the file, like systemd stopping
    // the unit during a long send.
    const result = runLib(
      [
        'kz_ops_env_write() { echo "$BASHPID" >"$KZ_RUN/pid"; echo "BREVO_API_KEY=secret" >"$KZ_OPS_ENV"; }',
        'kz_compose() { kill -TERM "$(cat "$KZ_RUN/pid")"; sleep 5; }',
        'kz_ops reports:digest || echo "status=$?"',
      ].join("\n"),
      { KZ_ROOT: box.root, KZ_RUN: box.run, ...PAYLOAD_SECRETS },
    );

    expect(result.stdout).toContain("status=143");
    expect(readdirSync(box.run)).toEqual(["pid"]);
  });

  bashIt("a signal stops the child of the command too, not only the subshell", () => {
    const box = sandbox(ENV_PRODUCTION);
    // The stubbed compose starts a child (like docker); TERM goes to the process that owns the
    // file. Without `pkill -TERM -P` the child would stay alive after the subshell is gone.
    // Git Bash on Windows has no pkill; there a small stand-in (`pkill -TERM -P <parent>`) is used.
    const pkillStub = [
      'case "$1$2" in -TERM-P) ;; *) exit 2 ;; esac',
      `ps -l | while read -r pid ppid _; do [ "$ppid" = "$3" ] && kill -TERM "$pid" 2>/dev/null; done`,
      "exit 0",
    ].join("\n");
    const result = runLib(
      [
        'command -v pkill >/dev/null || { PATH="$(cygpath -u "$STUB_BIN"):$PATH"; export PATH; }',
        'kz_ops_env_write() { echo "$BASHPID" >"$KZ_RUN/pid"; echo x >"$KZ_OPS_ENV"; }',
        'kz_compose() { sleep 30 & echo "$!" >"$KZ_RUN/child"; wait; }',
        "kz_ops reports:digest & ops=$!",
        'for _ in $(seq 100); do [ -s "$KZ_RUN/child" ] && break; sleep 0.1; done',
        'kill -TERM "$(cat "$KZ_RUN/pid")"',
        'wait "$ops" || true',
        "sleep 0.5",
        'child="$(cat "$KZ_RUN/child")"',
        'if kill -0 "$child" 2>/dev/null; then echo "child=alive"; kill "$child" 2>/dev/null || true; else echo "child=stopped"; fi',
      ].join("\n"),
      {
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        STUB_BIN: stubBin({ pkill: pkillStub }),
        ...PAYLOAD_SECRETS,
      },
    );

    expect(result.stdout).toContain("child=stopped");
  });
});

describe("leftover operator files (kz_cleanup in remote.sh)", () => {
  bashIt("removes ops.XXXXXX files older than 60 minutes and keeps every other file", () => {
    const box = sandbox(ENV_PRODUCTION);
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
    const result = runLib(
      [
        `. "${remote}"`,
        'cd "$KZ_RUN"',
        "touch ops.OLD123 ops.FRESH1 ops.LONGNAME restore.key.keep other.OLD123",
        "touch -d '2 hours ago' ops.OLD123 ops.LONGNAME other.OLD123",
        "kz_cleanup",
      ].join("\n"),
      { KZ_ROOT: box.root, KZ_RUN: box.run },
    );

    expect(result.status, result.stdout).toBe(0);
    expect(readdirSync(box.run).sort()).toEqual(
      ["ops.FRESH1", "ops.LONGNAME", "other.OLD123", "restore.key.keep"].sort(),
    );
  });
});

describe("demo flags never on the server (kz_find_demo_flags)", () => {
  bashIt("finds each flag named in a file", () => {
    const box = sandbox(`${ENV_PRODUCTION}# ALLOW_DEMO_SEED=1\nEMAIL_OUTBOX_TEST_ONLY=1\n`);
    const result = runLib(`kz_find_demo_flags "$KZ_ROOT/.env.production"`, { KZ_ROOT: box.root });

    expect(result.stdout.trim().split("\n")).toEqual(["ALLOW_DEMO_SEED", "EMAIL_OUTBOX_TEST_ONLY"]);
  });

  bashIt("prints nothing for a clean file", () => {
    const box = sandbox(ENV_PRODUCTION);
    const result = runLib(`kz_find_demo_flags "$KZ_ROOT/.env.production" /missing/file`, {
      KZ_ROOT: box.root,
    });

    expect(result).toEqual({ status: 0, stdout: "" });
  });
});

describe("deployment modes with stubbed docker, git and network (remote.sh)", () => {
  // Every outside effect is replaced by a function that logs its call, so the order of the
  // steps and the decisions (rollback, refusal) are checked without Docker or a server.
  const STUBS = [
    'kz_checkout() { echo "checkout $1"; }',
    'kz_assert_no_demo_flags() { echo "flags-ok"; }',
    "kz_write_healthchecks_env() { :; }",
    'kz_backup() { echo "backup $1"; }',
    'kz_media_mark() { echo "media-mark"; }',
    'kz_compose() { echo "compose $* tag=${IMAGE_TAG:-}"; }',
    'kz_ops() { echo "ops $1"; [ "$1" != "legal:final" ] || [ "${LEGAL_OK:-1}" = "1" ]; }',
    // SITE_SEQ: results of consecutive site checks (1 = ok), e.g. "0 1" = swap fails, rollback ok.
    'SITE_N=0; kz_site_ok() { echo "site-check"; SITE_N=$((SITE_N + 1)); [ "$(echo "${SITE_SEQ:-1 1 1}" | cut -d" " -f"$SITE_N")" = "1" ]; }',
    'kz_wait_http() { echo "http $1 $2"; }',
    'kz_prune_images() { echo "prune $1 $2"; }',
  ].join("\n");
  const SHA = "c".repeat(40);

  function runMode(
    mode: string,
    env: Record<string, string>,
    prepare = "",
  ): Run & { root: string } {
    const box = sandbox(ENV_PRODUCTION);
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
    const result = runLib(`. "${remote}"\n${STUBS}\n${prepare}\nkz_mode_${mode}`, {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      KZ_COMMIT: SHA,
      KZ_SITE_HOST: "krajozbior.example",
      ...env,
    });

    return { ...result, root: box.root };
  }

  const PREVIOUS = "a".repeat(40);
  // A checked-out compose.yaml with the operator file of PR #60 and the Caddy password gate.
  const checkedOut =
    'mkdir -p "$KZ_SRC/deploy" "$KZ_GATE_DIR"; echo "path: \\${KRAJOZBIOR_OPS_ENV_FILE:-/run/krajozbior/ops.env}" >"$KZ_SRC/deploy/compose.yaml"; echo gate >"$KZ_GATE_DIR/gate.caddy"';
  const initialized = `kz_state_set initialized x; kz_state_set current-tag "aaaaaaaaaaaa"; kz_state_set current-commit "${PREVIOUS}"; ${checkedOut}`;
  const steps = (stdout: string) =>
    stdout
      .split("\n")
      .filter((line) => !line.startsWith("[krajozbior]"))
      .filter(Boolean);

  bashIt("commit: backup before the build, migrations before the swap, new tag recorded", () => {
    const result = runMode("commit", {}, initialized);

    expect(result.status, result.stdout).toBe(0);
    expect(steps(result.stdout)).toEqual([
      "backup predeploy",
      `checkout ${SHA}`,
      "flags-ok",
      "compose --profile ops build app ops tag=cccccccccccc",
      "ops db:migrate",
      "compose up -d --wait app tag=cccccccccccc",
      "compose up -d --wait --force-recreate proxy tag=cccccccccccc",
      "site-check",
      "media-mark",
      "prune cccccccccccc aaaaaaaaaaaa",
    ]);
    expect(readFileSync(join(result.root, "state/current-tag"), "utf8")).toBe("cccccccccccc\n");
    expect(readFileSync(join(result.root, "state/previous-tag"), "utf8")).toBe("aaaaaaaaaaaa\n");
    expect(readFileSync(join(result.root, "state/previous-commit"), "utf8")).toBe(`${PREVIOUS}\n`);
  });

  bashIt("commit: goes back to the previous code, app and proxy, and checks the site (S2)", () => {
    const result = runMode("commit", { SITE_SEQ: "0 1" }, initialized);

    expect(result.status).toBe(1);
    // N1: the Caddyfile is a single-file bind mount; only a recreated proxy sees the new file.
    // Between them the closed service (no mark of the opening here) is checked for the password.
    const calls = steps(result.stdout);
    expect(calls).toContain("http / 401");
    expect(calls.filter((line) => !line.startsWith("http ")).slice(-5)).toEqual([
      "site-check",
      `checkout ${PREVIOUS}`,
      "compose up -d --wait app tag=aaaaaaaaaaaa",
      "compose up -d --wait --force-recreate proxy tag=aaaaaaaaaaaa",
      "site-check",
    ]);
    expect(result.stdout).toContain(
      "BLAD: wdrozenie cccccccccccc nieudane; przywrocono aaaaaaaaaaaa i strona odpowiada. Baza jest juz po migracjach cccccccccccc",
    );
    expect(readFileSync(join(result.root, "state/current-tag"), "utf8")).toBe("aaaaaaaaaaaa\n");
  });

  bashIt("commit: says so when the rollback fails too (S2)", () => {
    const result = runMode("commit", { SITE_SEQ: "0 0" }, initialized);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      "BLAD: wdrozenie cccccccccccc nieudane i powrot do aaaaaaaaaaaa tez nieudany",
    );
    expect(result.stdout).not.toContain("przywrocono");
  });

  bashIt("commit: a failed pre-deployment backup stops before the checkout", () => {
    const result = runMode(
      "commit",
      {},
      `${initialized}; kz_backup() { echo "backup $1"; return 1; }`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("kopia przed wdrozeniem nieudana; nic nie zmieniono");
    expect(result.stdout).not.toContain("checkout");
  });

  bashIt("commit: a saved backup with old ones that stay is not called a failed one", () => {
    const problem = "zapisana, ale nie udalo sie usunac starych kopii";
    const result = runMode(
      "commit",
      {},
      `${initialized}; kz_backup() { KZ_BACKUP_PROBLEM="${problem}"; return 1; }`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain(`kopia przed wdrozeniem ${problem}; nic nie zmieniono`);
    expect(result.stdout).not.toContain("nieudana");
  });

  for (const mode of ["initial", "commit"]) {
    bashIt(`${mode}: refuses without the operator file of PR #60, before any build (S7)`, () => {
      const prepare = mode === "initial" ? checkedOut : initialized;
      const result = runMode(
        mode,
        {},
        `${prepare}; echo "path: /srv/krajozbior/.env.production" >"$KZ_SRC/deploy/compose.yaml"`,
      );

      expect(result.status).toBe(1);
      expect(result.stdout).toContain("Najpierw scal PR #60");
      expect(result.stdout).not.toContain("build");
    });

    bashIt(
      `${mode}: refuses to start the proxy without the password gate before opening (S3)`,
      () => {
        const prepare = mode === "initial" ? checkedOut : initialized;
        const result = runMode(mode, {}, `${prepare}; rm -f "$KZ_GATE_DIR/gate.caddy"`);

        expect(result.status).toBe(1);
        expect(result.stdout).toContain("brak bramki hasla");
        expect(result.stdout).not.toContain("build");
      },
    );
  }

  bashIt("commit: runs without the gate file once the service was opened", () => {
    const result = runMode(
      "commit",
      {},
      `${initialized}; rm -f "$KZ_GATE_DIR/gate.caddy"; kz_state_set opened x`,
    );

    expect(result.status, result.stdout).toBe(0);
  });

  bashIt("commit: refuses before the first deployment", () => {
    const result = runMode("commit", {});

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("pierwsze wdrozenie jeszcze sie nie odbylo");
    expect(result.stdout).not.toContain("checkout");
  });

  bashIt("initial: refuses a second first deployment", () => {
    const result = runMode("initial", {}, initialized);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("pierwsze wdrozenie juz bylo");
  });

  bashIt("odtworz: an unreadable photo archive is an error, and the key still disappears", () => {
    const result = runMode(
      "odtworz",
      { KZ_RESTORE_KEY: "backup-key-0123456789abcdef" },
      `${initialized}; mkdir -p "$KZ_BACKUPS"; touch "$KZ_BACKUPS/krajozbior-20261101-031500-daily.dump.age"; kz_restore_check() { echo dump-ok; }; kz_media_chain_report() { [ -s "$1" ] && echo key-there; return 1; }`,
    );

    expect(result.status).toBe(1);
    expect(steps(result.stdout)).toEqual(["dump-ok", "key-there"]);
    expect(result.stdout).toContain("BLAD: odczyt archiwum zdjec nieudany");
    expect(result.stdout).not.toContain("GOTOWE");
    expect(existsSync(join(result.root, "..", "run", "restore.key"))).toBe(false);
  });

  bashIt("otworz: keeps the password gate when legal:final fails", () => {
    const result = runMode(
      "otworz",
      { LEGAL_OK: "0" },
      `${initialized}; mkdir -p "$KZ_GATE_DIR"; echo gate > "$KZ_GATE_DIR/gate.caddy"`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain(
      "teksty prawne maja znaczniki robocze; serwis zostaje za haslem",
    );
    expect(result.stdout).not.toContain("caddy reload");
    expect(existsSync(join(result.root, "caddy-gate/gate.caddy"))).toBe(true);
  });

  bashIt("otworz: removes the gate and reloads Caddy after legal:final passes", () => {
    const result = runMode(
      "otworz",
      {},
      `${initialized}; mkdir -p "$KZ_GATE_DIR"; echo gate > "$KZ_GATE_DIR/gate.caddy"`,
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("ops legal:final");
    expect(result.stdout).toContain(
      "compose exec -T proxy caddy reload --config /etc/caddy/Caddyfile tag=aaaaaaaaaaaa",
    );
    expect(result.stdout).toContain("http / 200");
    expect(existsSync(join(result.root, "caddy-gate/gate.caddy"))).toBe(false);
  });

  bashIt("otworz: reloads Caddy also when an earlier attempt already removed the gate (S3)", () => {
    const result = runMode("otworz", {}, `${initialized}; rm -f "$KZ_GATE_DIR/gate.caddy"`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("compose exec -T proxy caddy reload");
  });

  bashIt("otworz: starts Caddy again when it does not run (after a failed -Zamknij)", () => {
    const result = runMode("otworz", {}, `${initialized}; ${PROXY_DOWN}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(
      "compose up -d --no-deps --force-recreate proxy tag=aaaaaaaaaaaa",
    );
    expect(existsSync(join(result.root, "state/opened"))).toBe(true);
  });

  // `-Zamknij` (emergency closing): the gate file, no mark of the opening, reload, the check of 401.
  const GATE_PW = "gate-pw-0123456789abcdef";
  const PROXY_DOWN =
    'kz_compose() { echo "compose $* tag=${IMAGE_TAG:-}"; case "$*" in *"caddy reload"*) return 1 ;; esac; }';
  const openedSite = `${initialized}; rm -f "$KZ_GATE_DIR/gate.caddy"; kz_state_set opened x; kz_gate_write() { echo "gate-write"; kz_gate_content hash >"$KZ_GATE_DIR/gate.caddy"; }`;

  bashIt("zamknij: puts the gate back, takes off the mark of the opening, checks 401", () => {
    const result = runMode("zamknij", { KZ_GATE_PW: GATE_PW }, openedSite);

    expect(result.status, result.stdout).toBe(0);
    // The second address: another spelling of the health check must ask for the password too.
    expect(steps(result.stdout)).toEqual(["gate-write", "http / 401", "http /API/health 401"]);
    expect(result.stdout).toContain(
      "compose exec -T proxy caddy reload --config /etc/caddy/Caddyfile tag=aaaaaaaaaaaa",
    );
    expect(result.stdout).toContain("bramka hasla Caddy wlaczona");
    expect(result.stdout).toContain("GOTOWE: serwis zamkniety haslem");
    expect(result.stdout).not.toContain(GATE_PW);
    expect(existsSync(join(result.root, "caddy-gate/gate.caddy"))).toBe(true);
    expect(existsSync(join(result.root, "state/opened"))).toBe(false);
  });

  bashIt("zamknij: works on a site that is already closed (new password)", () => {
    const result = runMode(
      "zamknij",
      { KZ_GATE_PW: GATE_PW },
      `${openedSite}; rm -f "$KZ_STATE/opened"; echo old >"$KZ_GATE_DIR/gate.caddy"`,
    );

    expect(result.status, result.stdout).toBe(0);
    expect(readFileSync(join(result.root, "caddy-gate/gate.caddy"), "utf8")).toContain("hash");
  });

  bashIt("zamknij: recreates Caddy when it does not take the reload", () => {
    const result = runMode("zamknij", { KZ_GATE_PW: GATE_PW }, `${openedSite}; ${PROXY_DOWN}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(
      "compose up -d --no-deps --force-recreate proxy tag=aaaaaaaaaaaa",
    );
    expect(result.stdout).not.toContain("stop proxy");
  });

  bashIt("zamknij: stops Caddy when the site still does not ask for the password", () => {
    const result = runMode(
      "zamknij",
      { KZ_GATE_PW: GATE_PW },
      `${openedSite}; kz_wait_http() { echo "http $1 $2"; return 1; }`,
    );

    expect(result.status).toBe(4);
    expect(result.stdout).toContain("compose stop proxy tag=aaaaaaaaaaaa");
    expect(result.stdout).toContain("strona jest calkiem wylaczona");
    expect(result.stdout).not.toContain("GOTOWE");
  });

  bashIt("zamknij: says that the site may be open when Caddy cannot be stopped either", () => {
    const result = runMode(
      "zamknij",
      { KZ_GATE_PW: GATE_PW },
      `${openedSite}; kz_wait_http() { return 1; }; kz_compose() { return 1; }`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("strona moze byc nadal otwarta");
    expect(result.stdout).toContain("wylacz serwer w panelu dostawcy");
  });

  bashIt("zamknij: changes nothing without a password and says the site is still open", () => {
    const result = runMode("zamknij", {}, openedSite);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("serwis nadal otwarty");
    expect(result.stdout).not.toContain("bramka hasla Caddy wlaczona");
    expect(result.stdout).not.toContain("compose");
    expect(existsSync(join(result.root, "state/opened"))).toBe(true);
  });

  // The whole way of an emergency on a simulated server: the real modes one after another, and a
  // Caddy that sees the gate folder only after a reload or a start, as the real one does.
  const SIMULATED = [
    `. "${join(SERVER_DIR, "remote.sh").replaceAll("\\", "/")}"`,
    "sleep() { :; }",
    'kz_checkout() { echo "checkout"; }; kz_backup() { :; }; kz_assert_no_demo_flags() { :; }',
    "kz_write_healthchecks_env() { :; }; kz_prune_images() { :; }; kz_ops() { :; }",
    'caddy_reads() { rm -f "$KZ_RUN/seen"; if [ "$GATE_SEEN" = 1 ] && [ -s "$KZ_GATE_DIR/gate.caddy" ]; then : >"$KZ_RUN/seen"; fi; }',
    'kz_compose() { case "$*" in',
    '  *"caddy reload"*) [ -f "$KZ_RUN/caddy" ] || return 1; caddy_reads ;;',
    '  *"up -d"*proxy) : >"$KZ_RUN/caddy"; caddy_reads ;;',
    '  "stop proxy" | "kill proxy") [ "$STOP_OK" = 1 ] || return 1; rm -f "$KZ_RUN/caddy" ;;',
    "esac; }",
    'kz_http_code() { if [ ! -f "$KZ_RUN/caddy" ]; then echo 000; elif [ -f "$KZ_RUN/seen" ]; then case "$1" in /api/health) echo "$APP" ;; *) echo 401 ;; esac; else echo "$APP"; fi; }',
    // A disk in the read-only mode: the mark of the opening cannot be removed.
    'rm() { if [ "$RM_OK" != 1 ]; then case "$*" in *state/opened*) return 1 ;; esac; fi; command rm "$@"; }',
    // No `|| s=$?` after the subshell: bash would switch `set -e` off inside it, and the server
    // runs with `set -e`.
    'mode() { local s; ( set -e; "kz_mode_$1" ); s=$?; echo "== $1: code $s, home $(kz_http_code /)"; }',
    "GATE_SEEN=1 STOP_OK=1 RM_OK=1 APP=200; export HASH_OK=1",
    initialized,
    'rm -f "$KZ_GATE_DIR/gate.caddy"; kz_state_set opened x; : >"$KZ_RUN/caddy"',
    `printf '    image: caddy:2\\n    image: \${KRAJOZBIOR_OPS_ENV_FILE}\\n' >"$KZ_SRC/deploy/compose.yaml"`,
    'echo "== start: home $(kz_http_code /)"',
  ].join("\n");

  function emergency(script: string) {
    const box = sandbox(ENV_PRODUCTION);
    // A program, not a function: `timeout` in kz_gate_write starts only programs.
    const stub = stubBin({
      docker: `cat >/dev/null; [ "$HASH_OK" = 1 ] || exit 1; echo '$2a$14$abc'\n`,
    });
    const result = runLib(`${WITH_STUBS}\n${SIMULATED}\nset +e\n${script}`, {
      STUB_BIN: stub,
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      KZ_COMMIT: SHA,
      KZ_SITE_HOST: "krajozbior.example",
      KZ_GATE_PW: GATE_PW,
    });

    return {
      stdout: result.stdout,
      states: result.stdout
        .split("\n")
        .filter((line) => line.startsWith("== "))
        .map((line) => line.slice(3)),
      gate: existsSync(join(box.root, "caddy-gate/gate.caddy")),
      opened: existsSync(join(box.root, "state/opened")),
    };
  }

  bashIt("emergency: close, deploy the fix behind the password, open", () => {
    const result = emergency("mode zamknij; mode commit; mode otworz; mode commit");

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "zamknij: code 0, home 401",
      "commit: code 0, home 401",
      "otworz: code 0, home 200",
      "commit: code 0, home 200",
    ]);
    expect(result.stdout).not.toContain(GATE_PW);
  });

  bashIt("emergency: a failed opening puts the password back, so a fix can be deployed", () => {
    const result = emergency("mode zamknij; APP=500; mode otworz; APP=200; mode commit");

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "zamknij: code 0, home 401",
      "otworz: code 1, home 401",
      "commit: code 0, home 401",
    ]);
    expect(result.stdout).toContain("serwis zostaje zamkniety");
    expect(result.gate).toBe(true);
    expect(result.opened).toBe(false);
  });

  bashIt("emergency: a failed repeat of the opening does not close an open service", () => {
    const result = emergency("APP=500; mode otworz");

    expect(result.states.at(-1), result.stdout).toBe("otworz: code 1, home 500");
    expect(result.stdout).toContain("serwis byl juz otwarty");
    expect(result.opened).toBe(true);
  });

  bashIt("emergency: when the password cannot be prepared, the whole site goes off", () => {
    const result = emergency("HASH_OK=0; mode zamknij; mode commit; HASH_OK=1; mode zamknij");

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "zamknij: code 4, home 000",
      "commit: code 1, home 000",
      "zamknij: code 0, home 401",
    ]);
    expect(result.stdout).toContain("hasla nie zalozono");
    expect(result.stdout).toContain("Zaloz haslo: -Zamknij");
  });

  bashIt("emergency: a gate that Caddy does not see never leaves the site open", () => {
    const result = emergency("GATE_SEEN=0; mode zamknij; mode commit; mode otworz");

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "zamknij: code 4, home 000",
      "commit: code 1, home 000",
      "otworz: code 0, home 200",
    ]);
    expect(result.stdout).toContain("strona jest wylaczona, bo nie pytala o haslo");
  });

  bashIt("emergency: says so when the site may still be open", () => {
    const result = emergency("GATE_SEEN=0; STOP_OK=0; mode zamknij; mode commit; kz_diag_gate");

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "zamknij: code 1, home 200",
      "commit: code 1, home 200",
    ]);
    expect(result.stdout.match(/strona moze byc nadal otwarta/g)).toHaveLength(2);
    // The diagnosis shows what the site answers, not only the file.
    expect(result.stdout).toContain(
      "bramka hasla: wlaczona (serwis otwarty: nie, strona glowna odpowiada kodem 200)",
    );
    expect(result.stdout).toContain("UWAGA: serwis ma byc zamkniety");
  });

  bashIt("emergency: the closing ends also when nobody reads its output any more", () => {
    const result = emergency(
      '(mode zamknij) | true; sleep() { command sleep 0.1; }; for _ in $(seq 50); do [ "$(kz_http_code /)" = 401 ] && break; sleep; done; echo "== after: home $(kz_http_code /)"',
    );

    expect(result.states.at(-1), result.stdout).toBe("after: home 401");
    expect(result.opened).toBe(false);
  });

  bashIt("emergency: a failed opening puts the password back also when nobody reads it", () => {
    // `head` reads the first message (before the gate is put aside) and closes the pipe.
    const result = emergency(
      'mode zamknij; APP=500; (mode otworz) | head -n 1; echo "== after: home $(kz_http_code /)"',
    );

    expect(result.states.at(-1), result.stdout).toBe("after: home 401");
    expect(result.gate).toBe(true);
  });

  bashIt("emergency: the closing goes on when the mark of the opening cannot be removed", () => {
    const closed = emergency("RM_OK=0; mode zamknij");

    expect(closed.states.at(-1), closed.stdout).toBe("zamknij: code 0, home 401");
    expect(closed.stdout).toContain("nie udalo sie usunac znacznika otwarcia");

    const off = emergency("RM_OK=0; HASH_OK=0; mode zamknij");

    expect(off.states.at(-1), off.stdout).toBe("zamknij: code 4, home 000");
  });

  bashIt("emergency: a mark that stayed next to the gate does not count as an open service", () => {
    const result = emergency(
      "RM_OK=0; mode zamknij; kz_diag_gate; mode commit; APP=500; mode otworz; APP=200; mode commit; RM_OK=1; mode otworz",
    );

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "zamknij: code 0, home 401",
      "commit: code 0, home 401",
      "otworz: code 1, home 401",
      "commit: code 0, home 401",
      "otworz: code 0, home 200",
    ]);
    expect(result.stdout).toContain("bramka hasla: wlaczona (serwis otwarty: nie");
    expect(result.gate).toBe(false);
  });

  bashIt(
    "emergency: without the gate and with the mark left, nothing opens the site by itself",
    () => {
      const result = emergency(
        "RM_OK=0; HASH_OK=0; mode zamknij; RM_OK=1; HASH_OK=1; mode commit; mode zamknij; mode otworz; mode commit",
      );

      expect(result.states, result.stdout).toEqual([
        "start: home 200",
        "zamknij: code 4, home 000",
        "commit: code 1, home 000",
        "zamknij: code 0, home 401",
        "otworz: code 0, home 200",
        "commit: code 0, home 200",
      ]);
      expect(result.stdout).toContain("Zaloz haslo: -Zamknij");
    },
  );

  // A signal in the middle of the opening, at the first pause of the check of the site (docs#124).
  const interrupt = (signal: string) =>
    `sleep() { [ -n "$STOP" ] || return 0; STOP=""; kill -${signal} "$BASHPID"; }`;
  const INTERRUPT = interrupt("TERM");

  bashIt("emergency: an interrupted opening puts the password back", () => {
    for (const signal of ["TERM", "INT"]) {
      const result = emergency(`${interrupt(signal)}; mode zamknij; APP=500; STOP=1; mode otworz`);

      expect(result.states, result.stdout).toEqual([
        "start: home 200",
        "zamknij: code 0, home 401",
        "otworz: code 143, home 401",
      ]);
      expect(result.stdout).toContain("otwieranie przerwane");
      expect(result.gate).toBe(true);
      expect(result.opened).toBe(false);
    }
  });

  bashIt(
    "emergency: a signal right after the mark of the opening does not leave the site open",
    () => {
      const result = emergency(
        'mode zamknij; mv() { case "$*" in *gate.kept*gate.caddy) return 1 ;; esac; command mv "$@"; }; kz_state_set() { echo x >"$KZ_STATE/$1"; kill -TERM "$BASHPID"; }; mode otworz',
      );

      expect(result.states.at(-1), result.stdout).toBe("otworz: code 143, home 000");
      expect(result.opened).toBe(false);
    },
  );

  bashIt("emergency: an opening whose mark cannot be written puts the password back", () => {
    // A full disk: the file is made, its content is not.
    const result = emergency(
      'mode zamknij; kz_state_set() { : >"$KZ_STATE/$1"; return 1; }; mode otworz',
    );

    expect(result.states.at(-1), result.stdout).toBe("otworz: code 1, home 401");
    expect(result.gate).toBe(true);
    expect(result.opened).toBe(false);
  });

  bashIt("emergency: a failed opening keeps the newer password of -Zamknij", () => {
    const result = emergency(
      'mode zamknij; echo old >"$KZ_GATE_DIR/gate.caddy"; APP=500; STOP=1; sleep() { [ -n "$STOP" ] || return 0; STOP=""; echo newer >"$KZ_GATE_DIR/gate.caddy"; }; mode otworz; echo "gate=$(cat "$KZ_GATE_DIR/gate.caddy") files=$(ls "$KZ_GATE_DIR")"',
    );

    expect(result.states.at(-1), result.stdout).toBe("otworz: code 1, home 401");
    expect(result.stdout).toContain("gate=newer files=gate.caddy\n");
  });

  bashIt("emergency: an interrupted opening turns the site off when the password fails", () => {
    const result = emergency(
      `${INTERRUPT}; mode zamknij; APP=500; GATE_SEEN=0; STOP=1; mode otworz`,
    );

    expect(result.states.at(-1), result.stdout).toBe("otworz: code 143, home 000");
  });

  bashIt("emergency: an interrupted repeat of the opening does not close an open service", () => {
    const result = emergency(`${INTERRUPT}; APP=500; STOP=1; mode otworz; APP=200; mode commit`);

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "otworz: code 143, home 500",
      "commit: code 0, home 200",
    ]);
    expect(result.opened).toBe(true);
  });

  bashIt("emergency: after a killed opening no deployment opens the site by an old mark", () => {
    const result = emergency(
      'RM_OK=0; mode zamknij; RM_OK=1; mv() { command mv "$@"; case "$*" in *gate.kept) kill -KILL "$BASHPID" ;; esac; }; mode otworz; mode commit',
    );

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "zamknij: code 0, home 401",
      "otworz: code 137, home 401",
      "commit: code 1, home 401",
    ]);
    expect(result.stdout).toContain("Zaloz haslo: -Zamknij");
    expect(result.opened).toBe(false);
  });

  bashIt("emergency: the opening also takes away the note of a closing without a password", () => {
    const result = emergency("HASH_OK=0; mode zamknij; HASH_OK=1; mode otworz; mode commit");

    expect(result.states, result.stdout).toEqual([
      "start: home 200",
      "zamknij: code 4, home 000",
      "otworz: code 0, home 200",
      "commit: code 0, home 200",
    ]);
  });

  bashIt("emergency: a gate that stopped working next to a left mark turns the site off", () => {
    const result = emergency("RM_OK=0; mode zamknij; GATE_SEEN=0; mode commit");

    expect(result.states.at(-1), result.stdout).toBe("commit: code 1, home 000");
  });

  bashIt(
    "emergency: a gate that cannot come back after a failed opening turns the site off",
    () => {
      const result = emergency(
        'mode zamknij; mv() { case "$*" in *gate.kept*gate.caddy) return 1 ;; esac; command mv "$@"; }; APP=500; mode otworz',
      );

      expect(result.states.at(-1), result.stdout).toBe("otworz: code 1, home 000");
      expect(result.stdout).toContain("nie udalo sie przywrocic bramki hasla");
    },
  );

  bashIt("emergency: a failed deployment never stops Caddy of an open service", () => {
    const result = emergency("APP=500; mode commit");

    expect(result.states.at(-1), result.stdout).toBe("commit: code 1, home 500");
    expect(result.opened).toBe(true);
  });

  bashIt("commit: an empty gate file is not a gate", () => {
    const result = runMode("commit", {}, `${initialized}; : >"$KZ_GATE_DIR/gate.caddy"`);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("brak bramki hasla");
  });

  // -WylogujWszystkich: the query itself runs on a real database in
  // tests/integration/ops-sign-out-everyone.test.ts.
  const psqlAnswers = (answer: string) =>
    `${initialized}; sleep() { echo "sleep $*"; }; timeout() { shift 3; "$@"; }; docker() { ${answer}; }`;
  // Numbers only for the real query on the real database, as the role of the application and with its
  // password from the environment file; the second pass finds one more session.
  const signedOut = [
    'case "$*" in "exec -e PGPASSWORD "*" $KZ_PROJECT-db-1 psql "*" -c $KZ_SIGN_OUT_SQL host=db user=krajozbior_auth dbname=$KZ_DB_NAME "*) ;; *) return 9 ;; esac',
    'case "$PGPASSWORD" in auth-pw-*) ;; *) return 9 ;; esac',
    'case "$KZ_SIGN_OUT_SQL" in *"delete from auth.sessions "*"delete from auth.verifications "*) ;; *) return 9 ;; esac',
    'if [ -f "$KZ_RUN/pass" ]; then echo "1|0"; else : >"$KZ_RUN/pass"; echo "12|3"; fi',
  ].join("; ");

  bashIt("wyloguj: runs the query twice and reports only the sums", () => {
    // Through kz_main, so the mode is reachable by its name.
    const result = runMode(
      "diagnoza",
      { KZ_MODE: "wyloguj" },
      `${psqlAnswers(signedOut)}; kz_require_deploy() { :; }; kz_main; exit 0`,
    );

    expect(result.status, result.stdout).toBe(0);
    expect(steps(result.stdout)).toEqual(["sleep 10"]);
    expect(result.stdout).toContain("zakonczone sesje: 13, uniewaznione kody logowania: 3");
    expect(result.stdout).toContain("GOTOWE: wszyscy wylogowani");
  });

  bashIt("wyloguj: never says it is done when the database did not confirm it", () => {
    for (const answer of [
      "echo 'user=jan@example.com'; return 1",
      "echo '12|3'; return 1",
      "echo ''",
      "echo '12'",
      // Only the first pass worked.
      `[ ! -f "$KZ_RUN/pass" ] || return 1; ${signedOut}`,
    ]) {
      const result = runMode("wyloguj", {}, psqlAnswers(answer));

      expect(result.status, answer).toBe(1);
      expect(result.stdout, answer).toContain("powtorz polecenie");
      expect(result.stdout, answer).not.toContain("GOTOWE");
      expect(result.stdout, answer).not.toContain("jan@example.com");
    }
  });

  bashIt("a time limit stops a hung docker (KZ_TIMEOUT)", () => {
    const stub = stubBin({ docker: "sleep 30\n" });
    const started = Date.now();
    const result = runLib(
      `${WITH_STUBS} if KZ_TIMEOUT=1 kz_compose stop proxy; then echo OK; else echo "stopped \${KZ_TIMEOUT:-unset}"; fi`,
      { STUB_BIN: stub },
    );

    expect(result.stdout.trim()).toBe("stopped unset");
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  bashIt("the gate file is replaced in one step, never left half-written", () => {
    const box = sandbox(ENV_PRODUCTION);
    const result = runLib(
      'mkdir -p "$KZ_SRC/deploy" "$KZ_GATE_DIR"; echo "    image: caddy:2" >"$KZ_SRC/deploy/compose.yaml"; echo old >"$KZ_GATE_DIR/gate.caddy"; ' +
        'docker() { cat >/dev/null; echo "\\$2a\\$14\\$abc"; }; kz_gate_content() { printf half; return 1; }; ' +
        'if kz_gate_write pw; then echo WRITTEN; else echo REFUSED; fi; cat "$KZ_GATE_DIR/gate.caddy"; ls "$KZ_GATE_DIR"',
      { KZ_ROOT: box.root },
    );

    expect(result.stdout.trim().split("\n")).toEqual([
      "[krajozbior] nie udalo sie zapisac bramki hasla",
      "REFUSED",
      "old",
      "gate.caddy",
    ]);
  });

  bashIt("admin: refuses without the address, password or reason", () => {
    const result = runMode("admin", { KZ_ADMIN_EMAIL: "a@example.com" }, initialized);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("brak adresu, hasla albo powodu");
    expect(result.stdout).not.toContain("ops auth:create-admin");
  });
});

describe("mode import: collection file to the server (remote.sh, F-K6)", () => {
  const CONTENT = '{"type":"batch"}\n{"type":"collection"}\n';
  const NAME = "fala-1-public.ndjson";
  const IMPORT_ENV = {
    KZ_IMPORT_NAME: NAME,
    KZ_IMPORT_SHA256: createHash("sha256").update(CONTENT).digest("hex"),
    KZ_IMPORT_B64: Buffer.from(CONTENT).toString("base64"),
    KZ_ORG_SLUG: "krajozbior-redakcja",
    KZ_CURATOR_EMAIL: "kurator@example.com",
    KZ_REASON: `Wgranie kolekcji z pliku ${NAME}`,
    KZ_SITE_HOST: "krajozbior.example",
    ...PAYLOAD_SECRETS,
  };
  // A running version with the F-K6 code on the server, and the EXIT trap of kz_main.
  const READY = [
    'kz_state_set initialized x; kz_state_set current-tag "aaaaaaaaaaaa"',
    'mkdir -p "$KZ_SRC/scripts"; echo "--confirm-host" >"$KZ_SRC/scripts/catalog-import.ts"',
    "trap kz_cleanup EXIT",
  ].join("\n");
  // Stub of the operator command: its arguments, the files it sees in the mounted folder and the
  // number of lines of the file (so the file really existed during the command).
  const opsStub = (status: number) =>
    `kz_ops() { echo "ops $*"; local dir="\${3%:/imports:ro}"; echo "mounted: $(ls "$dir")"; echo "lines: $(wc -l <"$dir/$KZ_IMPORT_NAME" | tr -d ' ')"; return ${status}; }`;

  function runImport(env: Record<string, string>, prepare: string) {
    const box = sandbox(ENV_PRODUCTION);
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
    const result = runLib(`. "${remote}"\n${prepare}\nkz_mode_import`, {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      ...IMPORT_ENV,
      ...env,
    });
    const importsDir = join(box.root, "imports");
    const leftovers = existsSync(importsDir) ? readdirSync(importsDir) : [];

    return { ...result, leftovers };
  }

  bashIt("preview: dry run with the confirmed host, read-only mount, file removed after", () => {
    const result = runImport({ KZ_IMPORT_PHASE: "preview" }, `${READY}\n${opsStub(0)}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toMatch(
      new RegExp(
        `ops catalog:import -v \\S*/imports/run-[0-9-]+:/imports:ro -- --target server --confirm-host krajozbior\\.example --profile public --file /imports/${NAME} --org-slug krajozbior-redakcja --curator-email kurator@example\\.com --dry-run\\n`,
      ),
    );
    expect(result.stdout).not.toContain("--operator");
    expect(result.stdout).toContain(`mounted: ${NAME}`);
    expect(result.stdout).toContain("lines: 2");
    expect(result.stdout).toContain("GOTOWE: podglad (nic nie zapisano)");
    expect(result.leftovers).toEqual([]);
  });

  bashIt("apply: loads with the operator label and the reason, without --dry-run", () => {
    const result = runImport({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(0)}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(
      `--curator-email kurator@example.com --operator wlasciciel --reason Wgranie kolekcji z pliku ${NAME}\n`,
    );
    expect(result.stdout).not.toContain("--dry-run");
    expect(result.stdout).toContain("GOTOWE: szkice wgrane");
    expect(result.leftovers).toEqual([]);
  });

  it("remote.sh looks for the marker that the real scripts/catalog-import.ts carries (D-68)", () => {
    const remote = readFileSync(join(SERVER_DIR, "remote.sh"), "utf8");
    // remote.sh checks several markers in that file; the one of the publication sits in the
    // `KZ_IMPORT_PUBLISH` branch.
    const marker =
      /KZ_IMPORT_PUBLISH:-\}" = "1" \]; then\s+grep -q -- '([^']+)' "\$KZ_SRC\/scripts\/catalog-import\.ts"/.exec(
        remote,
      )?.[1];

    expect(marker).toBe("server-publish");
    expect(readFileSync(join(root, "scripts/catalog-import.ts"), "utf8")).toContain(marker!);
  });

  // D-68: the marker of the server publication in the running code (see scripts/catalog-import.ts).
  const READY_PUBLISH = `${READY}\necho "server-publish" >>"$KZ_SRC/scripts/catalog-import.ts"`;

  bashIt(
    "publication (D-68): preview and apply both pass --publish, apply with operator and reason",
    () => {
      const preview = runImport(
        { KZ_IMPORT_PHASE: "preview", KZ_IMPORT_PUBLISH: "1" },
        `${READY_PUBLISH}\n${opsStub(0)}`,
      );

      expect(preview.status, preview.stdout).toBe(0);
      expect(preview.stdout).toContain("--curator-email kurator@example.com --dry-run --publish\n");
      expect(preview.stdout).not.toContain("--operator");
      expect(preview.stdout).toContain("podglad wgrania i publikacji");
      expect(preview.leftovers).toEqual([]);

      const apply = runImport(
        { KZ_IMPORT_PHASE: "apply", KZ_IMPORT_PUBLISH: "1" },
        `${READY_PUBLISH}\n${opsStub(0)}`,
      );

      expect(apply.status, apply.stdout).toBe(0);
      expect(apply.stdout).toContain(
        `--operator wlasciciel --reason Wgranie kolekcji z pliku ${NAME} --publish\n`,
      );
      expect(apply.stdout).not.toContain("--dry-run");
      expect(apply.stdout).toContain(
        "GOTOWE: szkice wgrane, kolekcje z publish: true opublikowane",
      );
      expect(apply.leftovers).toEqual([]);
    },
  );

  bashIt("without KZ_IMPORT_PUBLISH nothing is published (no --publish flag)", () => {
    const result = runImport({ KZ_IMPORT_PHASE: "apply" }, `${READY_PUBLISH}\n${opsStub(0)}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).not.toContain("--publish");
  });

  bashIt("publication refuses an unknown switch value and a running version without it", () => {
    const bad = runImport(
      { KZ_IMPORT_PHASE: "apply", KZ_IMPORT_PUBLISH: "yes" },
      `${READY_PUBLISH}\n${opsStub(0)}`,
    );

    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain("nieznana wartosc przelacznika publikacji");
    expect(bad.stdout).not.toContain("ops catalog:import");

    const old = runImport(
      { KZ_IMPORT_PHASE: "preview", KZ_IMPORT_PUBLISH: "1" },
      `${READY}\n${opsStub(0)}`,
    );

    expect(old.status).toBe(1);
    expect(old.stdout).toContain("nie umie publikowac");
    expect(old.stdout).not.toContain("ops catalog:import");
    expect(old.leftovers).toEqual([]);
  });

  for (const [code, message] of [
    [2, "plik odrzucony (kod 2)"],
    [3, "odmowa (kod 3)"],
    [1, "wgrywanie nieudane (kod 1)"],
  ] as const) {
    bashIt(`a failed command (code ${code}) still removes the file`, () => {
      const result = runImport({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(code)}`);

      expect(result.status).toBe(1);
      expect(result.stdout).toContain(message);
      expect(result.stdout).toContain("plik usuniety z serwera");
      expect(result.leftovers).toEqual([]);
    });
  }

  bashIt("a new run removes folders left by a killed run, and only run-* folders", () => {
    const result = runImport(
      { KZ_IMPORT_PHASE: "preview" },
      `${READY}\n${opsStub(0)}\nmkdir -p "$KZ_IMPORTS/run-20200101-000000-1" "$KZ_IMPORTS/inny"; echo x >"$KZ_IMPORTS/run-20200101-000000-1/stary-public.ndjson"`,
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).not.toContain("stary-public.ndjson");
    expect(result.leftovers).toEqual(["inny"]);
  });

  bashIt("code 3 tells that part of the drafts may already be on the server", () => {
    const result = runImport({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(3)}`);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("czesc szkicow juz jest na serwerze");
    expect(result.stdout).toContain("mozna powtorzyc");
  });

  bashIt("an exit inside the operator command removes the file through the EXIT trap", () => {
    const result = runImport(
      { KZ_IMPORT_PHASE: "apply" },
      `${READY}\nkz_ops() { kz_fail "brak wartosci DATABASE_OPS_URL dla catalog:import"; }`,
    );

    expect(result.status).toBe(1);
    expect(result.leftovers).toEqual([]);
  });

  bashIt("refuses a file whose SHA-256 differs, before any command, and removes it", () => {
    const result = runImport(
      { KZ_IMPORT_PHASE: "apply", KZ_IMPORT_SHA256: "0".repeat(64) },
      `${READY}\n${opsStub(0)}`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("rozni sie od pliku z komputera");
    expect(result.stdout).not.toContain("ops catalog:import");
    expect(result.leftovers).toEqual([]);
  });

  for (const name of ["../fala-public.ndjson", "id_ed25519", "fala.ndjson", "-public.ndjson"]) {
    bashIt(`refuses the file name ${name} before writing anything`, () => {
      const result = runImport(
        { KZ_IMPORT_PHASE: "apply", KZ_IMPORT_NAME: name },
        `${READY}\n${opsStub(0)}`,
      );

      expect(result.status).toBe(1);
      expect(result.stdout).toContain("zla nazwa pliku");
      expect(result.stdout).not.toContain("ops catalog:import");
      expect(result.leftovers).toEqual([]);
    });
  }

  bashIt("refuses an unknown phase and a bad organisation slug", () => {
    for (const [env, message] of [
      [{ KZ_IMPORT_PHASE: "publish" }, "nieznana faza wgrywania"],
      [{ KZ_IMPORT_PHASE: "apply", KZ_ORG_SLUG: "Zla Org" }, "nieprawidlowy slug organizacji"],
    ] as const) {
      const result = runImport(env, `${READY}\n${opsStub(0)}`);

      expect(result.status).toBe(1);
      expect(result.stdout).toContain(message);
      expect(result.stdout).not.toContain("ops catalog:import");
    }
  });

  bashIt("refuses when the running version has no server mode of catalog:import", () => {
    const result = runImport(
      { KZ_IMPORT_PHASE: "preview" },
      `${READY}\nrm -f "$KZ_SRC/scripts/catalog-import.ts"\n${opsStub(0)}`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("Najpierw wdroz commit z F-K6");
    expect(result.stdout).not.toContain("ops catalog:import");
    expect(result.leftovers).toEqual([]);
  });

  bashIt("refuses before the first deployment", () => {
    const result = runImport({ KZ_IMPORT_PHASE: "preview" }, opsStub(0));

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("pierwsze wdrozenie jeszcze sie nie odbylo");
  });

  bashIt("the real kz_ops puts the read-only mount before the service and writes ops.env", () => {
    const result = runImport(
      { KZ_IMPORT_PHASE: "preview" },
      `${READY}\nkz_compose() { echo "compose $*"; echo "ops.env: $(cut -d= -f1 "$KZ_OPS_ENV" | tr '\\n' ' ')"; }`,
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toMatch(
      /compose --profile ops run --rm -T -v \S*\/imports\/run-[0-9-]+:\/imports:ro ops npm run --silent catalog:import -- --target server /,
    );
    expect(result.stdout).toContain("ops.env: DATABASE_URL DATABASE_OPS_URL BETTER_AUTH_URL ");
    expect(result.leftovers).toEqual([]);
  });
});

describe("mode aktualnosci: news file to the server (remote.sh, E7-R2b)", () => {
  // Every Polish letter, small and capital: the preview must bring them back unchanged (S29), and
  // the code of remote.sh itself stays ASCII (S19; the test of all scripts above checks that).
  const TITLE = "ąćęłńóśźż ĄĆĘŁŃÓŚŹŻ";
  const CONTENT = `{"id":"1","kind":"guide","title":"${TITLE}","status":"published"}\n{"id":"2","status":"withdrawn"}\n`;
  const NAME = "aktualnosci-pierwsze.ndjson";
  const NEWS_ENV = {
    KZ_IMPORT_NAME: NAME,
    KZ_IMPORT_SHA256: createHash("sha256").update(CONTENT).digest("hex"),
    KZ_IMPORT_B64: Buffer.from(CONTENT).toString("base64"),
    KZ_REASON: `Publikacja aktualnosci z pliku ${NAME}`,
    KZ_SITE_HOST: "krajozbior.example",
    ...PAYLOAD_SECRETS,
  };
  // A running version with the command on the server, and the EXIT trap of kz_main.
  const READY = [
    'kz_state_set initialized x; kz_state_set current-tag "aaaaaaaaaaaa"',
    'mkdir -p "$KZ_SRC/scripts"; echo \'{"scripts":{"news:import":"tsx x"}}\' >"$KZ_SRC/package.json"',
    'echo "// --confirm-host" >"$KZ_SRC/scripts/news-import.ts"',
    "trap kz_cleanup EXIT",
  ].join("\n");
  // Stub of the operator command: its arguments, the files it sees in the mounted folder and the
  // content of the file (so the file really existed, byte for byte, during the command).
  const opsStub = (status: number) =>
    `kz_ops() { echo "ops $*"; local dir="\${3%:/imports:ro}"; echo "mounted: $(ls "$dir")"; cat "$dir/$KZ_IMPORT_NAME"; return ${status}; }`;

  function runNews(env: Record<string, string>, prepare: string, call = "kz_mode_aktualnosci") {
    const box = sandbox(ENV_PRODUCTION);
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
    const result = runLib(`. "${remote}"\n${prepare}\n${call}`, {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      ...NEWS_ENV,
      ...env,
    });
    const importsDir = join(box.root, "imports");
    const leftovers = existsSync(importsDir) ? readdirSync(importsDir) : [];

    return { ...result, leftovers };
  }

  bashIt("preview: dry run with the confirmed host, read-only mount, file removed after", () => {
    const result = runNews({ KZ_IMPORT_PHASE: "preview" }, `${READY}\n${opsStub(0)}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toMatch(
      new RegExp(
        `ops news:import -v \\S*/imports/run-[0-9-]+:/imports:ro -- --file /imports/${NAME} --target server --confirm-host krajozbior\\.example --dry-run\\n`,
      ),
    );
    expect(result.stdout).not.toContain("--operator");
    expect(result.stdout).not.toContain("--org-slug");
    expect(result.stdout).toContain(`mounted: ${NAME}`);
    expect(result.stdout).toContain("GOTOWE: podglad (nic nie zapisano)");
    expect(result.leftovers).toEqual([]);
  });

  bashIt("S29: the preview brings the Polish letters of a title back unchanged", () => {
    const result = runNews({ KZ_IMPORT_PHASE: "preview" }, `${READY}\n${opsStub(0)}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(`"title":"${TITLE}"`);
  });

  bashIt("apply: writes with the operator label and the reason, without --dry-run", () => {
    const result = runNews({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(0)}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(
      `--confirm-host krajozbior.example --operator wlasciciel --reason Publikacja aktualnosci z pliku ${NAME}\n`,
    );
    expect(result.stdout).not.toContain("--dry-run");
    expect(result.stdout).toContain("GOTOWE: aktualnosci wgrane");
    expect(result.leftovers).toEqual([]);
  });

  for (const [code, exitCode, message] of [
    [2, 2, "plik odrzucony (kod 2)"],
    [3, 3, "odmowa (kod 3)"],
    [3, 3, "ustawienia serwera (nazwa hosta)"],
    [1, 1, "wgrywanie aktualnosci nieudane (kod 1)"],
    [7, 1, "wgrywanie aktualnosci nieudane (kod 7)"],
  ] as const) {
    bashIt(
      `the command's code ${code} ends the mode with ${exitCode}, says what happened and still removes the file`,
      () => {
        const result = runNews({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(code)}`);

        expect(result.status).toBe(exitCode);
        expect(result.stdout).toContain(message);
        expect(result.stdout).toContain("plik usuniety z serwera");
        expect(result.leftovers).toEqual([]);
      },
    );
  }

  bashIt(
    "codes 2 and 3 say that nothing changed (all or nothing), code 1 that the file can be repeated",
    () => {
      const two = runNews({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(2)}`);
      const three = runNews({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(3)}`);
      const one = runNews({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(1)}`);

      expect(two.stdout).toContain("nic sie nie zmienilo");
      expect(three.stdout).toContain("nic sie nie zmienilo");
      expect(one.stdout).toContain("w calosci albo wcale");
      expect(one.stdout).toContain("mozna powtorzyc");
      // No "partial" result as in the collection import (spec E7, S23).
      expect(`${two.stdout}${three.stdout}${one.stdout}`).not.toMatch(/czesciow/);
    },
  );

  bashIt("an exit inside the operator command removes the file through the EXIT trap", () => {
    const result = runNews(
      { KZ_IMPORT_PHASE: "apply" },
      `${READY}\nkz_ops() { kz_fail "brak wartosci DATABASE_OPS_URL dla news:import"; }`,
    );

    expect(result.status).toBe(1);
    expect(result.leftovers).toEqual([]);
  });

  bashIt("refuses a file whose SHA-256 differs, before any command, and removes it", () => {
    const result = runNews(
      { KZ_IMPORT_PHASE: "apply", KZ_IMPORT_SHA256: "0".repeat(64) },
      `${READY}\n${opsStub(0)}`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("rozni sie od pliku z komputera");
    expect(result.stdout).not.toContain("ops news:import");
    expect(result.leftovers).toEqual([]);
  });

  for (const name of [
    "../aktualnosci-a.ndjson",
    "id_ed25519",
    "aktualnosci.ndjson",
    "aktualnosci-a.json",
    "fala-1-public.ndjson",
    "aktualnosci--a.ndjson",
  ]) {
    bashIt(`refuses the file name ${name} before writing anything`, () => {
      const result = runNews(
        { KZ_IMPORT_PHASE: "apply", KZ_IMPORT_NAME: name },
        `${READY}\n${opsStub(0)}`,
      );

      expect(result.status).toBe(1);
      expect(result.stdout).toContain("zla nazwa pliku");
      expect(result.stdout).not.toContain("ops news:import");
      expect(result.leftovers).toEqual([]);
    });
  }

  bashIt("refuses an unknown phase, a missing reason and a bad or missing host name", () => {
    for (const [env, message] of [
      [{ KZ_IMPORT_PHASE: "publish" }, "nieznana faza wgrywania"],
      [{ KZ_IMPORT_PHASE: "apply", KZ_REASON: "" }, "brak powodu"],
      [{ KZ_IMPORT_PHASE: "apply", KZ_SITE_HOST: "" }, "brak nazwy hosta"],
      [{ KZ_IMPORT_PHASE: "apply", KZ_SITE_HOST: "host; rm -rf x" }, "brak nazwy hosta"],
      [{ KZ_IMPORT_PHASE: "apply", KZ_IMPORT_B64: "" }, "brak tresci pliku"],
    ] as const) {
      const result = runNews(env, `${READY}\n${opsStub(0)}`);

      expect(result.status, message).toBe(1);
      expect(result.stdout, message).toContain(message);
      expect(result.stdout, message).not.toContain("ops news:import");
      expect(result.leftovers, message).toEqual([]);
    }
  });

  bashIt(
    "refuses when the running version has no news:import, so the mode can be merged first",
    () => {
      const result = runNews(
        { KZ_IMPORT_PHASE: "preview" },
        `${READY}\necho '{"scripts":{"catalog:import":"tsx x"}}' >"$KZ_SRC/package.json"\n${opsStub(0)}`,
      );

      expect(result.status).toBe(1);
      expect(result.stdout).toContain("nie ma polecenia news:import");
      expect(result.stdout).not.toContain("ops news:import");
      expect(result.leftovers).toEqual([]);
    },
  );

  bashIt(
    "refuses when news-import.ts has no server mode (--confirm-host), before anything runs",
    () => {
      const result = runNews(
        { KZ_IMPORT_PHASE: "preview" },
        `${READY}\necho "// first version" >"$KZ_SRC/scripts/news-import.ts"\n${opsStub(0)}`,
      );

      expect(result.status).toBe(1);
      expect(result.stdout).toContain("nie obsluguje trybu serwera");
      expect(result.stdout).not.toContain("ops news:import");
      expect(result.leftovers).toEqual([]);
    },
  );

  bashIt("refuses before the first deployment", () => {
    const result = runNews({ KZ_IMPORT_PHASE: "preview" }, opsStub(0));

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("pierwsze wdrozenie jeszcze sie nie odbylo");
  });

  bashIt("kz_main runs the mode for KZ_MODE=aktualnosci and leaves nothing behind", () => {
    const result = runNews(
      { KZ_IMPORT_PHASE: "preview", KZ_MODE: "aktualnosci" },
      `kz_require_deploy() { :; }\nkz_secrets_lock() { :; }\nkz_state_set initialized x; kz_state_set current-tag "aaaaaaaaaaaa"\nmkdir -p "$KZ_SRC/scripts"; echo '"news:import"' >"$KZ_SRC/package.json"\necho "--confirm-host" >"$KZ_SRC/scripts/news-import.ts"\n${opsStub(0)}`,
      "kz_main",
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("GOTOWE: podglad");
    expect(result.leftovers).toEqual([]);
  });

  bashIt(
    "the real kz_ops writes ops.env with the ops variables only, never the owner password",
    () => {
      const result = runNews(
        // The payload of this mode carries no owner password; one in the environment must not leak in.
        { KZ_IMPORT_PHASE: "preview", KZ_OWNER_PW: "owner-pw-0123456789abcdef" },
        `${READY}\nkz_compose() { echo "compose $*"; echo "ops.env: $(cut -d= -f1 "$KZ_OPS_ENV" | tr '\\n' ' ')"; echo "owner in ops.env: $(grep -c owner-pw "$KZ_OPS_ENV" || true)"; }`,
      );

      expect(result.status, result.stdout).toBe(0);
      expect(result.stdout).toMatch(
        /compose --profile ops run --rm -T -v \S*\/imports\/run-[0-9-]+:\/imports:ro ops npm run --silent news:import -- --file \/imports\/aktualnosci-pierwsze\.ndjson --target server /,
      );
      expect(result.stdout).toContain("ops.env: DATABASE_OPS_URL BETTER_AUTH_URL \n");
      expect(result.stdout).toContain("owner in ops.env: 0");
      expect(result.leftovers).toEqual([]);
    },
  );

  bashIt("the messages of remote.sh and the code of the mode are ASCII (S19)", () => {
    const text = readFileSync(join(SERVER_DIR, "remote.sh"), "utf8");
    const start = text.indexOf("# --- aktualnosci");

    expect(start).toBeGreaterThan(0);
    expect(text.slice(start, text.indexOf("kz_main() {", start))).toMatch(/^[\t\n\x20-\x7e]*$/);
  });
});

describe("mode zdjecia: photos from Commons (remote.sh, E4-2z)", () => {
  // Owner password absent on purpose: the mode gets only the ops role password (least privilege).
  const PHOTOS_ENV = {
    KZ_REASON: "Pobranie zdjec z Commons",
    KZ_SITE_HOST: "krajozbior.example",
    KZ_OPS_PW: PAYLOAD_SECRETS.KZ_OPS_PW,
  };
  // A running version with photos:fetch and the media volume, and the EXIT trap of kz_main.
  const READY = [
    'kz_state_set initialized x; kz_state_set current-tag "aaaaaaaaaaaa"',
    'mkdir -p "$KZ_SRC/deploy"; echo \'"photos:fetch": "tsx x"\' >"$KZ_SRC/package.json"; echo "MEDIA_ROOT: /m" >"$KZ_SRC/deploy/compose.yaml"',
    "trap kz_cleanup EXIT",
  ].join("\n");
  const opsStub = (status: number) => `kz_ops() { echo "ops $*"; return ${status}; }`;

  function runPhotos(env: Record<string, string>, prepare: string) {
    const box = sandbox(ENV_PRODUCTION);
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");

    return runLib(`. "${remote}"\n${prepare}\nkz_mode_zdjecia`, {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      ...PHOTOS_ENV,
      ...env,
    });
  }

  bashIt("runs photos:fetch with the audit operator and reason, default limit untouched", () => {
    const result = runPhotos({}, `${READY}\n${opsStub(0)}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(
      "ops photos:fetch -- --operator wlasciciel --reason Pobranie zdjec z Commons\n",
    );
    expect(result.stdout).not.toContain("--limit");
    expect(result.stdout).toContain("GOTOWE: pobieranie zakonczone");
  });

  bashIt("passes the limit and the two switches on, only when asked", () => {
    const result = runPhotos(
      {
        KZ_PHOTO_LIMIT: "50",
        KZ_PHOTO_RETRY_FAILED: "1",
        KZ_PHOTO_REFETCH_MISSING: "1",
        KZ_PHOTO_REGEN_OG: "1",
      },
      `${READY}\n${opsStub(0)}`,
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("--limit 50 --retry-failed --refetch-missing --regen-og");
  });

  bashIt("refuses a bad limit before running anything", () => {
    for (const limit of ["0", "5001", "abc", "1;rm", "-3"]) {
      const result = runPhotos({ KZ_PHOTO_LIMIT: limit }, `${READY}\n${opsStub(0)}`);

      expect(result.status, limit).toBe(1);
      expect(result.stdout, limit).toContain("nieprawidlowy limit zdjec");
      expect(result.stdout, limit).not.toContain("ops photos:fetch");
    }
  });

  bashIt(
    "code 3 says the previous download is still running; others say it can be repeated",
    () => {
      const busy = runPhotos({}, `${READY}\n${opsStub(3)}`);
      const failed = runPhotos({}, `${READY}\n${opsStub(1)}`);

      // Code 3 keeps its own exit status (not a failure): wdroz.ps1 shows "ZAJETE", not "BLAD".
      expect(busy.status).toBe(3);
      expect(busy.stdout).toContain("poprzednie pobieranie jeszcze trwa");
      expect(busy.stdout).not.toContain("BLAD");
      expect(failed.status).toBe(1);
      expect(failed.stdout).toContain("mozna powtorzyc");
    },
  );

  bashIt("refuses without the audit reason before running anything", () => {
    const result = runPhotos({ KZ_REASON: "" }, `${READY}\n${opsStub(0)}`);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("brak powodu do dziennika operacji");
    expect(result.stdout).not.toContain("ops photos:fetch");
  });

  bashIt("a switch with any value other than 1 adds no flag", () => {
    const result = runPhotos(
      { KZ_PHOTO_RETRY_FAILED: "true", KZ_PHOTO_REFETCH_MISSING: "0", KZ_PHOTO_REGEN_OG: "0" },
      `${READY}\n${opsStub(0)}`,
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).not.toContain("--regen-og");
    expect(result.stdout).not.toContain("--retry-failed");
    expect(result.stdout).not.toContain("--refetch-missing");
  });

  bashIt("refuses when the running version lacks photos:fetch or the media volume", () => {
    const noCommand = runPhotos({}, `${READY}\necho '{}' >"$KZ_SRC/package.json"\n${opsStub(0)}`);
    const noVolume = runPhotos(
      {},
      `${READY}\necho 'services: {}' >"$KZ_SRC/deploy/compose.yaml"\n${opsStub(0)}`,
    );

    expect(noCommand.status).toBe(1);
    expect(noCommand.stdout).toContain("Najpierw wdroz commit z E4-2a");
    expect(noVolume.status).toBe(1);
    expect(noVolume.stdout).toContain("Najpierw wdroz commit z wolumenem");

    for (const result of [noCommand, noVolume]) {
      expect(result.stdout).not.toContain("ops photos:fetch");
    }
  });

  bashIt("refuses before the first deployment", () => {
    const result = runPhotos({}, opsStub(0));

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("pierwsze wdrozenie jeszcze sie nie odbylo");
  });

  bashIt("the real kz_ops writes ops.env with the ops URL and the site URL only (no owner)", () => {
    // The owner password is in the environment on purpose: only the list in kz_ops_env_vars keeps it
    // out of ops.env.
    const result = runPhotos(
      { KZ_OWNER_PW: PAYLOAD_SECRETS.KZ_OWNER_PW },
      `${READY}\nkz_compose() { echo "compose $*"; echo "ops.env: $(cut -d= -f1 "$KZ_OPS_ENV" | tr '\\n' ' ')"; echo "ops.env body: $(cat "$KZ_OPS_ENV")"; }`,
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("run --rm -T ops npm run --silent photos:fetch -- --operator");
    expect(result.stdout).toMatch(/ops\.env: DATABASE_OPS_URL BETTER_AUTH_URL \n/);
    expect(result.stdout).toContain("ops.env body: DATABASE_OPS_URL=");
    expect(result.stdout).not.toContain(PAYLOAD_SECRETS.KZ_OWNER_PW);
  });
});

describe("mode jury: demo access to the curator panel (remote.sh)", () => {
  // The programs outside the script are stubbed on PATH (docker), not the functions of the script:
  // the real kz_ops, kz_compose and the argument lists stay in the path under test. The stub writes
  // every call as one argument per line, calls separated by "---", and answers `psql` from a file.
  const DOCKER = [
    '{ echo "---"; printf "%s\\n" "$@"; } >>"$STUB_LOG"',
    'case " $* " in',
    '  *" psql "*) cat "$STUB_PSQL_OUT" 2>/dev/null; exit "${STUB_PSQL_STATUS:-0}" ;;',
    "esac",
    'exit "${STUB_OPS_STATUS:-0}"',
  ].join("\n");
  const ADDRESS = "juror.one@example.org";
  const REASON = "Dostep pokazowy dla jury konkursu: nadanie";
  const SLUG_RE = /^pokaz-jury-[0-9a-f]{12}$/;
  const READY = [
    'kz_state_set initialized x; kz_state_set current-tag "aaaaaaaaaaaa"',
    'mkdir -p "$KZ_SRC/deploy"',
  ].join("\n");

  function jury(env: Record<string, string>, options: { psql?: string; salt?: string } = {}) {
    const box = sandbox(ENV_PRODUCTION);
    const log = `${box.root}/docker.log`;
    const psqlOut = `${box.root}/psql.out`;
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");

    writeFileSync(log, "");
    writeFileSync(psqlOut, options.psql ?? "");

    const run = (extra: Record<string, string>) =>
      runLib(`${WITH_STUBS} . "${remote}"\n${READY}\nkz_mode_jury`, {
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        STUB_BIN: stubBin({ docker: DOCKER }),
        STUB_LOG: log,
        STUB_PSQL_OUT: psqlOut,
        KZ_OPS_PW: PAYLOAD_SECRETS.KZ_OPS_PW,
        KZ_REASON: REASON,
        ...env,
        ...extra,
      });
    const calls = () =>
      readFileSync(log, "utf8")
        .split("---\n")
        .filter(Boolean)
        .map((call) =>
          call.split("\n").filter((line, index, all) => line || index < all.length - 1),
        );

    return { run, calls, box };
  }

  // The salt an earlier "grant" would have drawn (only grant creates it).
  const withSalt = (box: { root: string }) => {
    mkdirSync(join(box.root, "state"), { recursive: true });
    writeFileSync(join(box.root, "state/jury-salt"), `${"ab".repeat(32)}\n`);
  };

  // The `ops:curator` part of one stubbed docker call (after the `--` that ends npm's options).
  const curatorArgs = (call: string[]) => call.slice(call.indexOf("--") + 1);

  bashIt(
    "grant: the slug is computed on the server, the address is one --email=... argument",
    () => {
      const { run, calls } = jury({ KZ_JURY_ACTION: "grant", KZ_CURATOR_EMAIL: ADDRESS });
      const result = run({});

      expect(result.status, result.stdout).toBe(0);
      expect(result.stdout).toContain("GOTOWE");
      expect(calls()).toHaveLength(1);

      const args = curatorArgs(calls()[0]);

      expect(calls()[0]).toContain("ops:curator");
      expect(args[0]).toBe("grant");
      expect(args[args.indexOf("--org-slug") + 1]).toMatch(SLUG_RE);
      expect(args).toContain(`--email=${ADDRESS}`);
      expect(args).not.toContain("--email");
      expect(args.slice(args.indexOf("--kind"), args.indexOf("--kind") + 2)).toEqual([
        "--kind",
        "other",
      ]);
      expect(args[args.indexOf("--operator") + 1]).toBe("wlasciciel");
      expect(args[args.indexOf("--reason") + 1]).toBe(REASON);
      expect(args[args.indexOf("--name") + 1]).toMatch(/^Pokaz jury [0-9a-f]{6}$/);
    },
  );

  bashIt("the same address gives the same slug, another address another, the salt stays", () => {
    const { run, calls, box } = jury({ KZ_JURY_ACTION: "grant", KZ_CURATOR_EMAIL: ADDRESS });
    const slugOf = (call: string[]) => {
      const args = curatorArgs(call);

      return args[args.indexOf("--org-slug") + 1];
    };

    expect(run({}).status).toBe(0);
    expect(run({}).status).toBe(0);
    expect(run({ KZ_CURATOR_EMAIL: "Juror.One@Example.org" }).status).toBe(0);
    expect(run({ KZ_CURATOR_EMAIL: "other@example.org" }).status).toBe(0);

    const slugs = calls().map(slugOf);

    expect(slugs[0]).toBe(slugs[1]);
    // The address is lowercased before the slug is computed.
    expect(slugs[2]).toBe(slugs[0]);
    expect(slugs[3]).not.toBe(slugs[0]);

    const salt = readFileSync(join(box.root, "state/jury-salt"), "utf8").trim();

    expect(salt).toMatch(/^[0-9a-f]{64}$/);
    // The slug does not reveal the address or the salt.
    expect(slugs[0]).not.toContain("juror");
    expect(slugs[0]).not.toContain(salt.slice(0, 12));
  });

  bashIt("revoke, suspend and approve call ops:curator with the expected arguments", () => {
    for (const [action, command] of [
      ["revoke", "revoke"],
      ["suspend", "suspend"],
      ["approve", "approve"],
    ]) {
      const { run, calls, box } = jury({
        KZ_JURY_ACTION: action,
        KZ_CURATOR_EMAIL: ADDRESS,
        KZ_REASON: `Dostep pokazowy dla jury konkursu: ${action}`,
      });

      withSalt(box);

      const result = run({});

      expect(result.status, `${action}: ${result.stdout}`).toBe(0);

      const args = curatorArgs(calls()[0]);

      expect(args[0], action).toBe(command);
      expect(args[args.indexOf("--org-slug") + 1], action).toMatch(SLUG_RE);
      expect(args[args.indexOf("--operator") + 1], action).toBe("wlasciciel");
      expect(args, action).toContain("--reason");
      expect(args, action).not.toContain("--name");
      // Only revoke names the account; suspend and approve work on the organization alone.
      expect(
        args.some((arg) => arg.startsWith("--email")),
        action,
      ).toBe(action === "revoke");
    }
  });

  bashIt("a slug from the connection text is never read", () => {
    const { run, calls, box } = jury({
      KZ_JURY_ACTION: "suspend",
      KZ_CURATOR_EMAIL: ADDRESS,
      KZ_ORG_SLUG: "krajozbior-redakcja",
      KZ_ORG_NAME: "Redakcja",
    });

    withSalt(box);

    expect(run({}).status).toBe(0);
    expect(calls().flat().join("\n")).not.toContain("krajozbior-redakcja");
    expect(calls().flat().join("\n")).not.toContain("Redakcja");
  });

  bashIt("refuses an unknown action before running docker, without echoing the address", () => {
    for (const action of ["drop", "grant;rm", "", "GRANT", "report;id"]) {
      const { run, calls } = jury({ KZ_JURY_ACTION: action, KZ_CURATOR_EMAIL: ADDRESS });
      const result = run({});

      expect(result.status, action).toBe(1);
      expect(result.stdout, action).toContain("nieznana akcja");
      expect(result.stdout, action).not.toContain(ADDRESS);
      expect(calls(), action).toHaveLength(0);
    }
  });

  bashIt("refuses a bad address before running docker, without echoing it", () => {
    const bad = [
      "-x@a.pl",
      "a@b.pl;id",
      "a b@c.pl",
      "a@b",
      "x@y.z",
      "",
      "a@b.pl\nb@c.pl",
      "$(id)@a.pl",
    ];

    // One sandbox for all runs (starting Git Bash is slow); every action needing an address is
    // checked with one bad address, grant with the whole list.
    const { run, calls } = jury({ KZ_JURY_ACTION: "grant" });
    const cases: [string, string][] = [
      ...bad.map((address): [string, string] => ["grant", address]),
      ...["revoke", "suspend", "approve"].map((action): [string, string] => [action, "a@b.pl;id"]),
    ];

    for (const [action, address] of cases) {
      const result = run({ KZ_JURY_ACTION: action, KZ_CURATOR_EMAIL: address });

      expect(result.status, `${action} ${JSON.stringify(address)}`).toBe(1);
      expect(result.stdout, address).toContain("adres");
      expect(result.stdout, address).not.toContain(address.trim() || "\u0000");
    }
    expect(calls()).toHaveLength(0);
  });

  bashIt("refuses without the reason, and a reason with an address or an @", () => {
    for (const reason of ["", `Dostep dla ${ADDRESS}`, "Dostep dla a@b"]) {
      const { run, calls } = jury({
        KZ_JURY_ACTION: "grant",
        KZ_CURATOR_EMAIL: ADDRESS,
        KZ_REASON: reason,
      });
      const result = run({});

      expect(result.status, reason).toBe(1);
      expect(result.stdout, reason).toContain("powod");
      expect(result.stdout, reason).not.toContain(ADDRESS);
      expect(calls(), reason).toHaveLength(0);
    }
  });

  bashIt("the address reaches only ops:curator: not the output, not a command line of psql", () => {
    const { run, calls } = jury({ KZ_JURY_ACTION: "grant", KZ_CURATOR_EMAIL: ADDRESS });
    const result = run({});

    expect(result.stdout).not.toContain(ADDRESS);
    expect(calls()).toHaveLength(1);
    // Exactly one argument holds it, and it is the --email=... one.
    expect(calls()[0].filter((line) => line.includes(ADDRESS))).toEqual([`--email=${ADDRESS}`]);
  });

  bashIt("exit code 3 of ops:curator is a refusal (exit 3, no BLAD); 1 and 2 are failures", () => {
    const { run } = jury({ KZ_JURY_ACTION: "grant", KZ_CURATOR_EMAIL: ADDRESS });
    const refused = run({ STUB_OPS_STATUS: "3" });
    const bad = run({ STUB_OPS_STATUS: "2" });
    const broken = run({ STUB_OPS_STATUS: "1" });

    expect(refused.status).toBe(3);
    expect(refused.stdout).not.toContain("BLAD");
    expect(refused.stdout).toContain("odmowa");
    expect(refused.stdout).not.toContain(ADDRESS);
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain("BLAD");
    expect(broken.status).toBe(1);
    expect(broken.stdout).toContain("BLAD");
  });

  bashIt("refuses before the first deployment", () => {
    const box = sandbox(ENV_PRODUCTION);
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
    const result = runLib(`. "${remote}"\nkz_mode_jury`, {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      KZ_JURY_ACTION: "report",
    });

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("pierwsze wdrozenie jeszcze sie nie odbylo");
  });

  bashIt("report: a fixed read-only query as postgres, addresses masked, no input in it", () => {
    const rows = [
      "czlonek | pokaz-jury-0123456789ab | organizacja approved | j***@e*** | od 2026-11-30 10:12 UTC",
      'kolekcja | pokaz-jury-0123456789ab | "Moja trasa, pisz do jan@example.com" | published | pierwsza publikacja 2026-11-30 10:40 UTC | ostatnia 2026-11-30 11:02 UTC | zmiana 2026-11-30 11:02 UTC',
      `kolekcja | pokaz-jury-0123456789ab | "kontakt ${ADDRESS}" | draft | brak | brak | zmiana 2026-11-30 11:05 UTC`,
    ].join("\n");
    const { run, calls } = jury(
      { KZ_JURY_ACTION: "report", KZ_REASON: "", KZ_CURATOR_EMAIL: ADDRESS },
      { psql: `${rows}\n` },
    );
    const result = run({});

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(
      "czlonek | pokaz-jury-0123456789ab | organizacja approved | j***@e***",
    );
    expect(result.stdout).not.toContain(ADDRESS);
    expect(result.stdout).not.toContain("jan@example.com");
    expect(result.stdout).toContain("<e-mail>");
    expect(result.stdout).toContain("Cofniecie");

    // No ops:curator, no audit entry: only one psql call.
    expect(calls()).toHaveLength(1);

    const call = calls()[0];
    const joined = call.join("\n");

    expect(call).toContain("psql");
    expect(call).toContain("postgres");
    expect(call).toContain("PGOPTIONS=-c default_transaction_read_only=on");
    expect(joined).not.toContain(ADDRESS);

    // The query is the last argument and spans several lines of the stub's log.
    const sql = call.slice(call.lastIndexOf("-c") + 1).join("\n");

    expect(sql).toMatch(/^\s*(with|select)\b/i);
    expect(sql).toContain("like 'pokaz-jury-%'");
    expect(sql).not.toMatch(/\b(insert|update|delete|drop|alter|truncate|grant|create|copy)\b/i);
    expect(sql).not.toContain(";");
  });

  bashIt("revoke, suspend and approve without a salt refuse and do not create one", () => {
    for (const action of ["revoke", "suspend", "approve"]) {
      const { run, calls, box } = jury({ KZ_JURY_ACTION: action, KZ_CURATOR_EMAIL: ADDRESS });
      const result = run({});

      expect(result.status, action).toBe(1);
      expect(result.stdout).toContain("brak soli trybu jury");
      expect(calls()).toHaveLength(0);
      expect(existsSync(join(box.root, "state/jury-salt"))).toBe(false);
    }
  });

  bashIt("report: the title loses direction and invisible characters and field separators", () => {
    const { run, calls } = jury({ KZ_JURY_ACTION: "report", KZ_REASON: "" }, { psql: "x\n" });

    expect(run({}).status).toBe(0);

    const call = calls()[0];
    const sql = call.slice(call.lastIndexOf("-c") + 1).join("\n");

    // Postgres regular expressions: \xhhh takes any number of hex digits (here 4: U+200B ...).
    for (const escape of ["\\x200b-\\x200f", "\\x202a-\\x202e", "\\x2066-\\x2069", "\\xfeff"]) {
      expect(sql).toContain(escape);
    }
    // `|` and `"` are replaced, so a title cannot pass for a field separator.
    expect(sql).toMatch(/translate\(/);
  });

  bashIt("report: the total is not cut off; a truncated list says how many rows exist", () => {
    const rows = Array.from(
      { length: 305 },
      (_, index) => `kolekcja | pokaz-jury-0123456789ab | "k${index}" | draft | brak | brak`,
    );
    const total = "razem | organizacji 1 | czlonkow 1 | kolekcji 305 | opublikowanych 0";
    const { run } = jury(
      { KZ_JURY_ACTION: "report", KZ_REASON: "" },
      { psql: `${rows.join("\n")}\n${total}\n` },
    );
    const result = run({});

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(total);
    expect(result.stdout).toContain('"k299"');
    expect(result.stdout).not.toContain('"k300"');
    expect(result.stdout).toContain("pokazano 300 z 305");
  });

  bashIt("report fails when psql fails, without printing a half report as success", () => {
    const { run } = jury({ KZ_JURY_ACTION: "report", KZ_REASON: "" }, { psql: "czlonek | x\n" });
    const result = run({ STUB_PSQL_STATUS: "2" });

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("BLAD");
    expect(result.stdout).not.toContain("GOTOWE");
  });

  bashIt("suspend-all: suspends each valid slug, skips a bad one, no address needed", () => {
    const good = ["pokaz-jury-aaaaaaaaaaaa", "pokaz-jury-bbbbbbbbbbbb"];
    const { run, calls } = jury(
      {
        KZ_JURY_ACTION: "suspend-all",
        KZ_REASON: "Dostep pokazowy dla jury konkursu: zawieszenie wszystkich",
      },
      { psql: `${good[0]}\nx; rm\npokaz-jury-ZZZ\n${good[1]}\nkrajozbior-redakcja\n` },
    );
    const result = run({});

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("pominieto");
    expect(result.stdout).not.toContain("rm\n");

    const all = calls();
    const psql = all.filter((call) => call.includes("psql"));
    const ops = all.filter((call) => call.includes("ops:curator"));

    expect(psql).toHaveLength(1);
    expect(psql[0]).toContain("PGOPTIONS=-c default_transaction_read_only=on");
    expect(ops).toHaveLength(2);
    expect(ops.map((call) => curatorArgs(call))).toEqual(
      good.map((slug) => [
        "suspend",
        "--org-slug",
        slug,
        "--reason",
        "Dostep pokazowy dla jury konkursu: zawieszenie wszystkich",
        "--operator",
        "wlasciciel",
      ]),
    );
  });

  bashIt("suspend-all fails when one suspension fails, after trying the rest", () => {
    const { run, calls } = jury(
      { KZ_JURY_ACTION: "suspend-all", KZ_REASON: "Dostep pokazowy dla jury konkursu: x" },
      { psql: "pokaz-jury-aaaaaaaaaaaa\npokaz-jury-bbbbbbbbbbbb\n" },
    );
    const result = run({ STUB_OPS_STATUS: "1" });

    expect(result.status).toBe(1);
    expect(calls().filter((call) => call.includes("ops:curator"))).toHaveLength(2);
  });

  bashIt("only organizations named pokaz-jury-<12 hex> can be touched", () => {
    const text = readFileSync(join(SERVER_DIR, "remote.sh"), "utf8");
    const part = text.slice(text.indexOf("# --- jury"), text.indexOf("kz_main()"));

    expect(part).toContain("^pokaz-jury-[0-9a-f]{12}$");
    expect(part).not.toContain("KZ_ORG_SLUG");
    expect(part).not.toMatch(/\beval\b/);
    expect(/^[\x00-\x7f]*$/.test(text)).toBe(true);
  });
});

describe("public listeners check (bootstrap.sh, K-17) with real ss output", () => {
  // `ss -H -ltn`: State Recv-Q Send-Q Local:Port Peer:Port. The listening address is column 4.
  const CLEAN = [
    "LISTEN 0      4096   127.0.0.53%lo:53        0.0.0.0:*",
    "LISTEN 0      4096      127.0.0.54:53        0.0.0.0:*",
    "LISTEN 0      128          0.0.0.0:22        0.0.0.0:*",
    "LISTEN 0      4096         0.0.0.0:80        0.0.0.0:*",
    "LISTEN 0      4096         0.0.0.0:443       0.0.0.0:*",
    "LISTEN 0      4096       127.0.0.1:41235     0.0.0.0:*",
    "LISTEN 0      128             [::]:22           [::]:*",
    "LISTEN 0      4096            [::]:443          [::]:*",
    "LISTEN 0      4096           [::1]:5432         [::]:*",
  ];

  function listeners(lines: string[]): Run {
    const box = sandbox(ENV_PRODUCTION);
    const sample = join(box.root, "ss.txt");

    writeFileSync(sample, `${lines.join("\n")}\n`);

    return runLib(
      `${WITH_STUBS} . "${join(SERVER_DIR, "bootstrap.sh").replaceAll("\\", "/")}"; kz_listeners_ok`,
      {
        STUB_BIN: stubBin({ ss: 'cat "$SS_SAMPLE"\n' }),
        SS_SAMPLE: sample,
      },
    );
  }

  bashIt("accepts a server listening publicly only on 22, 80 and 443", () => {
    const result = listeners(CLEAN);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("nasluch publiczny tylko 22/80/443");
  });

  bashIt("names a public port other than 22, 80 and 443", () => {
    const result = listeners([...CLEAN, "LISTEN 0      4096         0.0.0.0:5432      0.0.0.0:*"]);

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("nasluch publiczny na innych portach: 5432");
  });
});

describe("Caddy gate on a repeated -Bootstrap (review F-K4, A2)", () => {
  // Real kz_main of bootstrap.sh; every step before and after the gate is stubbed out.
  function bootstrapMain(existingGate: string | undefined): Run & { gate: string | undefined } {
    const box = sandbox(ENV_PRODUCTION);
    const gateFile = `${box.root}/caddy-gate/gate.caddy`;
    const stubs = [
      "kz_bootstrap_check_ssh_port",
      "kz_bootstrap_packages",
      "kz_bootstrap_deploy_user",
      "kz_bootstrap_journald",
      "kz_bootstrap_dirs",
      "kz_bootstrap_env",
      "kz_bootstrap_backup_key",
      "kz_bootstrap_updates",
      "kz_bootstrap_timers",
      "kz_bootstrap_firewall",
      "kz_bootstrap_sshd",
      "kz_write_healthchecks_env",
      "kz_listeners_ok",
      "kz_state_set",
      "su",
      "chown",
    ]
      .map((name) => `${name}() { :; }`)
      .join("; ");
    const result = runLib(
      `. "${join(SERVER_DIR, "bootstrap.sh").replaceAll("\\", "/")}"; ${stubs}; id() { echo 0; }; ` +
        `kz_gate_write() { mkdir -p "$KZ_GATE_DIR"; printf '%s' "$1" >"$KZ_GATE_DIR/gate.caddy"; }; ` +
        (existingGate === undefined
          ? ""
          : `mkdir -p "$KZ_GATE_DIR"; printf '%s' '${existingGate}' >"$KZ_GATE_DIR/gate.caddy"; `) +
        "kz_main",
      {
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        KZ_COMMIT: "a".repeat(40),
        KZ_REPO_URL: "https://github.com/example/krajozbior",
        KZ_GATE_PW: "new-password-from-second-run",
      },
    );

    return {
      ...result,
      gate: existsSync(gateFile) ? readFileSync(gateFile, "utf8") : undefined,
    };
  }

  bashIt("keeps the first gate and says the password is unchanged", () => {
    const result = bootstrapMain("first-run-gate");

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(
      "Bramka juz istnieje - haslo bez zmian (z pierwszego uruchomienia)",
    );
    expect(result.stdout).not.toContain("bramka hasla Caddy wlaczona");
    expect(result.gate).toBe("first-run-gate");
  });

  bashIt("writes the gate and reports it on the first run", () => {
    const result = bootstrapMain(undefined);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("bramka hasla Caddy wlaczona");
    expect(result.gate).toBe("new-password-from-second-run");
  });
});

describe("backups with a real lib.sh and stubbed docker/age (B3, B4)", () => {
  // docker prints a dump of the given size (or fails); age copies stdin into the -o file.
  const AGE =
    'out=""\nwhile [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; shift; done\ncat >"$out"\nprintf age-tag >>"$out"\n';
  const DOCKER_OK = "printf PGDMP; head -c 6000 /dev/zero | tr '\\0' x\n";
  const DOCKER_DOWN = 'printf PGDMP; echo "service db is not running" >&2; exit 1\n';
  const CURL = 'printf \'%s\\n\' "$*" >>"$CURL_LOG"\n';

  function backupBox(docker: string) {
    const box = sandbox(ENV_PRODUCTION);

    writeFileSync(join(box.root, "backup.pub"), `age1${"q".repeat(58)}\n`);
    writeFileSync(join(box.root, "healthchecks.env"), "HC_BACKUP_URL=https://hc.example/abc\n");

    return {
      ...box,
      env: {
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        STUB_BIN: stubBin({ docker, age: AGE, curl: CURL }),
        CURL_LOG: `${box.root}/curl.log`,
      },
    };
  }

  const backups = (root: string) =>
    execFileSync(bash ?? "bash", ["-c", 'ls -1 "$0/backups" 2>/dev/null || true', root], {
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean);

  // A file in the backup folder, last written so many hours ago.
  const aged = (root: string, name: string, hours: number) => {
    const file = join(root, "backups", name);
    const time = new Date(Date.now() - hours * 3_600_000);

    mkdirSync(join(root, "backups"), { recursive: true });
    writeFileSync(file, "x");
    utimesSync(file, time, time);

    return name;
  };

  bashIt("B3: kz_backup on an empty backup folder returns and the deployment goes on", () => {
    const box = backupBox(DOCKER_OK);
    const result = runLib(`${WITH_STUBS} kz_backup predeploy; echo after-backup`, box.env);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("after-backup");
    expect(backups(box.root)).toEqual([
      expect.stringMatching(/^krajozbior-\d{8}-\d{6}-predeploy\.dump\.age$/),
    ]);
  });

  bashIt("keeps the 7 newest daily backups", () => {
    const box = backupBox(DOCKER_OK);
    const old = Array.from(
      { length: 8 },
      (_, i) => `krajozbior-2026110${i + 1}-031500-daily.dump.age`,
    );

    execFileSync(bash ?? "bash", [
      "-c",
      'mkdir -p "$0/backups"; cd "$0/backups"; shift; touch "$@"',
      box.root,
      "x",
      ...old,
    ]);
    const result = runLib(`${WITH_STUBS} kz_backup daily`, box.env);

    expect(result.status, result.stdout).toBe(0);
    const left = backups(box.root);

    expect(left).toHaveLength(7);
    expect(left).not.toContain(old[0]);
    expect(left).not.toContain(old[1]);
  });

  // Privacy policy pt 9: a dump that would pass 30 days before the next nightly rotation (24 hours
  // and up to 6 hours of delay) goes now; one that would not stays.
  bashIt("deletes a dump that would be older than 30 days at the next rotation", () => {
    const box = backupBox(DOCKER_OK);
    const tooOld = aged(box.root, "krajozbior-20261101-031500-weekly.dump.age", 28 * 24 + 19);
    const younger = aged(box.root, "krajozbior-20261102-031500-weekly.dump.age", 28 * 24 + 17);
    const result = runLib(`${WITH_STUBS} kz_backup daily`, box.env);

    expect(result.status, result.stdout).toBe(0);
    expect(backups(box.root)).toHaveLength(2);
    expect(backups(box.root)).toContain(younger);
    expect(backups(box.root)).not.toContain(tooOld);
  });

  bashIt("keeps the last good dump, however old, until a new one is there", () => {
    const box = backupBox(DOCKER_DOWN);
    const last = aged(box.root, "krajozbior-20261101-031500-weekly.dump.age", 40 * 24);

    expect(runLib(`${WITH_STUBS} kz_backup daily`, box.env).status).toBe(1);
    expect(backups(box.root)).toEqual([last]);

    // The first good dump replaces it at once, not a night later.
    const good = runLib(`${WITH_STUBS} kz_backup daily`, {
      ...box.env,
      STUB_BIN: stubBin({ docker: DOCKER_OK, age: AGE }),
    });

    expect(good.status, good.stdout).toBe(0);
    expect(backups(box.root)).toEqual([expect.stringMatching(/-daily\.dump\.age$/)]);
  });

  // Without this one failed night is enough for a dump of a deployment to pass 30 days.
  bashIt("a failed dump deletes the dumps over the age limit, but never the newest one", () => {
    const box = backupBox(DOCKER_DOWN);

    aged(box.root, "krajozbior-20261101-093000-predeploy.dump.age", 28 * 24 + 19);
    const younger = aged(box.root, "krajozbior-20261102-031500-daily.dump.age", 28 * 24 + 17);

    expect(runLib(`${WITH_STUBS} kz_backup daily`, box.env).status).toBe(1);
    expect(backups(box.root)).toEqual([younger]);

    // A failure that lasts over a month: of the dumps that are all too old the newest one stays.
    const month = backupBox(DOCKER_DOWN);

    aged(month.root, "krajozbior-20261101-031500-weekly.dump.age", 45 * 24);
    aged(month.root, "krajozbior-20261102-031500-daily.dump.age", 44 * 24);
    const newest = aged(month.root, "krajozbior-20261103-093000-predeploy.dump.age", 43 * 24);

    expect(runLib(`${WITH_STUBS} kz_backup daily`, month.env).status).toBe(1);
    expect(backups(month.root)).toEqual([newest]);
  });

  // By name such a file would be "the newest dump", and the real last good one would go.
  bashIt("a dump named by hand never takes the place of the newest dump", () => {
    const box = backupBox(DOCKER_DOWN);

    aged(box.root, "krajozbior-20261101-031500-weekly.dump.age", 45 * 24);
    const newest = aged(box.root, "krajozbior-20261102-031500-daily.dump.age", 44 * 24);
    const byHand = aged(box.root, "krajozbior-reczna-kopia.dump.age", 24);

    aged(box.root, "krajozbior-stara-reczna-daily.dump.age", 43 * 24);

    expect(runLib(`${WITH_STUBS} kz_backup daily`, box.env).status).toBe(1);
    expect(backups(box.root).sort()).toEqual([newest, byHand]);
  });

  bashIt("deletes no dump when the list of dumps cannot be read", () => {
    const box = backupBox(DOCKER_DOWN);
    // Every reading of the list fails; the searches that delete by age work.
    const find = 'case "$*" in *-mmin*) exec /usr/bin/find "$@" ;; esac\nexit 1\n';
    const all = [
      aged(box.root, "krajozbior-20261101-031500-weekly.dump.age", 45 * 24),
      aged(box.root, "krajozbior-20261102-031500-daily.dump.age", 44 * 24),
    ];
    const result = runLib(`${WITH_STUBS} kz_backup daily`, {
      ...box.env,
      STUB_BIN: stubBin({ docker: DOCKER_DOWN, age: AGE, find }),
    });

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("UWAGA: nie udalo sie usunac starych kopii bazy");
    expect(backups(box.root)).toEqual(all);
  });

  bashIt("an old dump that cannot be deleted is an alarm, but not about a failed backup", () => {
    const box = backupBox(DOCKER_OK);
    const find =
      'case "$*" in *.part*) ;; *.dump.age*-delete*) echo "find: cannot delete" >&2; exit 1 ;; esac\n' +
      'exec /usr/bin/find "$@"\n';
    const env = {
      ...box.env,
      STUB_BIN: stubBin({ docker: DOCKER_OK, age: AGE, curl: CURL, find }),
    };
    const old = aged(box.root, "krajozbior-20261101-031500-weekly.dump.age", 45 * 24);
    const backupScript = join(SERVER_DIR, "backup.sh").replaceAll("\\", "/");
    const result = runLib(`${WITH_STUBS} bash "${backupScript}"`, env);
    const signal = readFileSync(join(box.root, "curl.log"), "utf8");

    expect(result.status).toBe(1);
    expect(signal).toContain("https://hc.example/abc/fail");
    expect(signal).toContain("kopia bazy: zapisana, ale nie udalo sie usunac starych kopii");
    expect(signal).not.toContain("nieudana");
    expect(result.stdout).toContain("kopia zapisana: ");
    expect(backups(box.root)).toHaveLength(2);
    expect(backups(box.root)).toContain(old);

    // A deployment still stops here.
    expect(runLib(`${WITH_STUBS} kz_backup predeploy`, env).status).toBe(1);
  });

  // The rest of a dump whose script was killed. A younger one can belong to a backup that is still
  // running; archives of photos have their own rotation (kz_media_rotate).
  bashIt("deletes an unfinished dump after a day, also when the new dump fails", () => {
    const cases = { good: DOCKER_OK, failed: DOCKER_DOWN, "no public key": DOCKER_OK };

    for (const [name, docker] of Object.entries(cases)) {
      const box = backupBox(docker);
      const kept = [
        aged(box.root, "krajozbior-20261103-031500-daily.dump.age.part", 20),
        aged(box.root, "krajozbior-media-20261101-031500-full.tar.age", 40 * 24),
        aged(box.root, "krajozbior-media-20261101-031500-incr.tar.age.part", 48),
      ];

      aged(box.root, "krajozbior-20261102-031500-daily.dump.age.part", 28);
      if (name === "no public key") rmSync(join(box.root, "backup.pub"));
      const result = runLib(`${WITH_STUBS} kz_backup predeploy`, box.env);

      expect(result.status, name).toBe(name === "good" ? 0 : 1);
      expect(
        backups(box.root).filter((n) => !n.endsWith("-predeploy.dump.age")),
        name,
      ).toEqual(kept);
    }
  });

  bashIt("an unfinished dump that cannot be deleted gives a message and does not stop", () => {
    const box = backupBox(DOCKER_OK);
    const find =
      'case "$*" in *.part*) echo "find: cannot delete" >&2; exit 1 ;; esac\nexec /usr/bin/find "$@"\n';

    aged(box.root, "krajozbior-20261102-031500-daily.dump.age.part", 28);
    const result = runLib(`${WITH_STUBS} kz_backup daily; echo after-backup`, {
      ...box.env,
      STUB_BIN: stubBin({ docker: DOCKER_OK, age: AGE, find }),
    });

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("UWAGA: nie udalo sie usunac starych kopii bazy");
    expect(result.stdout).toContain("after-backup");
    expect(backups(box.root).filter((n) => n.endsWith(".dump.age"))).toHaveLength(1);
  });

  bashIt("B4: backup.sh with the database down signals a failure and leaves no backup file", () => {
    const box = backupBox(DOCKER_DOWN);
    const backupScript = join(SERVER_DIR, "backup.sh").replaceAll("\\", "/");
    const result = runLib(`${WITH_STUBS} bash "${backupScript}"`, box.env);

    expect(result.status).toBe(1);
    expect(result.stdout).not.toContain("kopia zapisana");
    expect(backups(box.root)).toEqual([]);
    expect(readFileSync(join(box.root, "curl.log"), "utf8")).toContain(
      "https://hc.example/abc/fail",
    );
  });

  bashIt("B4: refuses a dump that is too small to be a real database", () => {
    const box = backupBox("printf PGDMP\n");
    const result = runLib(
      `${WITH_STUBS} if kz_backup daily; then echo SUCCESS; else echo FAILED; fi`,
      box.env,
    );

    expect(result.stdout).toContain("FAILED");
    expect(backups(box.root)).toEqual([]);
  });
});

describe("first deployment can be repeated after a failure (B5)", () => {
  // docker keeps the state of the database volume in files: the volume remembers the superuser
  // password of its first start (like postgres), db:roles needs that password, `password null`
  // removes it. kz_compose, kz_compose_init and kz_ops are the real functions.
  const DOCKER = `S="$DOCKER_STATE"
printf 'docker %s\\n' "$*" >>"$S/log"
if [ "$1" = volume ]; then
  case "$2" in
    inspect) [ -f "$S/vol" ]; exit $? ;;
    rm) rm -f "$S/vol"; exit 0 ;;
  esac
  exit 0
fi
[ "$1" = compose ] || exit 0
a=" $* "
case "$a" in
  *" exec "*)
    [ -f "$S/vol" ] || exit 1
    case "$a" in *"password null"*) echo NULL >"$S/vol" ;; esac
    exit 0 ;;
  *" run "*)
    case "$a" in
      *" db:roles "*)
        if [ -f "$S/roles-fail-once" ]; then rm -f "$S/roles-fail-once"; echo "db:roles failed"; exit 1; fi
        pw="$(sed -n 's#^DATABASE_ADMIN_URL=postgres://postgres:\\([^@]*\\)@.*#\\1#p' "$KRAJOZBIOR_OPS_ENV_FILE")"
        if [ -z "$pw" ] || [ "$pw" != "$(cat "$S/vol")" ]; then echo 'password authentication failed for user "postgres"'; exit 1; fi
        exit 0 ;;
    esac
    exit 0 ;;
  *" up "*)
    case "$a" in
      *" db "*)
        if [ ! -f "$S/vol" ]; then
          [ -s "$KZ_RUN/pg-bootstrap" ] || { echo "Database is uninitialized and superuser password is not specified."; exit 1; }
          cat "$KZ_RUN/pg-bootstrap" >"$S/vol"
        fi ;;
    esac
    exit 0 ;;
esac
exit 0
`;
  const STUBS = [
    'kz_checkout() { echo "checkout $1"; }',
    'kz_check_secrets_absent() { echo "k7-ok"; }',
    'kz_site_ok() { echo site-check; if [ -f "$DOCKER_STATE/site-fail-once" ]; then rm -f "$DOCKER_STATE/site-fail-once"; return 1; fi; }',
  ].join("\n");

  function initialBox(failure: "site-fail-once" | "roles-fail-once") {
    const box = sandbox(ENV_PRODUCTION);
    const state = `${box.root}/docker-state`;

    execFileSync(bash ?? "bash", [
      "-c",
      'mkdir -p "$0" "$1/src/deploy" "$1/caddy-gate"; : >"$0/log"; : >"$0/$2"; echo "path: \\${KRAJOZBIOR_OPS_ENV_FILE:-/run/krajozbior/ops.env}" >"$1/src/deploy/compose.yaml"; echo gate >"$1/caddy-gate/gate.caddy"',
      state,
      box.root,
      failure,
    ]);

    const env = {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      KZ_COMMIT: "c".repeat(40),
      KZ_SITE_HOST: "krajozbior.example",
      STUB_BIN: stubBin({ docker: DOCKER }),
      DOCKER_STATE: state,
      ...PAYLOAD_SECRETS,
    };
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
    const run = () => {
      writeFileSync(join(state, "log"), "");
      const result = runLib(`${WITH_STUBS} . "${remote}"\n${STUBS}\nkz_mode_initial`, env);

      return { ...result, docker: readFileSync(join(state, "log"), "utf8") };
    };

    return { root: box.root, run };
  }

  bashIt(
    "resumes after the site check failed (TLS late), without a new superuser password",
    () => {
      const box = initialBox("site-fail-once");
      const first = box.run();

      expect(first.status).toBe(1);
      expect(first.stdout).toContain("serwis nie odpowiada poprawnie");

      const second = box.run();

      expect(second.status, second.stdout).toBe(0);
      expect(second.stdout).toContain("GOTOWE: pierwsze wdrozenie");
      expect(second.docker).not.toContain("db:roles");
      expect(second.docker).not.toContain("volume rm");
      expect(existsSync(join(box.root, "state/initialized"))).toBe(true);
      // From here on a missing photo volume is a loss (kz_media_mark).
      expect(existsSync(join(box.root, "state/media-volume-since"))).toBe(true);
    },
    30_000,
  );

  bashIt(
    "starts the empty database again when db:roles failed in the first attempt",
    () => {
      const box = initialBox("roles-fail-once");
      const first = box.run();

      expect(first.status).toBe(1);

      const second = box.run();

      expect(second.status, second.stdout).toBe(0);
      expect(second.docker).toContain("volume rm krajozbior-pgdata");
      expect(second.stdout).toContain("GOTOWE: pierwsze wdrozenie");
    },
    30_000,
  );

  // N2: a backup or a current-tag means the server once ran with data; never remove the volume.
  for (const [name, mark] of [
    ["a backup file", "backups/daily-20261121T000000Z.sql.age"],
    ["state/current-tag", "state/current-tag"],
  ] as const) {
    bashIt(
      `refuses to remove the volume when ${name} exists`,
      () => {
        const box = initialBox("roles-fail-once");

        expect(box.run().status).toBe(1);
        execFileSync(bash ?? "bash", [
          "-c",
          'mkdir -p "$(dirname "$0/$1")"; echo x >"$0/$1"',
          box.root,
          mark,
        ]);

        const second = box.run();

        expect(second.status).toBe(1);
        expect(second.stdout).toContain("odmawiam usuniecia wolumenu");
        expect(second.docker).not.toContain("volume rm");
      },
      30_000,
    );
  }
});

// The hourly resource check (health-report.sh) with stubbed df, docker and journalctl: the
// application log of the last hour is a sample file. Memory comes from the real /proc/meminfo
// (Git Bash has no MemAvailable), so only the text of the report is asserted, not the exit code.
describe("hourly resource check: daily pool of sign-in codes (health-report.sh)", () => {
  const DF = "printf 'Use%%\\n 10%%\\n'\n";
  const DOCKER = "printf true\n";
  const JOURNALCTL = 'echo "$@" >> "$JOURNAL_SAMPLE.args"\ncat "$JOURNAL_SAMPLE"\n';
  const ALARM_TEXT = "pula dziennych kodow logowania";

  function runReport(journal: string): string {
    const box = sandbox(ENV_PRODUCTION.replace("https://krajozbior.example", ""));
    const sample = join(box.root, "journal.log");

    writeFileSync(sample, journal);
    const result = spawnSync(bash ?? "bash", ["-c", `${WITH_STUBS} bash "$KZ_REPORT"`], {
      encoding: "utf8",
      env: {
        ...process.env,
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        KZ_REPORT: join(SERVER_DIR, "health-report.sh").replaceAll("\\", "/"),
        JOURNAL_SAMPLE: sample,
        STUB_BIN: stubBin({ df: DF, docker: DOCKER, journalctl: JOURNALCTL }),
      },
    });

    const argsFile = `${sample}.args`;
    const args = existsSync(argsFile) ? readFileSync(argsFile, "utf8") : "";

    return `${result.stdout}${result.stderr}\nJOURNALCTL ARGS: ${args}`;
  }

  bashIt("raises an alarm when the application logged the 80% mark", () => {
    const output = runReport(
      `{"event":"auth.otp_global_limit_80","globalLimit":300}\n{"event":"other"}\n`,
    );

    expect(output).toContain("ALARM");
    expect(output).toContain(ALARM_TEXT);
    expect(output).toContain("alarm 1 razy");
  });

  bashIt("looks 65 minutes back, so a late timer leaves no gap", () => {
    const output = runReport(`{"event":"auth.otp_global_limit_80","globalLimit":300}\n`);

    // The stub logs the arguments of every journalctl call; the pool check is the last one.
    expect(output).toContain("--since -65min");
  });

  bashIt("raises an alarm when the application logged the 100% mark too", () => {
    const output = runReport(
      `{"event":"auth.otp_global_limit_80","globalLimit":300}\n{"event":"auth.otp_global_limit_100","globalLimit":300}\n`,
    );

    expect(output).toContain("alarm 2 razy");
  });

  bashIt("says nothing about the pool when the log has no such event", () => {
    const output = runReport(`{"event":"account.deleted"}\n`);

    expect(output).not.toContain(ALARM_TEXT);
  });

  bashIt("raises a separate alarm for the pool of accounts", () => {
    const output = runReport(`{"event":"auth.otp_accounts_limit_80","limit":150}\n`);

    expect(output).toContain("pula kodow dla kont wyczerpana");
    expect(output).toContain("alarm 1 razy");
    expect(output).not.toContain(ALARM_TEXT);
  });

  bashIt("raises a separate alarm for the pool of new addresses", () => {
    const output = runReport(
      `{"event":"auth.otp_new_account_limit_80","limit":100}\n{"event":"auth.otp_new_account_limit_100","limit":100}\n`,
    );

    expect(output).toContain("pula kodow dla nowych adresow wyczerpana");
    expect(output).toContain("alarm 2 razy");
    expect(output).not.toContain("pula kodow dla kont");
  });

  bashIt("counts the codes skipped because a pool or the new-address IP limit was full", () => {
    const output = runReport(
      [
        `{"event":"auth.otp_send_skipped","pool":"new"}`,
        `{"event":"auth.otp_send_skipped","pool":"new_ip"}`,
        `{"event":"auth.otp_send_skipped","pool":"accounts"}`,
        // The per-mailbox limit is ordinary use and does not raise the alarm.
        `{"event":"auth.otp_send_skipped","pool":"sent"}`,
      ].join("\n"),
    );

    expect(output).toContain("pominieto wysylke kodu logowania 3 razy");
  });

  bashIt("does not alarm for codes skipped only by the per-mailbox limit", () => {
    const output = runReport(`{"event":"auth.otp_send_skipped","pool":"sent"}\n`);

    expect(output).not.toContain("pominieto wysylke");
  });
});

// Errors of the application have their own check at healthchecks.io: it sends an e-mail only when
// the state changes, so in one common check a full disk would hide them and they would hide it.
describe("hourly count of application errors (health-report.sh)", () => {
  // Every argument in its own brackets, so a text split into words would show.
  const CURL = 'printf \'[%s]\' "$@" >>"$CURL_LOG"\nprintf \'\\n\' >>"$CURL_LOG"\n';
  const HEALTH_URL = "https://hc.example/health";
  const ERRORS_URL = "https://hc.example/errors";
  // The real line of the application: the script depends on its field names and their order.
  const requestError = (routePath: string) =>
    requestErrorLine(new TypeError("boom"), {
      routerKind: "App Router",
      routePath,
      routeType: "render",
      revalidateReason: undefined,
    });

  function runErrors(
    journal: string[],
    urls = [HEALTH_URL, ERRORS_URL],
    journalctl = 'cat "$JOURNAL_SAMPLE"\n',
  ) {
    const box = sandbox(ENV_PRODUCTION.replace("https://krajozbior.example", ""));
    const sample = join(box.root, "journal.log");
    const curlLog = join(box.root, "curl.log");
    const [health, errors] = urls;

    writeFileSync(sample, `${journal.join("\n")}\n`);
    writeFileSync(
      join(box.root, "healthchecks.env"),
      `HC_HEALTH_URL=${health}\n${errors ? `HC_ERRORS_URL=${errors}\n` : ""}`,
    );
    const result = spawnSync(bash ?? "bash", ["-c", `${WITH_STUBS} bash "$KZ_REPORT"`], {
      encoding: "utf8",
      env: {
        ...process.env,
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        KZ_REPORT: join(SERVER_DIR, "health-report.sh").replaceAll("\\", "/"),
        JOURNAL_SAMPLE: sample,
        CURL_LOG: curlLog.replaceAll("\\", "/"),
        STUB_BIN: stubBin({
          df: "printf 'Use%%\\n 10%%\\n'\n",
          docker: "printf true\n",
          journalctl,
          curl: CURL,
        }),
      },
    });
    const calls = existsSync(curlLog) ? readFileSync(curlLog, "utf8") : "";
    // The address is the last argument of curl.
    const callsTo = (url: string) =>
      calls.split("\n").filter((line) => {
        const address = line.slice(1, -1).split("][").at(-1);

        return address === url || address === `${url}/fail`;
      });

    return {
      output: `${result.stdout}${result.stderr}`,
      healthCalls: callsTo(HEALTH_URL),
      errorCalls: callsTo(ERRORS_URL),
    };
  }

  bashIt("sends a failure with the count and the places at 5 errors in the window", () => {
    const { errorCalls, output } = runErrors([
      requestError("/places/[placeId]"),
      requestError("/places/[placeId]"),
      "Visit request failed: TypeError",
      `{"event":"email.send_failed","reason":"network"}`,
      "card_grant_failed: the card function reported an error, the visit is saved",
      `{"event":"account.deleted"}`,
      "ready in 200ms",
    ]);

    expect(errorCalls).toHaveLength(1);
    expect(errorCalls[0]).toContain(`${ERRORS_URL}/fail`);
    expect(errorCalls[0]).toContain("[--data-raw][bledy aplikacji: 5 w ostatniej godzinie (");
    expect(errorCalls[0]).toContain("2x /places/[placeId]");
    expect(errorCalls[0]).toContain("1x Visit request");
    expect(errorCalls[0]).toContain("1x email.send_failed");
    expect(errorCalls[0]).toContain("1x card_grant_failed");
    expect(output).toContain("ALARM BLEDOW");
  });

  bashIt("sends a success below 5 errors", () => {
    const { errorCalls } = runErrors(Array(4).fill("Sign-in failed: Error"));

    expect(errorCalls).toHaveLength(1);
    expect(errorCalls[0]).not.toContain("/fail");
  });

  bashIt("sends a success when the log is empty", () => {
    const { errorCalls } = runErrors([]);

    expect(errorCalls).toHaveLength(1);
    expect(errorCalls[0]).not.toContain("/fail");
  });

  bashIt("keeps the errors out of the resource check", () => {
    const { healthCalls, output } = runErrors(Array(9).fill("Sign-in failed: Error"));

    expect(healthCalls).toHaveLength(1);
    expect(healthCalls[0]).not.toContain("bledy aplikacji");
    expect(output).not.toMatch(/ALARM: .*bledy/);
  });

  bashIt("sends only names from our own log lines, never the rest of a line", () => {
    const { errorCalls } = runErrors([
      ...Array(5).fill("Sign-in failed: Error"),
      "anna@example.com failed: secret",
      `{"event":"app.request_error","name":"Error","route":"/x;$(touch pwned)","type":"render"}`,
    ]);

    expect(errorCalls[0]).toContain("5x Sign-in");
    expect(errorCalls[0]).not.toMatch(/anna|secret|pwned/);
  });

  bashIt("does not take the text of an error printed by Next.js for our own line", () => {
    const { errorCalls } = runErrors([
      ...Array(5).fill("Sign-in failed: Error"),
      "Anna Nowak failed: cannot read the visit",
      "Anna Nowak failed: Error: cannot read the visit",
      "nowak_failed: cannot read the visit",
    ]);

    expect(errorCalls[0]).toContain("[bledy aplikacji: 5 w ostatniej godzinie (5x Sign-in)]");
  });

  bashIt("counts a thrown value that is not an error", () => {
    const { errorCalls } = runErrors(Array(5).fill("Sign-out failed: unknown error"));

    expect(errorCalls[0]).toContain("5x Sign-out");
  });

  bashIt("counts one failed e-mail once, though the application logs two events", () => {
    const { errorCalls } = runErrors(
      Array(4)
        .fill([
          `{"event":"email.brevo_failed","status":500}`,
          `{"event":"email.send_failed","reason":"unavailable"}`,
        ])
        .flat(),
    );

    expect(errorCalls[0]).not.toContain("/fail");
  });

  bashIt("raises both alarms when the log cannot be read, instead of reporting no errors", () => {
    const { healthCalls, errorCalls, output } = runErrors([], undefined, "exit 1\n");

    expect(errorCalls).toHaveLength(1);
    expect(errorCalls[0]).toContain("/fail");
    expect(errorCalls[0]).toContain("nie moge odczytac dziennika aplikacji");
    expect(healthCalls).toHaveLength(1);
    expect(healthCalls[0]).toContain("/fail");
    expect(output).toMatch(/ALARM: .*nie moge odczytac dziennika aplikacji/);
  });

  // An account without access to the system journal still has its own: journalctl opens that one,
  // finds nothing and ends with 0. Asked for the system journal only, it ends with an error.
  bashIt("raises the alarm when the account may read only its own journal", () => {
    const { healthCalls, errorCalls } = runErrors(
      [],
      undefined,
      'case " $* " in *" --system "*) exit 1 ;; esac\necho "-- No entries --"\n',
    );

    expect(errorCalls[0]).toContain("nie moge odczytac dziennika aplikacji");
    expect(healthCalls[0]).toContain("/fail");
  });

  bashIt("works without the address of the errors check", () => {
    const { healthCalls, errorCalls, output } = runErrors(Array(5).fill("Sign-in failed: Error"), [
      HEALTH_URL,
    ]);

    expect(healthCalls).toHaveLength(1);
    expect(errorCalls).toEqual([]);
    expect(output).toContain("ALARM BLEDOW");
  });

  bashIt("kz_write_healthchecks_env writes the address of the errors check", () => {
    const box = sandbox(ENV_PRODUCTION);
    const result = runLib("kz_write_healthchecks_env", {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      KZ_HC_HEALTH: HEALTH_URL,
      KZ_HC_ERRORS: ERRORS_URL,
    });

    expect(result.status, result.stdout).toBe(0);
    expect(readFileSync(join(box.root, "healthchecks.env"), "utf8")).toBe(
      `HC_HEALTH_URL=${HEALTH_URL}\nHC_ERRORS_URL=${ERRORS_URL}\n`,
    );
  });

  bashIt("kz_write_healthchecks_env writes the address of the photo backup", () => {
    const box = sandbox(ENV_PRODUCTION);
    const result = runLib("kz_write_healthchecks_env", {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      KZ_HC_BACKUP: "https://hc.example/abc",
      KZ_HC_PHOTOS: "https://hc.example/photos",
    });

    expect(result.status, result.stdout).toBe(0);
    expect(readFileSync(join(box.root, "healthchecks.env"), "utf8")).toBe(
      "HC_BACKUP_URL=https://hc.example/abc\nHC_PHOTOS_URL=https://hc.example/photos\n",
    );
  });
});

describe("daily e-mail about new reports (report-digest.sh and its timer)", () => {
  const DOCKER_LOG =
    'printf \'%s\\n\' "$*" >>"$DOCKER_LOG"\ncp "$KRAJOZBIOR_OPS_ENV_FILE" "$ENV_COPY"\n';

  bashIt("runs the operator command with no condition on the hour or the date", () => {
    const box = sandbox(ENV_PRODUCTION);
    const script = join(SERVER_DIR, "report-digest.sh").replaceAll("\\", "/");
    const result = spawnSync(bash ?? "bash", ["-c", `${WITH_STUBS} bash "$SCRIPT"`], {
      encoding: "utf8",
      env: {
        ...process.env,
        SCRIPT: script,
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        // The lock itself: tests/scripts/ops-brevo-key.test.ts.
        STUB_BIN: stubBin({ docker: DOCKER_LOG, flock: "exit 0\n" }),
        DOCKER_LOG: `${box.root}/docker.log`,
        ENV_COPY: `${box.root}/ops-env-copy`,
      },
    });
    const output = `${result.stdout}${result.stderr}`;

    expect(result.status, output).toBe(0);
    expect(readFileSync(join(box.root, "docker.log"), "utf8")).toContain(
      "--profile ops run --rm -T ops npm run --silent reports:digest",
    );
    // The file of the command held the mail key while it ran and is gone afterwards.
    const during = readFileSync(join(box.root, "ops-env-copy"), "utf8");

    expect(during).toContain("BREVO_API_KEY=brevo-key-never-in-ops");
    expect(during).not.toContain("BETTER_AUTH_SECRET");
    expect(existsSync(join(box.run, "ops.env"))).toBe(false);
    expect(output).not.toContain("brevo-key-never-in-ops");

    // The database decides the day and the hour: no clock in the script (comments aside).
    const code = readFileSync(join(SERVER_DIR, "report-digest.sh"), "utf8")
      .split("\n")
      .filter((row) => !row.trimStart().startsWith("#"))
      .join("\n");

    expect(code).not.toMatch(/\bdate\b|\bhour\b|\[\[?\s.*-(ge|le|lt|gt)\b/);
    // A hung job must not keep the lock for good.
    expect(code).toContain("KZ_TIMEOUT=1800 kz_ops reports:digest");
    expect(readFileSync(join(SERVER_DIR, "cleanup-abandoned.sh"), "utf8")).toContain(
      "KZ_TIMEOUT=1800 kz_ops auth:cleanup-abandoned",
    );
  });

  bashIt("kz_bootstrap_timers writes the timer at 07:05 in the Polish zone and enables it", () => {
    const box = sandbox(ENV_PRODUCTION);
    const units = `${box.run}/units`;
    const result = runLib(
      `${WITH_STUBS} . "${join(SERVER_DIR, "bootstrap.sh").replaceAll("\\", "/")}"; mkdir -p "$KZ_SYSTEMD_DIR"; kz_bootstrap_timers`,
      {
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        KZ_SYSTEMD_DIR: units,
        STUB_BIN: stubBin({ systemctl: 'printf \'%s\\n\' "$*" >>"$SYSTEMCTL_LOG"\n' }),
        SYSTEMCTL_LOG: `${box.root}/systemctl.log`,
      },
    );

    expect(result.status, result.stdout).toBe(0);

    const timer = readFileSync(join(units, "krajozbior-report-digest.timer"), "utf8");
    const service = readFileSync(join(units, "krajozbior-report-digest.service"), "utf8");

    expect(timer).toContain("OnCalendar=*-*-* 07:05:00 Europe/Warsaw\n");
    expect(timer).toContain("Persistent=true\n");
    expect(service).toContain("User=deploy\n");
    expect(service).toContain(
      `ExecStart=/bin/bash ${box.root}/src/scripts/ops/server/report-digest.sh\n`,
    );
    // The schedules with spaces of the other timers are kept as they were.
    expect(readFileSync(join(units, "krajozbior-restore-test.timer"), "utf8")).toContain(
      "OnCalendar=Sun *-*-* 04:00:00\n",
    );
    expect(readFileSync(join(units, "krajozbior-cleanup-abandoned.timer"), "utf8")).toContain(
      "OnCalendar=*-*-* 04:30:00\n",
    );

    const calls = readFileSync(join(box.root, "systemctl.log"), "utf8");

    expect(calls).toContain("daemon-reload");
    expect(calls).toMatch(/enable --now .*krajozbior-report-digest\.timer/);
  });
});

// E4-0b2 (spec 5.11.6): archive of the photo volume with a real lib.sh. docker is a stub that
// simulates the one-off container (the incremental state file is a file in STUB_STATE), age is a
// stub that copies its input (a real age is not needed to check names, chains and decisions).
describe("media archive of the photo volume (E4-0b2)", () => {
  const AGE_STUB =
    'out=""\nmode=enc\nwhile [ $# -gt 0 ]; do [ "$1" = "-o" ] && out="$2"; [ "$1" = "-d" ] && mode=dec; last="$1"; shift; done\n' +
    'if [ "$mode" = dec ]; then [ "${AGE_FAIL:-0}" = 1 ] && exit 1; if [ -f "$last" ]; then cat "$last"; else cat; fi; exit 0; fi\n' +
    'if [ -n "$out" ]; then cat >"$out"; else cat; fi\n';
  // The disk of the computer that runs the tests must not decide about the result.
  const DF_STUB =
    'case "$*" in *output=size*) echo "${DISK_BYTES:-1000000000000}" ;; *) echo "${FREE_BYTES:-900000000000}" ;; esac\n';
  const DOCKER_STUB = [
    'echo "$*" >>"$DOCKER_LOG"',
    'case "$*" in "volume inspect "*) [ "${HAS_VOLUME:-1}" = 1 ]; exit ;; esac',
    'case "$*" in',
    '  *" sh state "*) [ -f "$STUB_STATE/snar" ]; exit ;;',
    '  *" sh reset "*) rm -f "$STUB_STATE/snar"; exit 0 ;;',
    '  *" sh full "*) rm -f "$STUB_STATE/snar"; touch "$STUB_STATE/snar"',
    '    [ "${TAR_FAIL:-0}" = 1 ] && { echo boom >&2; exit 1; }',
    "    head -c 1000 /dev/zero | tr '\\0' x; exit 0 ;;",
    '  *" sh incr "*) touch "$STUB_STATE/snar"',
    '    [ -z "${KILL_PID:-}" ] || kill -9 "$KILL_PID"',
    '    [ "${TAR_FAIL:-0}" = 1 ] && { echo boom >&2; exit 1; }',
    "    head -c 1000 /dev/zero | tr '\\0' x; exit 0 ;;",
    '  *" sh count "*)',
    '    if [ -n "${COUNT_SEQ:-}" ]; then',
    '      f="$STUB_STATE/countseq"; [ -f "$f" ] || echo "$COUNT_SEQ" >"$f"',
    '      set -- $(cat "$f"); echo "$1"; shift; echo "$*" >"$f"; exit 0',
    "    fi",
    '    echo "${VOLUME_FILES:-3}"; exit 0 ;;',
    '  *" sh size "*) echo "${VOLUME_BYTES:-1000}"; exit 0 ;;',
    '  *" sh stream "*) tar -cf - -C "$(cygpath -u "$FIXTURE" 2>/dev/null || echo "$FIXTURE")" . ; exit 0 ;;',
    "esac",
    "exit 9",
    "",
  ].join("\n");

  function mediaBox() {
    const box = sandbox(ENV_PRODUCTION);
    const stubState = join(box.root, "stub-state");
    const fixture = join(box.root, "fixture");

    mkdirSync(stubState, { recursive: true });
    mkdirSync(join(box.root, "state"), { recursive: true });
    mkdirSync(join(box.root, "backups"), { recursive: true });
    mkdirSync(fixture, { recursive: true });
    for (const name of ["a.jpg", "b.jpg", "c.jpg"]) writeFileSync(join(fixture, name), name);
    writeFileSync(join(box.root, "backup.pub"), `age1${"q".repeat(58)}\n`);
    writeFileSync(join(box.root, "state", "current-tag"), "abcdef123456\n");

    return {
      ...box,
      backups: join(box.root, "backups"),
      state: join(box.root, "state"),
      fixture,
      env: {
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        STUB_BIN: stubBin({ docker: DOCKER_STUB, age: AGE_STUB, df: DF_STUB }),
        STUB_STATE: stubState,
        DOCKER_LOG: join(box.root, "docker.log"),
        FIXTURE: fixture,
      },
    };
  }

  // One fixed "now" for the whole group: names built twice must be equal.
  const NOW = Date.now();
  const stamp = (daysAgo: number, extraSeconds = 0) => {
    const date = new Date(NOW - daysAgo * 86_400_000 + extraSeconds * 1000);

    return date
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d+Z$/, "")
      .replace("T", "-");
  };
  const list = (dir: string, pattern = /\.tar\.age$/) =>
    readdirSync(dir).filter((n) => pattern.test(n));
  const archiveName = (days: number, kind: "full" | "incr", extra = 0) =>
    `krajozbior-media-${stamp(days, extra)}-${kind}.tar.age`;

  bashIt("names: weekly and a missing state give a full archive, daily an incremental one", () => {
    const box = mediaBox();
    const first = runLib(`${WITH_STUBS} kz_media_archive daily`, box.env);

    expect(first.status, first.stdout).toBe(0);
    expect(list(box.backups)).toEqual([
      expect.stringMatching(/^krajozbior-media-\d{8}-\d{6}-full\.tar\.age$/),
    ]);

    const second = runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, box.env);

    expect(second.status, second.stdout).toBe(0);
    const names = list(box.backups);

    expect(names).toHaveLength(2);
    expect(names.filter((n) => n.endsWith("-incr.tar.age"))).toHaveLength(1);
    expect(runLib(`${WITH_STUBS} sleep 1; kz_media_archive weekly`, box.env).status).toBe(0);
    expect(list(box.backups).filter((n) => n.endsWith("-full.tar.age"))).toHaveLength(2);
    // The dump rotation and the 26-hour alarm see no media archive.
    expect(runLib(`${WITH_STUBS} kz_list_backups`, box.env).stdout.trim()).toBe("");
  });

  bashIt("the container runs without network, as node, with the media volume read-only", () => {
    const box = mediaBox();

    runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env);
    const log = readFileSync(box.env.DOCKER_LOG, "utf8");

    expect(log).toContain("--network none");
    expect(log).toContain("-u node");
    expect(log).toContain("krajozbior-media:/var/lib/krajozbior/media:ro");
    expect(log).toContain("krajozbior-media-backup-state:/var/lib/krajozbior/backup-state");
    expect(log).toContain("krajozbior-app:abcdef123456");
    // The default log driver would write the whole archive, unencrypted, to the Docker directory.
    expect(log).toContain("--log-driver none");
    // A stuck archive must end by itself: systemd starts no new backup while the old one runs.
    expect(log).toMatch(/--entrypoint timeout krajozbior-app:abcdef123456 -k 10 7200 sh -c /);
    // No more rights than the application has, and no image from a public registry.
    expect(log).toContain(
      "--read-only --cap-drop ALL --security-opt no-new-privileges --memory 512m --pull never",
    );
  });

  // Here the stub of docker runs the real script of the container with the real GNU tar. The stub of
  // tar only makes the trouble: a file that grows, shrinks or disappears while the first one is
  // being read (exit status 1) or a file that is not there (exit status 2).
  describe("exit status of tar (N7)", () => {
    const RUN_INNER = [
      'case "$1" in volume) exit 0 ;; esac',
      'unix() { cygpath -u "$1" 2>/dev/null || printf %s "$1"; }',
      'while [ "$1" != "-c" ]; do shift; done',
      'exec sh -c "$2" sh "$4" "$(unix "$STUB_STATE")/snar" "$(unix "$FIXTURE")"',
      "",
    ].join("\n");
    const TAR = [
      'case "$*" in *"-cf -"*) ;; *) exec "$REAL_TAR" "$@" ;; esac',
      'case "${TAR_CASE:-}" in',
      '  changed) exec "$REAL_TAR" --checkpoint=50 --checkpoint-action=exec=\'printf x >>"$FIXTURE/a.jpg"\' "$@" ;;',
      '  shrunk) exec "$REAL_TAR" --sort=name --checkpoint=50 --checkpoint-action=exec=\': >"$FIXTURE/a.jpg"\' "$@" ;;',
      '  removed) exec "$REAL_TAR" --sort=name --checkpoint=50 --checkpoint-action=exec=\'rm -f "$FIXTURE/c.jpg"\' "$@" ;;',
      '  lost-1) exec "$REAL_TAR" --sort=name --checkpoint=50 --checkpoint-action=exec=\'cd "$FIXTURE" && rm -f gone-*\' "$@" ;;',
      '  lost-2) [ -f "$STUB_STATE/missed" ] || { : >"$STUB_STATE/missed"; "$REAL_TAR" "$@" no-such-file; code=$?; cd "$FIXTURE" && rm -f gone-*; exit "$code"; } ;;',
      '  missing) exec "$REAL_TAR" "$@" no-such-file ;;',
      '  missing-once) [ -f "$STUB_STATE/missed" ] || { : >"$STUB_STATE/missed"; exec "$REAL_TAR" "$@" no-such-file; } ;;',
      "esac",
      'exec "$REAL_TAR" "$@"',
      "",
    ].join("\n");
    const REAL = `REAL_TAR="$(command -v tar)"; export REAL_TAR; ${WITH_STUBS}`;

    function realTarBox() {
      const box = mediaBox();

      writeFileSync(join(box.fixture, "a.jpg"), Buffer.alloc(3_000_000));

      return {
        ...box,
        env: {
          ...box.env,
          STUB_BIN: stubBin({ docker: RUN_INNER, age: AGE_STUB, tar: TAR, df: DF_STUB }),
        },
      };
    }

    const names = (box: ReturnType<typeof realTarBox>, file: string) =>
      runLib(`tar -tf - <"$ARCHIVE"`, { ...box.env, ARCHIVE: join(box.backups, file) }).stdout;

    bashIt("a file that changes while it is read does not fail the archive", () => {
      const box = realTarBox();
      const full = runLib(`${REAL} kz_media_archive daily`, { ...box.env, TAR_CASE: "changed" });

      expect(full.status, full.stdout).toBe(0);
      expect(full.stdout).toContain("zmienil sie w trakcie odczytu");
      // The journal goes into the report of -Diagnoza: no names of files.
      expect(full.stdout).not.toContain("a.jpg");
      expect(list(box.backups)).toEqual([expect.stringMatching(/-full\.tar\.age$/)]);
      expect(names(box, list(box.backups)[0])).toContain("./c.jpg");

      // The changed file comes again the next night, the others do not.
      const next = runLib(`${REAL} sleep 1; kz_media_archive daily`, box.env);

      expect(next.status, next.stdout).toBe(0);
      expect(next.stdout).not.toContain("zmienil sie w trakcie odczytu");
      const incremental = list(box.backups).filter((n) => n.endsWith("-incr.tar.age"));

      expect(incremental).toHaveLength(1);
      expect(names(box, incremental[0])).toContain("./a.jpg");
      expect(names(box, incremental[0])).not.toContain("./b.jpg");
    });

    for (const trouble of ["shrunk", "removed"]) {
      bashIt(`a file that is ${trouble} while the archive is made does not fail it`, () => {
        const box = realTarBox();
        const result = runLib(`${REAL} kz_media_archive daily`, {
          ...box.env,
          TAR_CASE: trouble,
        });

        expect(result.status, result.stdout).toBe(0);
        expect(result.stdout).toContain("zmienil sie w trakcie odczytu");
        expect(result.stdout).not.toContain(".jpg");
        const content = names(box, list(box.backups)[0]);

        expect(content).toContain("./b.jpg");
        expect(content.includes("./c.jpg")).toBe(trouble === "shrunk");
      });
    }

    for (const [status, text] of [
      [1, "zmienil sie w trakcie odczytu"],
      [2, "jedna ponowna proba"],
    ] as const) {
      bashIt(`many photos lost during the archive (exit status ${status}): not a good copy`, () => {
        const box = realTarBox();
        const state = (name: string) => readFileSync(join(box.state, name), "utf8").trim();

        for (let n = 1; n <= 9; n += 1) writeFileSync(join(box.fixture, `gone-${n}.jpg`), "x");
        expect(runLib(`${REAL} kz_media_archive weekly`, box.env).status).toBe(0);
        const [good] = list(box.backups);
        const result = runLib(`${REAL} sleep 1; kz_media_archive weekly`, {
          ...box.env,
          TAR_CASE: `lost-${status}`,
        });

        expect(result.status, result.stdout).toBe(1);
        expect(result.stdout).toContain(text);
        expect(result.stdout).toContain("ubylo co najmniej 50% plikow");
        // The archive is saved, but the good one is still the one before.
        const archives = list(box.backups).sort();

        expect(archives).toHaveLength(2);
        expect(names(box, archives[1])).not.toContain("gone-");
        expect([state("media-good-chain"), state("media-file-count")]).toEqual([good, "12"]);
      });
    }

    bashIt("exit status 2 gets one more attempt, always with a full archive", () => {
      const box = realTarBox();

      expect(runLib(`${REAL} kz_media_archive weekly`, box.env).status).toBe(0);
      const result = runLib(`${REAL} sleep 1; kz_media_archive daily`, {
        ...box.env,
        TAR_CASE: "missing-once",
      });

      expect(result.status, result.stdout).toBe(0);
      expect(result.stdout).toContain("jedna ponowna proba");
      // The failed attempt may have moved the state on: an incremental archive now would have a gap.
      const archives = list(box.backups).sort();

      expect(archives).toHaveLength(2);
      expect(archives[1]).toMatch(/-full\.tar\.age$/);
      expect(names(box, archives[1])).toContain("./b.jpg");
      expect(readFileSync(join(box.state, "media-chain-head"), "utf8").trim()).toBe(archives[1]);
      expect(readdirSync(box.backups)).toHaveLength(2);
    });

    bashIt("tmp/ is not in the archive, in the size and in the count; other folders are", () => {
      const box = realTarBox();

      mkdirSync(join(box.fixture, "tmp"));
      mkdirSync(join(box.fixture, "photo", "tmp"), { recursive: true });
      writeFileSync(join(box.fixture, "tmp", "raw.in"), Buffer.alloc(5_000_000));
      writeFileSync(join(box.fixture, "photo", "tmp", "kept.jpg"), "x");
      expect(runLib(`${REAL} kz_media_archive daily`, box.env).status).toBe(0);
      writeFileSync(join(box.fixture, "tmp", "second.in"), "x");
      expect(runLib(`${REAL} sleep 1; kz_media_archive daily`, box.env).status).toBe(0);
      const archives = list(box.backups).sort();

      expect(archives).toHaveLength(2);
      for (const name of archives) expect(names(box, name)).not.toMatch(/\.in|^\.\/tmp/m);
      expect(names(box, archives[0])).toContain("./photo/tmp/kept.jpg");

      const check = runLib(`${REAL} kz_media_restore_check recipient identity`, box.env);

      expect(check.status, check.stdout).toBe(0);
      expect(check.stdout).toContain("w wolumenie=4, w archiwum=4");
      expect(Number(runLib(`${REAL} kz_media_sh size`, box.env).stdout)).toBeLessThan(5_000_000);
    });

    bashIt("a real error of tar still fails the archive and starts a new chain", () => {
      const box = realTarBox();

      expect(runLib(`${REAL} kz_media_archive daily`, box.env).status).toBe(0);
      const failed = runLib(`${REAL} sleep 1; kz_media_archive daily`, {
        ...box.env,
        TAR_CASE: "missing",
      });

      expect(failed.status).toBe(1);
      expect(failed.stdout).toContain("archiwum zdjec nieudane");
      expect(list(box.backups)).toHaveLength(1);
      expect(existsSync(join(box.state, "media-chain-head"))).toBe(false);
    });

    bashIt("the weekly test makes the same difference", () => {
      const box = realTarBox();
      const check = `${REAL} kz_media_restore_check recipient identity`;
      const changed = runLib(check, { ...box.env, TAR_CASE: "changed" });

      expect(changed.status, changed.stdout).toBe(0);
      expect(changed.stdout).toContain("w wolumenie=3, w archiwum=3");
      expect(runLib(check, { ...box.env, TAR_CASE: "missing" }).status).toBe(1);
    });
  });

  bashIt("an interrupted archive starts a new chain, also when tar has saved its state", () => {
    const box = mediaBox();

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    // The script dies (restart of the server) after tar moved the state file on.
    runLib(`${WITH_STUBS} export KILL_PID=$$; sleep 1; kz_media_archive daily`, box.env);
    expect(list(box.backups)).toHaveLength(1);
    expect(existsSync(join(box.env.STUB_STATE, "snar"))).toBe(true);

    expect(runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, box.env).status).toBe(0);
    expect(list(box.backups).filter((n) => n.endsWith("-full.tar.age"))).toHaveLength(2);
    expect(list(box.backups).filter((n) => n.endsWith("-incr.tar.age"))).toHaveLength(0);
  });

  bashIt("rotation removes unfinished files of an interrupted archive after a day", () => {
    const box = mediaBox();
    const stale = `${archiveName(2, "full")}.part`;
    const fresh = `${archiveName(0, "full")}.part`;
    const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);

    for (const name of [stale, fresh]) writeFileSync(join(box.backups, name), "x");
    utimesSync(join(box.backups, stale), twoDaysAgo, twoDaysAgo);
    expect(runLib(`${WITH_STUBS} kz_media_rotate`, box.env).status).toBe(0);

    expect(readdirSync(box.backups)).toEqual([fresh]);
  });

  bashIt("rotation keeps 4 chains, drops chains older than 30 days and orphan incrementals", () => {
    const box = mediaBox();
    const files = [
      archiveName(45, "incr"),
      archiveName(40, "full"),
      archiveName(39, "incr"),
      archiveName(25, "full"),
      archiveName(24, "incr"),
      archiveName(18, "full"),
      archiveName(11, "full"),
      archiveName(10, "incr"),
      archiveName(4, "full"),
      archiveName(3, "incr"),
    ];

    for (const name of files) writeFileSync(join(box.backups, name), "x");
    const result = runLib(`${WITH_STUBS} kz_media_rotate`, box.env);

    expect(result.status, result.stdout).toBe(0);
    // 4 chains remain after the age rule (25, 18, 11 and 4 days; the 40-day one is gone), so the
    // limit of 4 chains drops nothing more.
    expect(list(box.backups).sort()).toEqual(
      [
        archiveName(25, "full"),
        archiveName(24, "incr"),
        archiveName(18, "full"),
        archiveName(11, "full"),
        archiveName(10, "incr"),
        archiveName(4, "full"),
        archiveName(3, "incr"),
      ].sort(),
    );

    writeFileSync(join(box.backups, archiveName(1, "full")), "x");
    runLib(`${WITH_STUBS} kz_media_rotate`, box.env);
    const left = list(box.backups);

    expect(left).not.toContain(archiveName(25, "full"));
    expect(left).not.toContain(archiveName(24, "incr"));
    expect(left.filter((n) => n.endsWith("-full.tar.age"))).toHaveLength(4);
  });

  bashIt("rotation deletes a chain that would be older than 30 days at the next rotation", () => {
    const box = mediaBox();
    const HOUR = 3600;
    const tooOld = [archiveName(28, "full", -19 * HOUR), archiveName(28, "incr", -18 * HOUR)];
    const younger = archiveName(28, "full", -17 * HOUR);

    for (const name of [...tooOld, younger]) writeFileSync(join(box.backups, name), "x");
    const result = runLib(`${WITH_STUBS} kz_media_rotate`, box.env);

    expect(result.status, result.stdout).toBe(0);
    expect(list(box.backups)).toEqual([younger]);
  });

  // The owner's decision: the last good copy of the photos stays, like the last dump (D-86 pt 5).
  bashIt("the newest chain stays whole, however old, until a new full archive is there", () => {
    const box = mediaBox();
    // Two incremental archives after the newest full one belong to its chain.
    const last = [archiveName(40, "full"), archiveName(39, "incr"), archiveName(33, "incr")];

    writeFileSync(join(box.state, "media-file-count"), "3\n");
    for (const name of [archiveName(47, "full"), archiveName(46, "incr"), ...last]) {
      writeFileSync(join(box.backups, name), "x");
    }
    const rotated = runLib(`${WITH_STUBS} kz_media_rotate`, box.env);

    expect(rotated.status, rotated.stdout).toBe(0);
    expect(list(box.backups).sort()).toEqual(last);

    // The first new full archive fails, or is still being made (a .part file).
    const making = `${archiveName(0, "full")}.part`;

    writeFileSync(join(box.backups, making), "x");
    const failed = runLib(`${WITH_STUBS} kz_media_archive weekly`, { ...box.env, TAR_FAIL: "1" });

    expect(failed.status).toBe(1);
    expect(readdirSync(box.backups).sort()).toEqual([...last, making]);

    const good = runLib(`${WITH_STUBS} kz_media_archive daily`, box.env);

    expect(good.status, good.stdout).toBe(0);
    expect(list(box.backups)).toEqual([expect.stringMatching(/-full\.tar\.age$/)]);
    expect(last).not.toContain(list(box.backups)[0]);
  });

  // Reading only the first name of the chain broke the pipe at random (status 141, seen in CI). An
  // output longer than the buffer of a pipe makes it happen every time.
  bashIt("a long chain does not end the archive with a broken pipe", () => {
    const box = mediaBox();
    const full = archiveName(1, "full");

    writeFileSync(join(box.backups, full), "x");
    writeFileSync(join(box.state, "media-file-count"), "3\n");
    const result = runLib(
      [
        WITH_STUBS,
        `kz_media_latest_chain() { printf '%s\\n' "$KZ_BACKUPS/${full}"; printf '%0200000d\\n' 0; }`,
        "kz_media_archive daily",
      ].join("\n"),
      box.env,
    );

    expect(result.status, result.stdout).toBe(0);
  });

  bashIt("a chain over the age limit does not grow: the next daily archive is a full one", () => {
    const box = mediaBox();
    const old = archiveName(40, "full");

    // Everything else says "incremental": the state file and the marker belong to this chain.
    writeFileSync(join(box.backups, old), "x");
    writeFileSync(join(box.state, "media-file-count"), "3\n");
    writeFileSync(join(box.state, "media-chain-head"), `${old}\n`);
    writeFileSync(join(box.env.STUB_STATE, "snar"), "");
    const result = runLib(`${WITH_STUBS} kz_media_archive daily`, box.env);

    expect(result.status, result.stdout).toBe(0);
    expect(list(box.backups)).toEqual([expect.stringMatching(/-full\.tar\.age$/)]);
    expect(list(box.backups)).not.toContain(old);
  });

  // An archive saved with a warning (no photos, too many of them gone) is not a good copy, so it must
  // not push out the last good one, whatever its age and the number of chains.
  describe(
    "the last good chain outlives archives saved with a warning",
    { timeout: 240_000 },
    () => {
      // "Now" is NIGHT: the script goes through many nights in one test. Day 0 is a Sunday.
      const DATE =
        'base="$NIGHT"; args=()\nwhile [ $# -gt 0 ]; do\n' +
        '  if [ "$1" = "-d" ]; then base="$2 $base"; shift; else args+=("$1"); fi; shift\ndone\n' +
        'exec /usr/bin/date -d "$base" "${args[@]}"\n';
      const day = (number: number) =>
        new Date(Date.UTC(2026, 0, 4 + number)).toISOString().slice(0, 10);
      const full = (number: number) =>
        `krajozbior-media-${day(number).replaceAll("-", "")}-031500-full.tar.age`;
      const incr = (number: number) => full(number).replace("-full", "-incr");
      const good = (box: ReturnType<typeof mediaBox>) =>
        readFileSync(join(box.state, "media-good-chain"), "utf8").trim();

      // One backup in each of the nights; returns the exit statuses and the output.
      function nights(
        box: ReturnType<typeof mediaBox>,
        kind: "daily" | "weekly",
        days: number[],
        files: number,
        env: Record<string, string> = {},
        programs: Record<string, string> = {},
      ) {
        const { stdout } = runLib(
          `${WITH_STUBS} export NIGHT; for day in ${days.map(day).join(" ")}; do
          NIGHT="$day 03:15:00 UTC"; code=0; kz_media_archive ${kind} || code=$?; echo "status=$code"
        done`,
          {
            ...box.env,
            STUB_BIN: stubBin({
              docker: DOCKER_STUB,
              age: AGE_STUB,
              df: DF_STUB,
              date: DATE,
              ...programs,
            }),
            VOLUME_FILES: String(files),
            ...env,
          },
        );

        return {
          stdout,
          status: [...stdout.matchAll(/^status=(\d+)$/gm)].map((m) => Number(m[1])),
        };
      }

      const reference = (box: ReturnType<typeof mediaBox>) =>
        readFileSync(join(box.state, "media-file-count"), "utf8").trim();
      const REMOTE = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");

      // `wdroz.ps1 -PotwierdzUbytekZdjec` when the volume has this many files, after the answer "tak" to
      // the same number. The file `busy` stands for the lock of a running backup (Git Bash has no flock).
      function confirm(
        box: ReturnType<typeof mediaBox>,
        files: number,
        env: Record<string, string> = {},
        programs: Record<string, string> = {},
      ): Run {
        writeFileSync(join(box.state, "initialized"), "x\n");

        return runLib(`${WITH_STUBS} . "$REMOTE"; kz_mode_potwierdz_ubytek`, {
          ...box.env,
          STUB_BIN: stubBin({
            docker: DOCKER_STUB,
            flock: '[ ! -e "$KZ_RUN/busy" ]\n',
            ...programs,
          }),
          REMOTE,
          VOLUME_FILES: String(files),
          KZ_IMPORT_PHASE: "apply",
          KZ_LOSS_FILES: String(files),
          ...env,
        });
      }

      bashIt("an empty volume for over a month; the next good full archive takes over", () => {
        const box = mediaBox();

        expect(nights(box, "weekly", [0], 3).status).toEqual([0]);
        expect(nights(box, "daily", [1], 3).status).toEqual([0]);
        // The volume is empty from the second day on: every archive has a warning.
        expect(nights(box, "daily", [2], 0).status).toEqual([1]);
        expect(nights(box, "weekly", [7, 14, 21, 28, 35, 42, 49], 0).status).toEqual(
          Array(7).fill(1),
        );
        // The last good chain is the fifth one, over both limits; the others are rotated as usual.
        const chain = [full(0), incr(1), incr(2)];

        expect(list(box.backups).sort()).toEqual([
          ...chain,
          full(28),
          full(35),
          full(42),
          full(49),
        ]);
        expect(good(box)).toBe(full(0));

        // The photos are back. An incremental archive on top of an empty one does not take over.
        expect(nights(box, "daily", [50], 3).status).toEqual([0]);
        expect(list(box.backups)).toEqual(expect.arrayContaining(chain));
        expect(nights(box, "weekly", [56], 3).status).toEqual([0]);
        expect(good(box)).toBe(full(56));
        for (const name of chain) expect(list(box.backups)).not.toContain(name);
      });

      bashIt("a month of failures and then an empty volume", () => {
        const box = mediaBox();

        expect(nights(box, "weekly", [0], 3).status).toEqual([0]);
        expect(nights(box, "daily", [10, 20, 30, 39], 3, { TAR_FAIL: "1" }).status).toEqual([
          1, 1, 1, 1,
        ]);
        const back = nights(box, "daily", [40], 0);

        expect(back.status).toEqual([1]);
        expect(back.stdout).toContain("nie ma w niej zadnego pliku");
        expect(list(box.backups).sort()).toEqual([full(0), full(40)]);
      });

      bashIt("too many photos gone: an alarm every night until they are back", () => {
        const box = mediaBox();

        expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
        const loss = nights(box, "daily", [40, 41, 42], 5);

        expect(loss.status).toEqual([1, 1, 1]);
        expect(loss.stdout.match(/ALARM: .* ubylo co najmniej 50% plikow$/gm)).toHaveLength(3);
        expect(list(box.backups).sort()).toEqual([full(0), full(40), incr(41), incr(42)]);
        // The full archives of the next Sundays are compared with the same good copy.
        expect(nights(box, "weekly", [47, 54], 5).status).toEqual([1, 1]);
        expect([good(box), reference(box)]).toEqual([full(0), "10"]);
        expect(list(box.backups)).toContain(full(0));

        expect(nights(box, "daily", [55], 10).status).toEqual([0]);
        expect(nights(box, "weekly", [61], 10).status).toEqual([0]);
        expect(good(box)).toBe(full(61));
        expect(list(box.backups)).not.toContain(full(0));
      });

      for (const [title, marker] of [
        ["no marker", undefined],
        ["an empty marker", ""],
        ["a marker of a chain that is gone", full(-60)],
      ] as const) {
        bashIt(`${title}: the newest chain on the disk counts as the good one`, () => {
          const box = mediaBox();
          const chain = [full(0), incr(1)];

          for (const name of [full(-7), ...chain]) writeFileSync(join(box.backups, name), "x");
          if (marker !== undefined) {
            writeFileSync(join(box.state, "media-good-chain"), `${marker}\n`);
          }
          expect(nights(box, "daily", [40], 0).status).toEqual([1]);
          expect(list(box.backups).sort()).toEqual([...chain, full(40)]);
          expect(good(box)).toBe(full(0));
        });
      }

      bashIt("a marker that cannot be saved is an alarm, and nothing is deleted", () => {
        const box = mediaBox();
        const mv = 'case "$*" in *media-good-chain) exit 1 ;; esac\nexec /usr/bin/mv "$@"\n';

        expect(nights(box, "weekly", [0], 3).status).toEqual([0]);
        const failed = nights(box, "weekly", [40], 3, {}, { mv });

        expect(failed.status).toEqual([1]);
        expect(failed.stdout).toContain("ALARM: kopia zdjec zapisana, ale nie udalo sie zapisac");
        expect(list(box.backups).sort()).toEqual([full(0), full(40)]);
        expect(good(box)).toBe(full(0));

        // The same without any marker before: two old chains, and both stay.
        rmSync(join(box.state, "media-good-chain"));
        expect(nights(box, "weekly", [80], 3, {}, { mv }).status).toEqual([1]);
        expect(list(box.backups).sort()).toEqual([full(0), full(40), full(80)]);
      });

      bashIt(
        "the night after a marker that was not saved makes a full archive and saves it",
        () => {
          const box = mediaBox();
          const mv = 'case "$*" in *media-good-chain) exit 1 ;; esac\nexec /usr/bin/mv "$@"\n';

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          expect(nights(box, "weekly", [7], 9, {}, { mv }).status).toEqual([1]);
          // Not a good copy yet, so the number to compare with is still the old one.
          expect([good(box), reference(box)]).toEqual([full(0), "10"]);
          expect(nights(box, "daily", [8], 9).status).toEqual([0]);
          expect([good(box), reference(box)]).toEqual([full(8), "9"]);
        },
      );

      bashIt("a number that was not saved is an alarm, and the next archive is a full one", () => {
        const box = mediaBox();
        const mv = 'case "$*" in *media-file-count) exit 1 ;; esac\nexec /usr/bin/mv "$@"\n';

        expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
        const failed = nights(box, "daily", [1], 30, {}, { mv });

        expect(failed.status).toEqual([1]);
        expect(failed.stdout).toContain("nie udalo sie zapisac liczby plikow do porownania");
        expect(nights(box, "daily", [2], 30).status).toEqual([0]);
        expect([good(box), reference(box)]).toEqual([full(2), "30"]);
      });

      // The first rotation fails once (here: the marker cannot be saved), and the error then passes.
      bashIt("after a failed first rotation an archive with a warning takes nothing over", () => {
        const box = mediaBox();
        const mv =
          'case "$*" in *media-good-chain) [ -e "$STUB_STATE/once" ] || { : >"$STUB_STATE/once"; exit 1; } ;; esac\n' +
          'exec /usr/bin/mv "$@"\n';

        writeFileSync(join(box.backups, full(0)), "x");
        writeFileSync(join(box.state, "media-file-count"), "10\n");
        const failed = nights(box, "daily", [40], 0, {}, { mv });

        expect(failed.status).toEqual([1]);
        expect(failed.stdout).toMatch(/zadnego pliku; nie udalo sie usunac starych archiwow$/m);
        expect(list(box.backups).sort()).toEqual([full(0), full(40)]);
        // Nor in the next nights.
        expect(nights(box, "weekly", [47], 0).status).toEqual([1]);
        expect(good(box)).toBe(full(0));
        expect(list(box.backups)).toContain(full(0));
      });

      bashIt("an empty volume and then one new photo: still an alarm, the good copy stays", () => {
        const box = mediaBox();

        expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
        expect(nights(box, "daily", [38, 39], 0).status).toEqual([1, 1]);
        expect(nights(box, "daily", [40], 1).status).toEqual([1]);
        expect(nights(box, "weekly", [42, 49], 1).status).toEqual([1, 1]);
        expect([good(box), reference(box)]).toEqual([full(0), "10"]);
        expect(list(box.backups)).toContain(full(0));
      });

      bashIt("small losses between two full archives add up", () => {
        const box = mediaBox();

        expect(nights(box, "weekly", [0], 8).status).toEqual([0]);
        // The largest number counts, not the one of the full archive.
        expect(nights(box, "daily", [1], 10).status).toEqual([0]);
        expect(nights(box, "daily", [2], 8).status).toEqual([0]);
        expect(nights(box, "daily", [3], 6).status).toEqual([0]);
        expect(reference(box)).toBe("10");
        expect(nights(box, "daily", [4], 5).status).toEqual([1]);
        // A good full archive sets the number anew.
        expect(nights(box, "weekly", [7], 6).status).toEqual([0]);
        expect([good(box), reference(box)]).toEqual([full(7), "6"]);
      });

      for (const [title, damage] of [
        ["missing", undefined],
        ["empty", ""],
        ["damaged", "1o\n"],
      ] as const) {
        bashIt(`the number to compare with is ${title}: an alarm, nothing good goes`, () => {
          const box = mediaBox();
          const file = join(box.state, "media-file-count");

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          if (damage === undefined) rmSync(file);
          else writeFileSync(file, damage);
          const night = nights(box, "weekly", [40, 47], 1);

          expect(night.status).toEqual([1, 1]);
          expect(night.stdout).toContain("nie wiadomo, ile plikow miala ostatnia dobra kopia");
          expect(good(box)).toBe(full(0));
          expect(list(box.backups)).toContain(full(0));

          // The owner has checked the photos.
          expect(confirm(box, 1).stdout).toContain("GOTOWE: ubytek zdjec potwierdzony");
          expect(nights(box, "daily", [48], 1).status).toEqual([0]);
          expect([good(box), reference(box)]).toEqual([full(48), "1"]);
        });
      }

      bashIt("files are counted after the archive too: more is no alarm, no number is one", () => {
        const added = mediaBox();

        expect(nights(added, "weekly", [0], 10).status).toEqual([0]);
        expect(nights(added, "weekly", [7], 10, { COUNT_SEQ: "10 500" }).status).toEqual([0]);
        expect([good(added), reference(added)]).toEqual([full(7), "10"]);

        const unknown = mediaBox();

        expect(nights(unknown, "weekly", [0], 10).status).toEqual([0]);
        const night = nights(unknown, "weekly", [7], 10, { COUNT_SEQ: "10" });

        expect(night.status).toEqual([1]);
        expect(night.stdout).toContain("nie udalo sie policzyc plikow");
        expect([good(unknown), reference(unknown)]).toEqual([full(0), "10"]);
      });

      for (const kind of ["daily", "weekly"] as const) {
        bashIt(`photos added since the last copy and lost during this one (${kind})`, () => {
          const box = mediaBox();

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          const loss = nights(box, kind, [1], 20, { COUNT_SEQ: "100 20" });

          expect(loss.status).toEqual([1]);
          expect(loss.stdout).toContain("ubylo co najmniej 50% plikow");
          expect(nights(box, kind, [2], 20).status).toEqual([1]);
          expect([good(box), reference(box)]).toEqual([full(0), "100"]);

          // The photos are back.
          expect(nights(box, "daily", [3], 100).status).toEqual([0]);
          expect(nights(box, "weekly", [7], 100).status).toEqual([0]);
          expect([good(box), reference(box)]).toEqual([full(7), "100"]);
        });
      }

      bashIt("photos lost during the first copy: an alarm until the owner confirms", () => {
        const box = mediaBox();

        expect(nights(box, "daily", [0], 20, { COUNT_SEQ: "100 20" }).status).toEqual([1]);
        expect(nights(box, "daily", [1], 20).status).toEqual([1]);
        expect(reference(box)).toBe("100");

        const shown = confirm(box, 20, { KZ_IMPORT_PHASE: "preview", KZ_LOSS_FILES: "" });

        expect(shown.stdout).toContain("kopii: 100, teraz: 20, brakuje: 80\n");
        expect(confirm(box, 20).stdout).toContain("GOTOWE: ubytek zdjec potwierdzony");
        expect(nights(box, "daily", [2], 20).status).toEqual([0]);
        expect([good(box), reference(box)]).toEqual([full(2), "20"]);
      });

      for (const [title, counts] of [
        ["no file is left", "100 0"],
        ["the second number is missing", "100"],
      ] as const) {
        bashIt(`${title} after the archive: the next night still knows the larger number`, () => {
          const box = mediaBox();

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          expect(nights(box, "daily", [1], 20, { COUNT_SEQ: counts }).status).toEqual([1]);
          expect(nights(box, "daily", [2], 20).status).toEqual([1]);
          expect([good(box), reference(box)]).toEqual([full(0), "100"]);
        });
      }

      bashIt("the larger number cannot be saved: the alarm comes back all the same", () => {
        const box = mediaBox();
        const mv = 'case "$*" in *media-file-count) exit 1 ;; esac\nexec /usr/bin/mv "$@"\n';

        expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
        expect(nights(box, "daily", [1], 20, { COUNT_SEQ: "100 20" }, { mv }).status).toEqual([1]);
        const next = nights(box, "daily", [2], 20);

        expect(next.status).toEqual([1]);
        expect(next.stdout).toContain("nie wiadomo, ile plikow miala ostatnia dobra kopia");
        expect(good(box)).toBe(full(0));
      });

      bashIt("photos added before the copy and during it are no alarm", () => {
        const box = mediaBox();

        expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
        expect(nights(box, "daily", [1], 103, { COUNT_SEQ: "100 103" }).status).toEqual([0]);
        expect(reference(box)).toBe("100");
        expect(nights(box, "daily", [2], 103).status).toEqual([0]);
        expect([good(box), reference(box)]).toEqual([full(0), "103"]);
      });

      bashIt("a new server has no false alarm, also when it starts without photos", () => {
        const box = mediaBox();

        expect(nights(box, "daily", [0], 3).status).toEqual([0]);
        expect([good(box), reference(box)]).toEqual([full(0), "3"]);

        const empty = mediaBox();

        expect(nights(empty, "daily", [0], 0).status).toEqual([1]);
        expect(nights(empty, "daily", [1], 5).status).toEqual([0]);
        expect(nights(empty, "weekly", [7], 5).status).toEqual([0]);
        expect([good(empty), reference(empty)]).toEqual([full(7), "5"]);
      });

      // The marker media-last-good: the copy on the owner's computer counts as a good one only when its
      // last archive has this name.
      describe("the newest archive saved without a warning (media-last-good)", () => {
        const lastGood = (box: ReturnType<typeof mediaBox>) =>
          readFileSync(join(box.state, "media-last-good"), "utf8").trim();

        bashIt("a good full archive and good incremental ones move it", () => {
          const box = mediaBox();

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          expect(lastGood(box)).toBe(full(0));
          expect(nights(box, "daily", [1], 10).status).toEqual([0]);
          expect(lastGood(box)).toBe(incr(1));
          expect(nights(box, "daily", [2], 10).status).toEqual([0]);
          expect(lastGood(box)).toBe(incr(2));
        });

        bashIt(
          "a loss in an incremental archive keeps the previous name, night after night",
          () => {
            const box = mediaBox();

            expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
            expect(nights(box, "daily", [1], 10).status).toEqual([0]);
            expect(nights(box, "daily", [2], 5).status).toEqual([1]);
            // The good chain is still the newest one, so it alone does not show the loss.
            expect([good(box), lastGood(box)]).toEqual([full(0), incr(1)]);
            expect(nights(box, "daily", [3], 5).status).toEqual([1]);
            expect(nights(box, "weekly", [7], 5).status).toEqual([1]);
            expect(lastGood(box)).toBe(incr(1));
          },
        );

        bashIt("an empty volume and a failed count keep the previous name", () => {
          const empty = mediaBox();

          expect(nights(empty, "weekly", [0], 10).status).toEqual([0]);
          expect(nights(empty, "daily", [1], 0).status).toEqual([1]);
          expect(lastGood(empty)).toBe(full(0));

          const unknown = mediaBox();

          expect(nights(unknown, "weekly", [0], 10).status).toEqual([0]);
          // Only the first of the two counts succeeds.
          expect(nights(unknown, "daily", [1], 10, { COUNT_SEQ: "10" }).status).toEqual([1]);
          expect(lastGood(unknown)).toBe(full(0));
        });

        bashIt("old archives that cannot be deleted do not take the marker away", () => {
          const box = mediaBox();
          const rm =
            'case "$*" in *krajozbior-media-*.tar.age) exit 1 ;; esac\nexec /usr/bin/rm "$@"\n';

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          // Night 40: the rotation after the archive fails. Night 80: the one before it fails too.
          for (const number of [40, 80]) {
            const night = nights(box, "weekly", [number], 10, {}, { rm });

            expect(night.status).toEqual([1]);
            expect(night.stdout).toContain("nie udalo sie usunac starych archiwow");
            expect(lastGood(box)).toBe(full(number));
          }
        });

        bashIt("a marker that cannot be saved keeps the old name", () => {
          const box = mediaBox();
          const mv = 'case "$*" in *media-last-good) exit 1 ;; esac\nexec /usr/bin/mv "$@"\n';

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          const night = nights(box, "daily", [1], 10, {}, { mv });

          expect(night.status).toEqual([0]);
          expect(night.stdout).toContain("nie udalo sie zapisac, ze to archiwum zdjec jest dobre");
          expect(lastGood(box)).toBe(full(0));
        });
      });

      describe("the owner confirms that photos were deleted on purpose", () => {
        bashIt("deletes no copy; the next archive is a full one and takes over", () => {
          const box = mediaBox();

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          expect(nights(box, "daily", [38], 4).status).toEqual([1]);
          const copies = list(box.backups).sort();
          const confirmed = confirm(box, 4);

          expect(confirmed.status, confirmed.stdout).toBe(0);
          expect(confirmed.stdout).toContain("bylo 10, jest 4");
          expect(confirmed.stdout).toContain("GOTOWE: ubytek zdjec potwierdzony");
          expect(list(box.backups).sort()).toEqual(copies);
          expect([good(box), reference(box)]).toEqual([full(0), "4"]);

          expect(nights(box, "daily", [39], 4).status).toEqual([0]);
          expect(good(box)).toBe(full(39));
          expect(list(box.backups).sort()).toEqual([full(38), full(39)]);
          // Repeated by mistake: there is nothing more to confirm.
          expect(confirm(box, 4).stdout).toContain("nie ma ubytku do potwierdzenia");
        });

        const stateOf = (box: ReturnType<typeof mediaBox>) =>
          Object.fromEntries(
            readdirSync(box.state).map((name) => [
              name,
              readFileSync(join(box.state, name), "utf8"),
            ]),
          );

        bashIt("the preview shows how many files are gone and changes nothing", () => {
          const box = mediaBox();
          const preview = { KZ_IMPORT_PHASE: "preview", KZ_LOSS_FILES: "" };

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          expect(nights(box, "daily", [1], 4).status).toEqual([1]);
          writeFileSync(join(box.state, "initialized"), "x\n");
          const before = stateOf(box);
          const shown = confirm(box, 4, preview);

          expect(shown.status, shown.stdout).toBe(0);
          expect(shown.stdout).toContain(
            "plikow zdjec w ostatniej dobrej kopii: 10, teraz: 4, brakuje: 6\n",
          );
          expect(shown.stdout).not.toContain("potwierdzony");
          expect(stateOf(box)).toEqual(before);

          // The number of the last good copy is lost.
          writeFileSync(join(box.state, "media-file-count"), "1o\n");
          const unknown = confirm(box, 4, preview);

          expect(unknown.status, unknown.stdout).toBe(0);
          expect(unknown.stdout).toContain(
            "plikow zdjec w ostatniej dobrej kopii: nie wiadomo ile, teraz: 4\n",
          );
          expect(reference(box)).toBe("1o");
        });

        bashIt("refuses or does nothing, and changes nothing", () => {
          const box = mediaBox();
          const state = () => stateOf(box);

          // No copy yet.
          const early = confirm(box, 4);

          expect(early.status, early.stdout).toBe(0);
          expect(early.stdout).toContain("nie ma czego potwierdzac");
          expect(existsSync(join(box.state, "media-file-count"))).toBe(false);

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          const before = state();
          const cases: [number, string, Run][] = [
            [0, "nie ma ubytku do potwierdzenia", confirm(box, 6)],
            [3, "pustego wolumenu nie da sie potwierdzic", confirm(box, 0, { KZ_LOSS_FILES: "4" })],
            [3, "nie ma wolumenu zdjec", confirm(box, 4, { HAS_VOLUME: "0" })],
            // More files are gone (or some are back) since the owner saw the number.
            [4, "w podgladzie: 4, teraz: 3", confirm(box, 3, { KZ_LOSS_FILES: "4" })],
            [4, "w podgladzie: 4, teraz: 5", confirm(box, 5, { KZ_LOSS_FILES: "4" })],
            [1, "brak liczby plikow z podgladu", confirm(box, 4, { KZ_LOSS_FILES: "" })],
            [1, "nieznana faza", confirm(box, 4, { KZ_IMPORT_PHASE: "" })],
            [
              1,
              "nie udalo sie policzyc",
              confirm(box, 4, {}, { docker: '[ "$1" = volume ] || exit 9\n' }),
            ],
          ];

          writeFileSync(join(box.run, "busy"), "");
          cases.push([5, "inne polecenie jeszcze trwa: nocna kopia", confirm(box, 4)]);
          for (const [status, text, result] of cases) {
            expect(result.status, result.stdout).toBe(status);
            expect(result.stdout).toContain(text);
            expect(result.stdout).not.toContain("GOTOWE");
          }
          expect(state()).toEqual(before);
        });

        // The real flock, held by another process as during the nightly backup.
        it.skipIf(process.platform === "win32")("the lock of a running backup stops it", () => {
          const box = mediaBox();

          expect(nights(box, "weekly", [0], 10).status).toEqual([0]);
          writeFileSync(join(box.state, "initialized"), "x\n");
          const result = runLib(
            `. "$REMOTE"; ${WITH_STUBS}
            ( kz_media_lock 0; : >"$KZ_RUN/ready"; exec sleep 20 ) >/dev/null 2>&1 &
            holder=$!; until [ -e "$KZ_RUN/ready" ]; do sleep 0.05; done
            for turn in busy free; do
              (kz_mode_potwierdz_ubytek) && code=0 || code=$?
              echo "$turn=$code"; kill "$holder" 2>/dev/null || true; wait "$holder" || true
            done`,
            {
              ...box.env,
              REMOTE,
              VOLUME_FILES: "4",
              KZ_IMPORT_PHASE: "apply",
              KZ_LOSS_FILES: "4",
            },
          );

          expect(result.stdout).toContain("busy=5");
          expect(result.stdout).toContain("free=0");
        });
      });
    },
  );

  // Incremental archives left without their full one would join the older chain that stays, and
  // spoil it.
  describe("a chain is deleted from its newest archive to the full one", () => {
    const chain = [archiveName(40, "full"), archiveName(39, "incr"), archiveName(38, "incr")];
    const newest = archiveName(4, "full");
    // The second photo archive to delete stops the script, or cannot be deleted.
    const rotate = (trouble: string) => {
      const box = mediaBox();
      const rm = `case "$*" in *krajozbior-media-*.tar.age)
        echo x >>"$STUB_STATE/rm"; [ "$(wc -l <"$STUB_STATE/rm")" != 2 ] || { ${trouble}; exit 1; } ;; esac
        exec /usr/bin/rm "$@"\n`;

      for (const name of [...chain, newest]) writeFileSync(join(box.backups, name), "x");
      const result = runLib(`${WITH_STUBS} export KILL_PID=$$; kz_media_rotate`, {
        ...box.env,
        STUB_BIN: stubBin({ rm }),
      });

      expect(result.status).not.toBe(0);

      return box;
    };

    for (const [title, trouble] of [
      ["an interrupted rotation", 'kill -9 "$KILL_PID"'],
      ["an archive that cannot be deleted", ":"],
    ]) {
      bashIt(`${title} leaves a chain without a gap`, () => {
        const box = rotate(trouble);

        expect(list(box.backups).sort()).toEqual([chain[0], chain[1], newest]);
        // The next rotation finishes the work.
        expect(runLib(`${WITH_STUBS} kz_media_rotate`, box.env).status).toBe(0);
        expect(list(box.backups)).toEqual([newest]);
      });
    }
  });

  bashIt("an archive named by hand never takes the place of the newest chain", () => {
    const box = mediaBox();
    const chain = [archiveName(40, "full"), archiveName(39, "incr")];
    const byHand = "krajozbior-media-reczna-kopia-full.tar.age";
    const oldByHand = "krajozbior-media-stara-kopia-full.tar.age";
    const monthAgo = new Date(Date.now() - 40 * 86_400_000);

    for (const name of [...chain, byHand, oldByHand]) writeFileSync(join(box.backups, name), "x");
    utimesSync(join(box.backups, oldByHand), monthAgo, monthAgo);
    const result = runLib(`${WITH_STUBS} kz_media_rotate; kz_media_latest_chain`, box.env);

    expect(result.status, result.stdout).toBe(0);
    expect(list(box.backups).sort()).toEqual([...chain, byHand]);
    expect(result.stdout).not.toContain(byHand);
  });

  // Without its full archive on the list a good chain looks like useless incremental archives.
  bashIt("rotation deletes nothing when the list of archives cannot be read", () => {
    const box = mediaBox();
    const chain = [archiveName(4, "full"), archiveName(3, "incr")];
    const find =
      'case "$*" in *-delete*) exec /usr/bin/find "$@" ;; esac\n/usr/bin/find "$@" | grep -v -e -full\nexit 1\n';

    for (const name of chain) writeFileSync(join(box.backups, name), "x");
    const result = runLib(`${WITH_STUBS} kz_media_rotate`, {
      ...box.env,
      STUB_BIN: stubBin({ find }),
    });

    expect(list(box.backups).sort()).toEqual(chain);
    expect(result.status).toBe(1);
  });

  bashIt("rotation never touches database dumps", () => {
    const box = mediaBox();
    const dump = "krajozbior-20200101-031500-daily.dump.age";

    writeFileSync(join(box.backups, dump), "x");
    runLib(`${WITH_STUBS} kz_media_rotate`, box.env);

    expect(readdirSync(box.backups)).toContain(dump);
  });

  bashIt("a failed archive removes the state file, leaves no file and the next one is full", () => {
    const box = mediaBox();

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    expect(existsSync(join(box.env.STUB_STATE, "snar"))).toBe(true);
    const failed = runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, {
      ...box.env,
      TAR_FAIL: "1",
    });

    expect(failed.status).toBe(1);
    expect(failed.stdout).toContain("archiwum zdjec nieudane");
    expect(existsSync(join(box.env.STUB_STATE, "snar"))).toBe(false);
    expect(readdirSync(box.backups).filter((n) => n.endsWith(".part"))).toEqual([]);
    expect(list(box.backups)).toHaveLength(1);

    expect(runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, box.env).status).toBe(0);
    expect(list(box.backups).filter((n) => n.endsWith("-full.tar.age"))).toHaveLength(2);
  });

  bashIt("without the media volume the step is skipped and writes nothing", () => {
    const box = mediaBox();
    const result = runLib(`${WITH_STUBS} kz_media_archive daily`, { ...box.env, HAS_VOLUME: "0" });

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("pominiete");
    expect(list(box.backups)).toEqual([]);
    expect(existsSync(join(box.state, "media-volume-since"))).toBe(false);
    expect(readFileSync(box.env.DOCKER_LOG, "utf8")).not.toContain(" run ");
  });

  bashIt("the first run that sees the volume writes the marker and never overwrites it", () => {
    const box = mediaBox();

    runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env);
    const marker = join(box.state, "media-volume-since");

    expect(readFileSync(marker, "utf8")).toMatch(/^\d{4}-\d\d-\d\dT/);
    writeFileSync(marker, "2026-01-01T00:00:00Z\n");
    runLib(`${WITH_STUBS} kz_media_mark`, box.env);

    expect(readFileSync(marker, "utf8")).toBe("2026-01-01T00:00:00Z\n");
  });

  // The whole backup.sh; the answer of the database can be switched off. Returns also what went to
  // healthchecks.io.
  function nightly(
    box: ReturnType<typeof mediaBox>,
    env: Record<string, string> = {},
    programs: Record<string, string> = {},
    healthchecks = "HC_BACKUP_URL=https://hc.example/abc\n",
  ) {
    const dockerAll = DOCKER_STUB.replace(
      'case "$*" in "volume inspect "*)',
      'case "$*" in *"pg_dump"*) [ "${DUMP_FAIL:-0}" = 0 ] || exit 1; printf PGDMP; head -c 6000 /dev/zero | tr "\\0" x; exit 0 ;; esac\ncase "$*" in "volume inspect "*)',
    );
    const curlLog = join(box.root, "curl.log");

    writeFileSync(join(box.root, "healthchecks.env"), healthchecks);
    writeFileSync(curlLog, "");
    const script = join(SERVER_DIR, "backup.sh").replaceAll("\\", "/");
    const result = runLib(`${WITH_STUBS} bash "${script}"`, {
      ...box.env,
      STUB_BIN: stubBin({
        docker: dockerAll,
        age: AGE_STUB,
        df: DF_STUB,
        curl: 'echo "$*" >>"$CURL_LOG"\n',
        ...programs,
      }),
      CURL_LOG: curlLog,
      ...env,
    });

    return { ...result, signal: readFileSync(curlLog, "utf8") };
  }

  // Every day is a Sunday for backup.sh: it asks for a full archive.
  const SUNDAY = '[ "$*" != "-u +%u" ] || { echo 7; exit 0; }\nexec /usr/bin/date "$@"\n';
  // A file that cannot be deleted (a disk in the read-only mode, wrong rights).
  const STUBBORN_RM =
    'case "$*" in *krajozbior-media-*.tar.age) echo "rm: cannot remove" >&2; exit 1 ;; esac\nexec /usr/bin/rm "$@"\n';

  bashIt("backup.sh signals fail when the archive fails, but the dump stays", () => {
    const box = mediaBox();
    const result = nightly(box, { TAR_FAIL: "1" });

    expect(result.status).toBe(1);
    expect(result.signal).toContain("/abc/fail");
    expect(result.signal).toContain("kopia zdjec: nieudana; kopia bazy: udana");
    expect(list(box.backups, /\.dump\.age$/)).toHaveLength(1);
    expect(list(box.backups)).toEqual([]);
  });

  bashIt("backup.sh rotates media archives even when the database dump fails (N4)", () => {
    const box = mediaBox();
    const last = archiveName(40, "full");

    for (const name of [archiveName(45, "full"), last]) writeFileSync(join(box.backups, name), "x");
    const result = nightly(box, { DUMP_FAIL: "1" });

    expect(result.status).toBe(1);
    expect(result.signal).toContain("/abc/fail");
    expect(result.signal).toContain("kopia bazy: nieudana; kopia zdjec: pominieta");
    // The newest chain may be the last good copy, so it stays.
    expect(list(box.backups)).toEqual([last]);
  });

  bashIt("backup.sh signals success without a text when both backups are good", () => {
    const result = nightly(mediaBox());

    expect(result.status, result.stdout).toBe(0);
    expect(result.signal).toContain("https://hc.example/abc");
    expect(result.signal).not.toMatch(/fail|kopia/);
  });

  // healthchecks.io sends an e-mail only when the state changes, so in one common check a lasting
  // failure of the photos would hide a failure of the database (D-86 pt 5).
  describe("own address of the photo backup (HC_PHOTOS_URL)", () => {
    const TWO_ADDRESSES =
      "HC_BACKUP_URL=https://hc.example/abc\nHC_PHOTOS_URL=https://hc.example/photos\n";
    const signals = (env: Record<string, string>) => {
      const result = nightly(mediaBox(), env, {}, TWO_ADDRESSES);
      const lines = result.signal.split("\n").filter(Boolean);

      expect(result.stdout).not.toContain("hc.example");

      return {
        status: result.status,
        database: lines.filter((line) => /\/abc(\/fail)?$/.test(line)),
        photos: lines.filter((line) => /\/photos(\/fail)?$/.test(line)),
      };
    };

    bashIt("a failed photo archive leaves the signal of the database green", () => {
      const { status, database, photos } = signals({ TAR_FAIL: "1" });

      expect(status).toBe(1);
      expect(database).toHaveLength(1);
      expect(database[0]).not.toContain("fail");
      expect(photos).toHaveLength(1);
      expect(photos[0]).toContain("/photos/fail");
      expect(photos[0]).toContain("kopia zdjec: nieudana");
    });

    bashIt(
      "a failed dump goes to the address of the database, the skipped photos to theirs",
      () => {
        const { status, database, photos } = signals({ DUMP_FAIL: "1" });

        expect(status).toBe(1);
        expect(database).toHaveLength(1);
        expect(database[0]).toContain("/abc/fail");
        expect(database[0]).toContain("kopia bazy: nieudana");
        expect(database[0]).not.toContain("zdjec");
        expect(photos).toHaveLength(1);
        expect(photos[0]).toContain("/photos/fail");
        expect(photos[0]).toContain("kopia zdjec: pominieta");
      },
    );

    // The archive can take hours or be killed; the database must not wait for it.
    bashIt("the signal of the database goes out before the photo archive starts", () => {
      const box = mediaBox();
      const curl = 'echo "$*" >>"$CURL_LOG"\necho "signal $*" >>"$DOCKER_LOG"\n';
      const result = nightly(box, {}, { curl }, TWO_ADDRESSES);
      const log = readFileSync(box.env.DOCKER_LOG, "utf8").split("\n");
      const database = log.findIndex((line) => line.startsWith("signal ") && line.endsWith("/abc"));
      const archive = log.findIndex((line) => line.includes(" sh full "));
      const photos = log.findIndex(
        (line) => line.startsWith("signal ") && line.endsWith("/photos"),
      );

      expect(result.status, result.stdout).toBe(0);
      expect(database).toBeGreaterThan(-1);
      expect(archive).toBeGreaterThan(database);
      expect(photos).toBeGreaterThan(archive);
    });

    bashIt("with the address of the photos only, its signal names also the failed dump", () => {
      const { status, signal } = nightly(
        mediaBox(),
        { DUMP_FAIL: "1" },
        {},
        "HC_PHOTOS_URL=https://hc.example/photos\n",
      );

      expect(status).toBe(1);
      expect(signal.split("\n").filter(Boolean)).toHaveLength(1);
      expect(signal).toContain("/photos/fail");
      expect(signal).toContain("kopia bazy: nieudana; kopia zdjec: pominieta");
    });

    bashIt("two good backups send a success to both addresses", () => {
      const { status, database, photos } = signals({});

      expect(status).toBe(0);
      expect(database).toHaveLength(1);
      expect(photos).toHaveLength(1);
      expect([...database, ...photos].join()).not.toMatch(/fail|kopia/);
    });

    // The weekly test: age-keygen and the check of the dump are not the subject here.
    const weekly = (healthchecks: string, env: Record<string, string>) => {
      const box = mediaBox();
      const curlLog = join(box.root, "curl.log");
      const script = readFileSync(join(SERVER_DIR, "restore-test.sh"), "utf8").replace(
        /^\. .*lib\.sh"$/m,
        '. "$KZ_LIB"\nkz_dump_encrypted() { :; }\nkz_restore_check() { [ "${DB_FAIL:-0}" = 0 ]; }\n' +
          'kz_media_restore_check() { [ "${PHOTOS_FAIL:-0}" = 0 ]; }',
      );

      writeFileSync(join(box.root, "healthchecks.env"), healthchecks);
      writeFileSync(join(box.root, "restore-test-under-test.sh"), script);
      writeFileSync(curlLog, "");
      const result = runLib(`${WITH_STUBS} bash "$KZ_ROOT/restore-test-under-test.sh"`, {
        ...box.env,
        STUB_BIN: stubBin({
          "age-keygen": "echo age1test\n",
          curl: 'echo "${@: -1}" >>"$CURL_LOG"\n',
        }),
        CURL_LOG: curlLog,
        ...env,
      });

      return {
        status: result.status,
        output: result.stdout,
        addresses: readFileSync(curlLog, "utf8").split("\n").filter(Boolean),
      };
    };
    const RESTORE = "HC_RESTORE_URL=https://hc.example/restore\n";
    const PHOTOS = "HC_PHOTOS_URL=https://hc.example/photos\n";

    bashIt("the weekly test of the photos fails on their address, not on the database one", () => {
      const photos = weekly(RESTORE + PHOTOS, { PHOTOS_FAIL: "1" });

      expect(photos.status).toBe(1);
      expect(photos.addresses).toEqual([
        "https://hc.example/restore",
        "https://hc.example/photos/fail",
      ]);
      expect(photos.output).not.toContain("hc.example");

      const database = weekly(RESTORE + PHOTOS, { DB_FAIL: "1" });

      expect(database.status).toBe(1);
      expect(database.addresses).toEqual(["https://hc.example/restore/fail"]);
    });

    // A success here would turn off the alarm of the nightly backup made 45 minutes earlier.
    bashIt("a good weekly test sends nothing to the address of the photos", () => {
      const result = weekly(RESTORE + PHOTOS, {});

      expect(result.status, result.output).toBe(0);
      expect(result.addresses).toEqual(["https://hc.example/restore"]);
    });

    bashIt("without the address the weekly test uses the common one, as before", () => {
      const result = weekly(RESTORE, { PHOTOS_FAIL: "1" });

      expect(result.status).toBe(1);
      expect(result.addresses).toEqual(["https://hc.example/restore/fail"]);
    });
  });

  bashIt("an old archive that cannot be deleted is an error with a signal", () => {
    const box = mediaBox();
    const old = archiveName(45, "full");

    writeFileSync(join(box.backups, old), "x");
    writeFileSync(join(box.state, "media-file-count"), "3\n");
    const saved = nightly(box, {}, { rm: STUBBORN_RM });

    expect(saved.status).toBe(1);
    expect(saved.signal).toContain("/abc/fail");
    expect(saved.signal).toContain("zapisana; nie udalo sie usunac starych archiwow");
    // The new archive is there all the same.
    expect(list(box.backups)).toHaveLength(2);

    // Also when there is nothing to archive, and when the dump fails.
    const noVolume = mediaBox();

    for (const name of [old, archiveName(4, "full")]) {
      writeFileSync(join(noVolume.backups, name), "x");
    }
    const skipped = nightly(noVolume, { HAS_VOLUME: "0" }, { rm: STUBBORN_RM });

    expect(skipped.status).toBe(1);
    expect(skipped.signal).toContain("nie udalo sie usunac starych archiwow");
    expect(nightly(box, { DUMP_FAIL: "1" }, { rm: STUBBORN_RM }).signal).toContain(
      "kopia zdjec: pominieta, nie udalo sie usunac starych archiwow",
    );
  });

  bashIt("a volume that was there and is gone is an error, not a skipped step", () => {
    const box = mediaBox();

    writeFileSync(join(box.state, "media-volume-since"), "2026-01-01T00:00:00Z\n");
    const result = nightly(box, { HAS_VOLUME: "0" });

    expect(result.status).toBe(1);
    expect(result.signal).toContain("/abc/fail");
    expect(result.signal).toContain("wolumen zdjec zniknal");
    expect(list(box.backups, /\.dump\.age$/)).toHaveLength(1);

    const check = runLib(`${WITH_STUBS} kz_media_restore_check recipient identity`, {
      ...box.env,
      HAS_VOLUME: "0",
    });

    expect(check.status).toBe(1);
    expect(check.stdout).toContain("zniknal");
  });

  // The owner's limits: 20% and 20 photos (40 files) together, or half of the files, or none left. The
  // archive is always saved. `limit` is the one named in the warning; without it there is no warning.
  describe("how many photos may be gone since the last good copy", () => {
    const night = (before: number, files: number, env: Record<string, string> = {}) => {
      const box = mediaBox();

      writeFileSync(join(box.state, "media-file-count"), `${before}\n`);
      const result = nightly(box, { VOLUME_FILES: String(files), ...env });

      expect(list(box.backups), result.stdout).toHaveLength(1);

      return { ...result, next: readFileSync(join(box.state, "media-file-count"), "utf8").trim() };
    };

    for (const [before, files, limit, env] of [
      [500, 401, undefined, {}],
      [500, 400, "20%", {}],
      [200, 161, undefined, {}],
      [200, 160, "20%", {}],
      [100, 61, undefined, {}],
      [100, 60, "20%", {}],
      // 20 files are not 20 photos.
      [50, 30, undefined, {}],
      [10, 6, undefined, {}],
      [10, 5, "50%", {}],
      // The limits have one place, and the message follows it.
      [500, 450, "10%", { KZ_MEDIA_LOSS_PERCENT: "10" }],
    ] as [number, number, string | undefined, Record<string, string>][]) {
      const title = limit === undefined ? "no warning" : `a warning (${limit})`;

      bashIt(`${before} -> ${files} ${JSON.stringify(env)}: ${title}`, () => {
        const result = night(before, files, env);

        if (limit === undefined) {
          expect(result.status, result.stdout).toBe(0);
          expect(result.signal).not.toContain("fail");
          expect(result.next).toBe(String(files));

          return;
        }
        expect(result.status, result.stdout).toBe(1);
        expect(result.signal).toContain("/abc/fail");
        expect(result.signal).toContain(
          `od ostatniej dobrej kopii ubylo co najmniej ${limit} plikow`,
        );
        // No numbers of photos outside the server.
        const text = /--data-raw (.*) https:/.exec(result.signal)?.[1];

        expect(text).toContain("kopia zdjec");
        expect(text).not.toMatch(new RegExp(`\\b(${before}|${files})\\b`));
        expect(result.next).toBe(String(before));
      });
    }

    bashIt("an empty volume: a warning, also when there were no photos before", () => {
      for (const before of [0, 500]) {
        const result = night(before, 0);

        expect(result.status).toBe(1);
        expect(result.signal).toContain("nie ma w niej zadnego pliku");
        expect(result.next).toBe(String(before));
      }
    });
  });

  // One lock for the nightly backup and `wdroz.ps1 -PotwierdzUbytekZdjec`. Git Bash has no flock.
  bashIt("backup.sh takes the lock before the dump, and a busy one stops only the photos", () => {
    const flock = 'echo "flock $*" >>"$DOCKER_LOG"\n[ ! -e "$KZ_RUN/busy" ]\n';
    const free = mediaBox();
    const result = nightly(free, {}, { flock });
    const log = readFileSync(free.env.DOCKER_LOG, "utf8").split("\n");

    expect(result.status, result.stdout).toBe(0);
    expect(log.filter((line) => line.startsWith("flock "))).toEqual(["flock -w 0 8"]);
    expect(log.indexOf("flock -w 0 8")).toBeLessThan(
      log.findIndex((line) => line.includes("pg_dump")),
    );

    const box = mediaBox();

    writeFileSync(join(box.run, "busy"), "");
    const busy = nightly(box, {}, { flock });

    expect(busy.status).toBe(1);
    expect(busy.signal).toContain("trwa inna kopia zdjec albo potwierdzenie ubytku");
    expect(busy.signal).toContain("kopia bazy: udana");
    expect(list(box.backups, /\.dump\.age$/)).toHaveLength(1);
    expect(list(box.backups)).toEqual([]);
  });

  bashIt("-OdtworzKopie without any archive is an information, not an error", () => {
    const box = mediaBox();
    const result = runLib(`${WITH_STUBS} kz_media_chain_report "$KZ_RUN/none.key"`, box.env);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("Brak archiwum zdjec");
    expect(result.stdout).not.toContain("BLAD");
  });

  bashIt("-OdtworzKopie counts files of the newest chain only, and fails on a bad archive", () => {
    const box = mediaBox();
    const tarPath = join(box.root, "sample.tar");

    execFileSync(bash ?? "bash", [
      "-c",
      'tar -cf "$(cygpath -u "$0" 2>/dev/null || echo "$0")" -C "$(cygpath -u "$1" 2>/dev/null || echo "$1")" .',
      tarPath,
      box.fixture,
    ]);
    const tar = readFileSync(tarPath);

    for (const name of [
      archiveName(9, "full"),
      archiveName(8, "incr"),
      archiveName(2, "full"),
      archiveName(1, "incr"),
    ]) {
      writeFileSync(join(box.backups, name), tar);
    }
    const result = runLib(`${WITH_STUBS} kz_media_chain_report "$KZ_RUN/k.key"`, box.env);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(`${archiveName(2, "full")}: plikow=3`);
    expect(result.stdout).toContain(`${archiveName(1, "incr")}: plikow=3`);
    expect(result.stdout).not.toContain(archiveName(9, "full"));

    const broken = runLib(`${WITH_STUBS} kz_media_chain_report "$KZ_RUN/k.key"`, {
      ...box.env,
      AGE_FAIL: "1",
    });

    expect(broken.status).toBe(1);
  });

  bashIt("restore test compares the file counts of the volume and the archive", () => {
    const box = mediaBox();
    const ok = runLib(`${WITH_STUBS} kz_media_restore_check recipient identity`, box.env);

    expect(ok.status, ok.stdout).toBe(0);
    expect(ok.stdout).toContain("w wolumenie=3, w archiwum=3");

    const different = runLib(`${WITH_STUBS} kz_media_restore_check recipient identity`, {
      ...box.env,
      VOLUME_FILES: "4",
    });

    expect(different.status).toBe(1);
    expect(readdirSync(box.backups)).toEqual([]);
  });

  bashIt(
    "restore test accepts a count between two measurements when the volume changes (S4)",
    () => {
      const box = mediaBox();
      const result = runLib(`${WITH_STUBS} kz_media_restore_check recipient identity`, {
        ...box.env,
        COUNT_SEQ: "2 3",
      });

      expect(result.status, result.stdout).toBe(0);
      expect(result.stdout).toContain("zmienil sie w trakcie testu");

      const outside = runLib(`${WITH_STUBS} kz_media_restore_check recipient identity`, {
        ...box.env,
        COUNT_SEQ: "4 5",
      });

      expect(outside.status).toBe(1);
    },
  );

  bashIt("without a chain-head marker the next archive is full, not incremental (S1)", () => {
    const box = mediaBox();

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    expect(readFileSync(join(box.state, "media-chain-head"), "utf8").trim()).toBe(
      list(box.backups)[0],
    );
    rmSync(join(box.state, "media-chain-head"));
    expect(runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, box.env).status).toBe(0);
    expect(list(box.backups).filter((n) => n.endsWith("-full.tar.age"))).toHaveLength(2);
    expect(list(box.backups).filter((n) => n.endsWith("-incr.tar.age"))).toHaveLength(0);
  });

  bashIt("a marker naming another archive forces a full archive (S1)", () => {
    const box = mediaBox();

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    writeFileSync(
      join(box.state, "media-chain-head"),
      "krajozbior-media-20200101-000000-full.tar.age\n",
    );
    expect(runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, box.env).status).toBe(0);
    expect(list(box.backups).filter((n) => n.endsWith("-full.tar.age"))).toHaveLength(2);
  });

  bashIt("a vanished chain with the state file still present gives a full archive (S1)", () => {
    const box = mediaBox();

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    for (const name of list(box.backups)) rmSync(join(box.backups, name));
    expect(existsSync(join(box.env.STUB_STATE, "snar"))).toBe(true);
    expect(runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, box.env).status).toBe(0);
    expect(list(box.backups)).toEqual([expect.stringMatching(/-full\.tar\.age$/)]);
  });

  bashIt("a failure removes the chain-head marker (S1)", () => {
    const box = mediaBox();

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    expect(existsSync(join(box.state, "media-chain-head"))).toBe(true);
    runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, { ...box.env, TAR_FAIL: "1" });
    expect(existsSync(join(box.state, "media-chain-head"))).toBe(false);
  });

  bashIt(
    "rotation runs first, so a chain older than 30 days goes even when the archive fails (S2)",
    () => {
      const box = mediaBox();
      const younger = archiveName(20, "full");

      for (const name of [archiveName(40, "full"), archiveName(39, "incr"), younger]) {
        writeFileSync(join(box.backups, name), "x");
      }
      const result = runLib(`${WITH_STUBS} kz_media_archive daily`, { ...box.env, TAR_FAIL: "1" });

      expect(result.status).toBe(1);
      expect(list(box.backups)).toEqual([younger]);
    },
  );

  bashIt("rotation also runs when the volume is missing (S2)", () => {
    const box = mediaBox();

    const younger = archiveName(20, "full");

    for (const name of [archiveName(40, "full"), younger]) {
      writeFileSync(join(box.backups, name), "x");
    }
    const result = runLib(`${WITH_STUBS} kz_media_archive daily`, { ...box.env, HAS_VOLUME: "0" });

    expect(result.status).toBe(0);
    expect(list(box.backups)).toEqual([younger]);
  });

  // The volume and a fifth more (1200) and 15% of the disk for the database (1500).
  const DISK = { VOLUME_BYTES: "1000", DISK_BYTES: "10000" };

  bashIt("a full archive is skipped with an alarm when there is not enough free space (S3)", () => {
    const box = mediaBox();
    const archive = `${WITH_STUBS} kz_media_archive weekly`;
    const result = runLib(archive, { ...box.env, ...DISK, FREE_BYTES: "2699" });

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("ALARM: za malo miejsca");
    expect(result.stdout).toContain("wolne=2699 B, potrzeba=2700 B");
    expect(list(box.backups)).toEqual([]);
    expect(readFileSync(box.env.DOCKER_LOG, "utf8")).not.toContain(" sh full ");

    const enough = runLib(archive, { ...box.env, ...DISK, FREE_BYTES: "2700" });

    expect(enough.status, enough.stdout).toBe(0);
    expect(list(box.backups)).toHaveLength(1);
  });

  bashIt("the same limit applies to incremental archives, every night until there is space", () => {
    const box = mediaBox();
    const daily = `${WITH_STUBS} sleep 1; kz_media_archive daily`;

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    for (let night = 0; night < 2; night += 1) {
      const full = runLib(daily, { ...box.env, ...DISK, FREE_BYTES: "2699" });

      expect(full.status, full.stdout).toBe(1);
      expect(full.stdout).toContain("ALARM: za malo miejsca");
    }
    expect(list(box.backups)).toHaveLength(1);

    // Nothing was lost in between, so the chain goes on.
    expect(runLib(daily, { ...box.env, ...DISK, FREE_BYTES: "2700" }).status).toBe(0);
    expect(list(box.backups).filter((n) => n.endsWith("-incr.tar.age"))).toHaveLength(1);
  });

  bashIt("a full archive skipped for lack of space stays due the next night", () => {
    const box = mediaBox();

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    const skipped = nightly(box, { ...DISK, FREE_BYTES: "2699" }, { date: SUNDAY });

    expect(skipped.status).toBe(1);
    expect(skipped.signal).toContain("kopia zdjec: pominieta, za malo miejsca na dysku");
    expect(runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, box.env).status).toBe(0);
    expect(list(box.backups).filter((n) => n.endsWith("-full.tar.age"))).toHaveLength(2);
  });

  bashIt("a full archive stays due also when the size of the volume cannot be read", () => {
    const box = mediaBox();

    expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(0);
    // No digits in the answer of the container.
    const failed = nightly(box, { VOLUME_BYTES: "?" }, { date: SUNDAY });

    expect(failed.status).toBe(1);
    expect(failed.stdout).toContain("nie da sie odczytac rozmiaru wolumenu");
    expect(runLib(`${WITH_STUBS} sleep 1; kz_media_archive daily`, box.env).status).toBe(0);
    expect(list(box.backups).filter((n) => n.endsWith("-full.tar.age"))).toHaveLength(2);
  });

  bashIt("restore test is skipped without the volume", () => {
    const box = mediaBox();
    const result = runLib(`${WITH_STUBS} kz_media_restore_check recipient identity`, {
      ...box.env,
      HAS_VOLUME: "0",
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("pominiety");
  });

  // restore-media.sh with the real GNU tar, cp and mv. docker is a stub that keeps every volume in
  // a folder of VOLS and runs the command of the container on these folders.
  describe("bringing lost photos back (restore-media.sh)", { timeout: 120_000 }, () => {
    const VOLUMES_DOCKER = [
      'echo "$*" >>"$DOCKER_LOG"',
      'vols="$(cygpath -u "$VOLS" 2>/dev/null || printf %s "$VOLS")"',
      'case "$1 $2" in',
      '  "volume inspect") [ -d "$vols/$3" ]; exit ;;',
      '  "volume create") mkdir "$vols/$3"; exit ;;',
      '  "volume rm") rm -r "$vols/$3"; exit ;;',
      "esac",
      "names=(); paths=()",
      'while [ "$1" != "--entrypoint" ]; do',
      '  if [ "$1" = "-v" ]; then',
      '    IFS=: read -r name path _ <<<"$2"; names+=("$name"); paths+=("$path"); mkdir -p "$vols/$name"; shift',
      "  fi",
      "  shift",
      "done",
      "shift 6 # --entrypoint timeout IMAGE -k 10 SECONDS",
      "args=()",
      'for arg in "$@"; do',
      '  for i in "${!paths[@]}"; do',
      '    case "$arg" in "${paths[$i]}" | "${paths[$i]}"/*) arg="$vols/${names[$i]}${arg#"${paths[$i]}"}"; break ;; esac',
      "  done",
      '  args+=("$arg")',
      "done",
      'exec "${args[@]}"',
      "",
    ].join("\n");
    // The key must come on standard input (`-i -`); AGE_FAIL_ON is an archive damaged in the middle.
    const KEY_AGE = [
      'case "$*" in "-d -i - "*)',
      '  read -r key; [ "$key" = "$TEST_KEY" ] || exit 1',
      '  [ "$(basename "$4")" != "${AGE_FAIL_ON:-}" ] || { head -c 700 "$4"; exit 1; }',
      '  cat "$4"; exit 0 ;;',
      "esac",
      AGE_STUB,
    ].join("\n");
    const KEY = `AGE-SECRET-KEY-1${"Q".repeat(58)}`;
    const RESTORE = `${WITH_STUBS} printf '%s\\n' "$TEST_KEY" | bash "$SCRIPT"`;

    // A chain of a full archive and two incremental ones: b.jpg was deleted after the first night,
    // c.jpg and d.jpg came on the second and the third. Made once, every test works on a copy.
    let made: string | undefined;

    function chainBox() {
      const box = mediaBox();
      const vols = join(box.root, "vols");
      const media = join(vols, "krajozbior-media");
      const programs = { docker: VOLUMES_DOCKER, age: KEY_AGE, df: DF_STUB };
      const env = {
        ...box.env,
        STUB_BIN: stubBin(programs),
        VOLS: vols,
        TEST_KEY: KEY,
        SCRIPT: join(SERVER_DIR, "restore-media.sh").replaceAll("\\", "/"),
      };
      const put = (name: string, text = name) => {
        mkdirSync(join(media, "place", name), { recursive: true });
        writeFileSync(join(media, "place", name, "main.jpg"), text);
      };
      const read = (name: string) => {
        const file = join(media, "place", name, "main.jpg");

        return existsSync(file) ? readFileSync(file, "utf8") : undefined;
      };
      const night = () => {
        const result = runLib(`${WITH_STUBS} kz_media_archive daily; sleep 1`, env);

        expect(result.status, result.stdout).toBe(0);
      };

      if (made === undefined) {
        put("a");
        put("b");
        night();
        rmSync(join(media, "place", "b"), { recursive: true });
        put("c");
        night();
        put("d");
        night();
        made = join(box.root, "..", "made");
        for (const name of ["backups", "vols"]) {
          cpSync(join(box.root, name), join(made, name), { recursive: true });
        }
      } else {
        cpSync(made, box.root, { recursive: true });
        writeFileSync(join(box.state, "media-file-count"), "3\n");
      }
      const archives = list(box.backups).sort();

      expect(archives.map((n) => n.replace(/.*-(\w+)\.tar\.age$/, "$1"))).toEqual([
        "full",
        "incr",
        "incr",
      ]);

      return { ...box, vols, media, programs, env, put, read, archives };
    }

    bashIt("adds only the missing files; newer and changed ones stay", () => {
      const box = chainBox();

      rmSync(join(box.media, "place", "a"), { recursive: true });
      box.put("c", "changed after the archive");
      box.put("e", "newer than the archive");
      const result = runLib(RESTORE, box.env);

      expect(result.status, result.stdout).toBe(0);
      expect(box.read("a")).toBe("a");
      expect(box.read("c")).toBe("changed after the archive");
      expect(box.read("d")).toBe("d");
      expect(box.read("e")).toBe("newer than the archive");
      // Deleted while the chain was being made, so the chain does not bring it back.
      expect(box.read("b")).toBeUndefined();
      expect(result.stdout).toContain("przywrocono brakujacych plikow: 1;");
      // The volume of the restore is gone, and the key was never written or passed on.
      expect(readdirSync(box.vols).sort()).toEqual([
        "krajozbior-media",
        "krajozbior-media-backup-state",
      ]);
      const log = readFileSync(box.env.DOCKER_LOG, "utf8");

      expect(result.stdout).not.toContain(KEY);
      expect(log).not.toContain(KEY);
      // With a real flock (Linux) the empty file of the lock stays; nothing else may be left here.
      expect(readdirSync(box.run).filter((name) => name !== "media.lock")).toEqual([]);
      if (existsSync(join(box.run, "media.lock"))) {
        expect(readFileSync(join(box.run, "media.lock"), "utf8")).toBe("");
      }
      // Never unpacked onto the volume of the service, always without network and log.
      for (const line of log.split("\n").filter((l) => l.includes(" tar -x "))) {
        expect(line).toMatch(/-v krajozbior-media-restore-\d{14}:\/var\/lib\/krajozbior\/media /);
        expect(line).toContain("--network none --log-driver none -u node");
      }
    });

    bashIt("brings everything back when the whole volume is lost", () => {
      const box = chainBox();

      rmSync(box.media, { recursive: true });
      const result = runLib(RESTORE, box.env);

      expect(result.status, result.stdout).toBe(0);
      expect([box.read("a"), box.read("b"), box.read("c"), box.read("d")]).toEqual([
        "a",
        undefined,
        "c",
        "d",
      ]);
    });

    bashIt("a damaged archive changes nothing; a name ends the chain before it", () => {
      const box = chainBox();
      const damaged = { ...box.env, AGE_FAIL_ON: box.archives[2] };

      for (const name of ["a", "c", "d"]) {
        rmSync(join(box.media, "place", name), { recursive: true });
      }
      const failed = runLib(RESTORE, damaged);

      expect(failed.status).toBe(1);
      expect(failed.stdout).toContain(`nie da sie odtworzyc ${box.archives[2]}`);
      expect(readdirSync(join(box.media, "place"))).toEqual([]);
      expect(readdirSync(box.vols)).toHaveLength(2);

      const before = runLib(`${RESTORE} "${box.archives[1]}"`, damaged);

      expect(before.status, before.stdout).toBe(0);
      expect([box.read("a"), box.read("c"), box.read("d")]).toEqual(["a", "c", undefined]);
    });

    bashIt("an interrupted copy leaves no half file, and a repeat finishes the work", () => {
      const box = chainBox();

      rmSync(join(box.media, "place", "a"), { recursive: true });
      const broken = stubBin({ ...box.programs, cp: 'head -c 0 "$2" >"$3"; exit 1\n' });
      const failed = runLib(RESTORE, { ...box.env, STUB_BIN: broken });

      expect(failed.status).toBe(1);
      expect(failed.stdout).toContain("powtorz polecenie");
      expect(box.read("a")).toBeUndefined();
      expect(readdirSync(box.vols)).toHaveLength(2);
      expect(runLib(RESTORE, box.env).status).toBe(0);
      expect(box.read("a")).toBe("a");
    });

    bashIt("refuses a wrong key, an unknown archive and a disk without space", () => {
      const box = chainBox();

      rmSync(join(box.media, "place", "a"), { recursive: true });
      const wrong = runLib(`${WITH_STUBS} echo secret-text | bash "$SCRIPT"`, box.env);

      expect(wrong.status).toBe(1);
      expect(wrong.stdout).toContain("to nie wyglada na klucz kopii");
      expect(wrong.stdout).not.toContain("secret-text");
      // A key pasted as an argument is refused without repeating it.
      const argument = runLib(`${RESTORE} "$TEST_KEY"`, box.env);

      expect(argument.status).toBe(1);
      expect(argument.stdout).not.toContain(KEY);
      const unknown = runLib(`${RESTORE} krajozbior-media-20200101-000000-full.tar.age`, box.env);

      expect(unknown.status).toBe(1);
      expect(unknown.stdout).toContain("nie ma takiego archiwum");
      const full = runLib(RESTORE, { ...box.env, FREE_BYTES: "1000" });

      expect(full.status).toBe(1);
      expect(full.stdout).toContain("ALARM: za malo miejsca");
      expect(full.stdout).toContain("nic nie zmieniono");
      expect(box.read("a")).toBeUndefined();
      // Not a single call to Docker, so nothing could change.
      expect(existsSync(box.env.DOCKER_LOG)).toBe(false);
    });

    // The key file of age-keygen; the key is its last line.
    const KEY_FILE = ["# created: 2026-01-01T00:00:00Z", "# public key: age1qqq", KEY];

    bashIt("takes the key alone and the whole key file, with any line ends", () => {
      const box = chainBox();
      const pastes = {
        "the whole file": `${KEY_FILE.join("\n")}\n`,
        "no line end after the last line": KEY_FILE.join("\n"),
        "CRLF and empty lines": `\r\n${KEY_FILE.join("\r\n\r\n")}\r\n\r\n`,
        "one line, as a password manager can save it": `${KEY_FILE.join(" ")}\n`,
        "the key alone": `${KEY}\n`,
        "the key alone without a line end": KEY,
      };

      for (const [name, paste] of Object.entries(pastes)) {
        rmSync(join(box.media, "place", "a"), { recursive: true });
        const result = runLib(`${WITH_STUBS} printf %s "$PASTE" | bash "$SCRIPT"`, {
          ...box.env,
          PASTE: paste,
        });

        expect(result.status, `${name}: ${result.stdout}`).toBe(0);
        expect(box.read("a"), name).toBe("a");
        expect(result.stdout, name).not.toContain(KEY);
      }
    });

    bashIt("leaves nothing of the pasted text for the shell, also after a refusal", () => {
      const box = mediaBox();
      const script = join(SERVER_DIR, "restore-media.sh").replaceAll("\\", "/");
      const paste = (text: string) =>
        runLib(
          `${WITH_STUBS} printf %s "$PASTE" | { bash "$SCRIPT" || echo "status=$?"; echo "left=[$(cat)]"; }`,
          { ...box.env, SCRIPT: script, PASTE: text },
        ).stdout;
      const refused = "to nie wyglada na klucz kopii";

      for (const text of [
        `some text\n${KEY}\nmore`,
        `${KEY}Q\n${KEY}\n`,
        `${"# comment\n".repeat(40)}${KEY}\n`,
        "# created\n# public key\n",
        "",
      ]) {
        const output = paste(text);

        expect(output).toContain(refused);
        expect(output).toContain("status=1\nleft=[]");
        expect(output).not.toContain(KEY);
      }
      // A good key with something after it: there is no archive here, so the script ends right away.
      const accepted = paste(`${KEY_FILE.join("\n")}\necho one\necho two`);

      expect(accepted).not.toContain(refused);
      expect(accepted).toContain("status=1\nleft=[]");
      expect(accepted).not.toContain(KEY);
    });

    bashIt("a signal at the prompt ends the script and the rest of the paste is dropped", () => {
      const box = mediaBox();
      const result = runLib(
        `${WITH_STUBS} { echo "# created"; until [ -e "$KZ_RUN/sent" ]; do sleep 0.1; done; echo "$TEST_KEY"; } | {
          bash "$SCRIPT" <&0 >"$KZ_RUN/out" 2>&1 & pid=$!
          until grep -q Wklej "$KZ_RUN/out"; do sleep 0.1; done
          sleep 0.5
          kill -TERM "$pid" || true
          touch "$KZ_RUN/sent"
          code=0; wait "$pid" || code=$?
          echo "status=$code left=[$(cat)]"; cat "$KZ_RUN/out"
        }`,
        {
          ...box.env,
          TEST_KEY: KEY,
          SCRIPT: join(SERVER_DIR, "restore-media.sh").replaceAll("\\", "/"),
        },
      );

      expect(result.stdout).toContain("status=143 left=[]");
      expect(result.stdout).not.toContain(KEY);
    });

    // A stopped script gives the terminal back to the shell, and a key pasted then would go there.
    bashIt("Ctrl+Z at the prompt does not stop the script", () => {
      const box = mediaBox();
      const result = runLib(
        `${WITH_STUBS} set -m
        bash "$SCRIPT" >"$KZ_RUN/out" 2>&1 < <(
          until [ -e "$KZ_RUN/sent" ]; do sleep 0.1; done; echo "$TEST_KEY") & pid=$!
        until grep -q Wklej "$KZ_RUN/out"; do sleep 0.1; done
        sleep 0.5
        kill -TSTP "$pid"
        sleep 0.5
        touch "$KZ_RUN/sent"
        code=0; wait "$pid" || code=$?
        kill -CONT "$pid" 2>/dev/null || true
        echo "status=$code"; cat "$KZ_RUN/out"`,
        {
          ...box.env,
          TEST_KEY: KEY,
          SCRIPT: join(SERVER_DIR, "restore-media.sh").replaceAll("\\", "/"),
        },
      );

      // The key was read; there is no archive here, so the script ends with its own error.
      expect(result.stdout).toContain("status=1\n");
      expect(result.stdout).toContain("nie ma takiego archiwum");
      expect(result.stdout).not.toContain(KEY);
    });

    bashIt("a signal while an archive is unpacked removes the volume of the restore", () => {
      const box = chainBox();
      const slow = `case "$*" in *" tar -x "*) touch "$STUB_STATE/unpacking"; sleep 60 ;; esac\n`;
      const programs = { ...box.programs, docker: `${slow}${VOLUMES_DOCKER}` };
      const env = { ...box.env, STUB_BIN: stubBin(programs) };

      rmSync(join(box.media, "place", "a"), { recursive: true });
      for (const signal of ["TERM", "HUP", "INT"]) {
        // The signal goes to the whole group of processes, as from a closed or interrupted terminal.
        // The loop has a limit: Vitest cannot stop a shell that waits for ever. `kill` of Git Bash can
        // report an error although the signal came; the exit status below decides.
        const result = runLib(
          `${WITH_STUBS} set -m; rm -f "$STUB_STATE/unpacking" "$DOCKER_LOG"
          bash "$SCRIPT" <<<"$TEST_KEY" & pid=$!
          for _ in {1..300}; do [ ! -e "$STUB_STATE/unpacking" ] || break; sleep 0.1; done
          kill -${signal} -- "-$pid" || true
          code=0; wait "$pid" || code=$?
          echo "status=$code"`,
          env,
        );
        const log = readFileSync(box.env.DOCKER_LOG, "utf8");

        expect(result.stdout, signal).toContain("status=143");
        expect(log, signal).toMatch(/^volume create krajozbior-media-restore-\d{14}$/m);
        expect(log, signal).toMatch(/^volume rm krajozbior-media-restore-\d{14}$/m);
        expect(readdirSync(box.vols).sort(), signal).toEqual([
          "krajozbior-media",
          "krajozbior-media-backup-state",
        ]);
        expect(readdirSync(box.run), signal).toEqual([]);
        expect(box.read("a"), signal).toBeUndefined();
      }
    });

    bashIt("refuses when the volume of the restore is already there, and leaves it", () => {
      const box = chainBox();
      const taken = 'case "$*" in "volume inspect "*-restore-*) exit 0 ;; esac\n';
      const programs = { ...box.programs, docker: `${taken}${VOLUMES_DOCKER}` };
      const result = runLib(RESTORE, { ...box.env, STUB_BIN: stubBin(programs) });

      expect(result.status).toBe(1);
      expect(result.stdout).toContain("juz istnieje; nic nie zmieniono");
      // The stub logs every other call: nothing was created, removed or unpacked.
      expect(existsSync(box.env.DOCKER_LOG)).toBe(false);
    });

    bashIt("when nothing was missing it says so and names the older archives", () => {
      const box = chainBox();

      // The loss, and then the archive of the next night, already without the lost photo.
      rmSync(join(box.media, "place", "a"), { recursive: true });
      expect(runLib(`${WITH_STUBS} kz_media_archive daily`, box.env).status).toBe(0);
      const newest = list(box.backups).sort()[3];
      const nothing = runLib(RESTORE, box.env);

      expect(nothing.status, nothing.stdout).toBe(0);
      expect(nothing.stdout).not.toContain("GOTOWE");
      expect(nothing.stdout).toContain(`nic nie brakowalo wzgledem archiwum ${newest}`);
      expect(nothing.stdout).toContain("ostatnie archiwum sprzed alarmu");
      expect(nothing.stdout).toContain(
        `w nazwie):\n${box.archives.map((n) => `  ${n}\n`).join("")}`,
      );
      expect(nothing.stdout).not.toContain(`  ${newest}\n`);
      expect(box.read("a")).toBeUndefined();

      const before = runLib(`${RESTORE} "${box.archives[2]}"`, box.env);

      expect(before.stdout).toContain("GOTOWE: przywrocono brakujacych plikow: 1;");
      expect(box.read("a")).toBe("a");
      // The oldest archive has nothing before it.
      expect(runLib(`${RESTORE} "${box.archives[0]}"`, box.env).stdout).toContain("GOTOWE");
      expect(runLib(`${RESTORE} "${box.archives[0]}"`, box.env).stdout).toContain(
        "starszych archiwow nie ma",
      );
    });

    bashIt("names the last good copy when the newest archive was saved with a warning", () => {
      const box = chainBox();

      expect(runLib(RESTORE, box.env).stdout).not.toContain("UWAGA");
      // The volume is empty, and the full archive of that night has nothing to give back.
      rmSync(join(box.media, "place"), { recursive: true });
      expect(runLib(`${WITH_STUBS} kz_media_archive weekly`, box.env).status).toBe(1);
      const newest = runLib(RESTORE, box.env);

      expect(newest.status, newest.stdout).toBe(0);
      expect(newest.stdout).toContain("UWAGA: najnowsze pelne archiwum zapisano z ostrzezeniem");
      expect(newest.stdout).toContain(`ostatnia dobra kopia: ${box.archives[0]}`);
      expect(newest.stdout).toContain("nic nie brakowalo");

      const chosen = runLib(`${RESTORE} "${box.archives[2]}"`, box.env);

      expect(chosen.stdout).toContain("GOTOWE: przywrocono brakujacych plikow: 3;");
      expect(chosen.stdout).not.toContain("UWAGA");
    });

    bashIt("names the older archives also when only some of the lost photos came back", () => {
      const box = chainBox();

      // One photo is lost before the archive of the next night, another one after it.
      rmSync(join(box.media, "place", "a"), { recursive: true });
      expect(runLib(`${WITH_STUBS} kz_media_archive daily`, box.env).status).toBe(0);
      rmSync(join(box.media, "place", "d"), { recursive: true });
      const some = runLib(RESTORE, box.env);

      expect(some.status, some.stdout).toBe(0);
      expect(some.stdout).toContain("GOTOWE: przywrocono brakujacych plikow: 1;");
      expect([box.read("a"), box.read("d")]).toEqual([undefined, "d"]);
      expect(some.stdout).toContain("ostatnie archiwum sprzed alarmu");
      expect(some.stdout).toContain(`w nazwie):\n${box.archives.map((n) => `  ${n}\n`).join("")}`);

      // The archive was chosen by its name, so the rest of the list is not needed.
      const chosen = runLib(`${RESTORE} "${box.archives[2]}"`, box.env);

      expect(chosen.stdout).toContain("GOTOWE: przywrocono brakujacych plikow: 1;");
      expect(chosen.stdout).not.toContain("starsze archiwa");
      expect(box.read("a")).toBe("a");
    });
  });
});

// health-report.sh: the media archive alarm waits a day after the marker (A-B2 b).
describe("hourly resource check: media archive (health-report.sh)", () => {
  const DF =
    "case \"$*\" in *docker-dir*) printf 'Use%%\\n 91%%\\n' ;; *) printf 'Use%%\\n 10%%\\n' ;; esac\n";
  // Number of the file system: the same for both folders, unless OTHER_DISK is set.
  const STAT =
    '[ -z "${OTHER_DISK:-}" ] || case "$*" in *docker-dir*) echo 2; exit ;; esac\necho 1\n';
  const DOCKER = "printf true\n";
  const ALARM_TEXT = "brak archiwum zdjec";

  function report(options: {
    markerAgeHours?: number;
    archiveAgeHours?: number;
    dockerDir?: "same disk" | "other disk";
    healthchecks?: string;
  }): string {
    const box = sandbox(ENV_PRODUCTION.replace("https://krajozbior.example", ""));

    writeFileSync(join(box.root, "healthchecks.env"), options.healthchecks ?? "");
    mkdirSync(join(box.root, "state"), { recursive: true });
    mkdirSync(join(box.root, "backups"), { recursive: true });
    const setAge = (file: string, hours: number) => {
      writeFileSync(file, "x");
      const time = new Date(Date.now() - hours * 3_600_000);

      utimesSync(file, time, time);
    };

    if (options.markerAgeHours !== undefined) {
      setAge(join(box.root, "state", "media-volume-since"), options.markerAgeHours);
    }
    if (options.archiveAgeHours !== undefined) {
      setAge(
        join(box.root, "backups", "krajozbior-media-20260101-031500-full.tar.age"),
        options.archiveAgeHours,
      );
    }
    if (options.dockerDir) mkdirSync(join(box.root, "docker-dir"));
    const result = spawnSync(bash ?? "bash", ["-c", `${WITH_STUBS} bash "$KZ_REPORT"`], {
      encoding: "utf8",
      env: {
        ...process.env,
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        KZ_DOCKER_DIR: join(box.root, options.dockerDir ? "docker-dir" : "no-docker-dir"),
        OTHER_DISK: options.dockerDir === "other disk" ? "1" : "",
        KZ_REPORT: join(SERVER_DIR, "health-report.sh").replaceAll("\\", "/"),
        STUB_BIN: stubBin({
          df: DF,
          stat: STAT,
          docker: DOCKER,
          journalctl: "exit 0\n",
          curl: 'echo "curl: $*"\n',
        }),
      },
    });

    return `${result.stdout}${result.stderr}`;
  }

  bashIt("measures the Docker directory only when it is on another disk", () => {
    expect(report({ dockerDir: "other disk" })).toContain("dysk katalogu Dockera zajety w 91%");
    expect(report({ dockerDir: "same disk" })).not.toContain("katalogu Dockera");
  });

  bashIt("no marker (no volume yet) means no alarm", () => {
    expect(report({})).not.toContain(ALARM_TEXT);
  });

  bashIt("no alarm before a day has passed since the marker", () => {
    expect(report({ markerAgeHours: 20 })).not.toContain(ALARM_TEXT);
  });

  bashIt("alarm when the marker is older than a day and no archive is fresh", () => {
    expect(report({ markerAgeHours: 30 })).toContain(ALARM_TEXT);
    expect(report({ markerAgeHours: 30, archiveAgeHours: 30 })).toContain(ALARM_TEXT);
  });

  bashIt("no alarm when a media archive from the last 26 hours exists", () => {
    expect(report({ markerAgeHours: 30, archiveAgeHours: 3 })).not.toContain(ALARM_TEXT);
  });

  const HEALTH = "HC_HEALTH_URL=https://hc.example/health\n";
  const PHOTOS = "HC_PHOTOS_URL=https://hc.example/photos\n";
  // Lines of the stub of curl for one address.
  const callsTo = (output: string, name: string) =>
    output.split("\n").filter((line) => line.startsWith("curl: ") && line.includes(`/${name}`));

  bashIt("a missing archive goes to the address of the photos, not to the resource check", () => {
    const output = report({ markerAgeHours: 30, healthchecks: HEALTH + PHOTOS });

    expect(callsTo(output, "photos")).toHaveLength(1);
    expect(callsTo(output, "photos")[0]).toContain(ALARM_TEXT);
    expect(callsTo(output, "photos")[0]).toContain("/photos/fail");
    expect(output).toMatch(/ALARM KOPII ZDJEC: brak archiwum zdjec/);
    expect(output).not.toMatch(/ALARM: .*archiwum zdjec/);
  });

  // Only the nightly backup says that the photos are safe: it may have saved a bad archive.
  bashIt("a fresh archive sends nothing to the address of the photos", () => {
    const output = report({
      markerAgeHours: 30,
      archiveAgeHours: 3,
      healthchecks: HEALTH + PHOTOS,
    });

    expect(callsTo(output, "health")).toHaveLength(1);
    expect(callsTo(output, "photos")).toEqual([]);
  });

  bashIt("without the address a missing archive stays in the resource check", () => {
    const output = report({ markerAgeHours: 30, healthchecks: HEALTH });

    expect(output).toMatch(/ALARM: .*brak archiwum zdjec/);
    expect(callsTo(output, "health")[0]).toContain("/health/fail");
  });
});

describe("small helpers", () => {
  // Exactly the health check, read-only: the exception compares the address as the client sent it.
  bashIt("writes the Caddy gate with an exception for reading /api/health only", () => {
    const result = runLib("kz_gate_content '$2a$14$abc'");

    expect(result.stdout).toBe(
      "@krajozbior_gate not {\n\tmethod GET HEAD\n\tvars {http.request.orig_uri} /api/health\n}\n" +
        "basic_auth @krajozbior_gate {\n\tkrajozbior $2a$14$abc\n}\n",
    );
  });

  bashIt("generates hex secrets of the requested length", () => {
    const result = runLib("kz_secret; echo; kz_secret 32");
    const [short, long] = result.stdout.trim().split("\n");

    expect(short).toMatch(/^[0-9a-f]{48}$/);
    expect(long).toMatch(/^[0-9a-f]{64}$/);
  });

  bashIt("decodes base64 payload values", () => {
    const encoded = Buffer.from("Krajozbiór — redakcja").toString("base64");

    expect(runLib(`kz_b64 '${encoded}'`).stdout).toBe("Krajozbiór — redakcja");
    expect(runLib("kz_b64 ''").stdout).toBe("");
  });

  // S3: before -Otworz the home page must ask for the password; 200 then means a missing gate.
  for (const [opened, code, ok] of [
    [false, "401", true],
    [false, "200", false],
    [true, "200", true],
    [true, "401", false],
  ] as const) {
    bashIt(
      `site check: home page ${code} ${opened ? "after" : "before"} opening is ${ok ? "ok" : "an error"}`,
      () => {
        const box = sandbox(ENV_PRODUCTION);
        const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
        const result = runLib(
          `. "${remote}"; kz_wait_http() { :; }; kz_http_code() { echo ${code}; }; ${opened ? "kz_state_set opened x;" : ""} if kz_site_ok; then echo OK; else echo NOT-OK; fi`,
          { KZ_ROOT: box.root },
        );

        expect(result.stdout).toContain(ok ? "OK" : "NOT-OK");
        if (ok) expect(result.stdout).not.toContain("NOT-OK");
      },
    );
  }

  bashIt("checks out only full commit hashes", () => {
    const result = runLib("kz_checkout main");

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("nieprawidlowy commit");
  });

  bashIt("masks e-mail and IP addresses in the diagnostic output, not the times", () => {
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
    const result = runLib(
      `. "${remote}"; printf '%s\\n' 'user@example.com from 203.0.113.7 and 2001:db8:0:1::2 at 10:00:00' | kz_mask`,
    );

    expect(result.stdout.trim()).toBe("<e-mail> from <ip> and <ip> at 10:00:00");
  });
});

describe("target showcase: the same remote.sh with showcase.sh (rehearsal, D-E11-8)", () => {
  const REMOTE = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
  const SHOWCASE = join(SERVER_DIR, "showcase.sh").replaceAll("\\", "/");
  // docker logs every call; `compose ... config` prints CONFIG_OUT, `image ls` prints IMAGE_TAGS,
  // `compose ... exec` prints a dump of 6000 bytes.
  const DOCKER = [
    'printf \'%s\\n\' "$*" >>"$DOCKER_LOG"',
    'case "$*" in',
    '  *" config"*) printf \'%s\\n\' "${CONFIG_OUT:-}" ;;',
    "  \"image ls\"*) printf '%s\\n' $IMAGE_TAGS ;;",
    "  *\" exec \"*) printf PGDMP; head -c 6000 /dev/zero | tr '\\0' x ;;",
    "esac",
  ].join("\n");
  const AGE_MUST_NOT_RUN = 'echo "age must not run in the showcase" >&2; exit 9\n';

  function runShowcase(script: string, env: Record<string, string> = {}): Run & { log: string } {
    const box = sandbox("");
    const data = `${box.root}/data`;
    const log = `${box.root}/docker.log`;

    execFileSync(bash ?? "bash", [
      "-c",
      'mkdir -p "$0" && : >"$0/secrets.env" && : >"$0/pg-bootstrap" && : >"$1/overlay.yaml" && : >"$2"',
      data,
      box.root,
      log,
    ]);

    const result = runLib(`. "${REMOTE}"; . "${SHOWCASE}"; ${WITH_STUBS} ${script}`, {
      KZ_TARGET: "showcase",
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      KZ_PROJECT: "krajozbior-rehearsal",
      KZ_SHOWCASE_DATA: data,
      KZ_SHOWCASE_PORT: "3310",
      KZ_SHOWCASE_OVERLAY: `${box.root}/overlay.yaml`,
      KZ_PGDATA_VOLUME: "krajozbior-rehearsal-pgdata",
      KZ_IMAGE_REPOS: "krajozbior-rehearsal-app krajozbior-rehearsal-ops",
      KZ_DUMP_SUFFIX: "dump",
      DOCKER_LOG: log,
      STUB_BIN: stubBin({ docker: DOCKER, age: AGE_MUST_NOT_RUN }),
      ...env,
    });

    return { ...result, log: readFileSync(log, "utf8") };
  }

  bashIt("refuses to run without the showcase target or with the server project", () => {
    for (const env of [{ KZ_TARGET: "" }, { KZ_PROJECT: "krajozbior" }] as Record<
      string,
      string
    >[]) {
      const result = runShowcase("kz_require_deploy; echo started", env);

      expect(result.status, JSON.stringify(env)).toBe(1);
      expect(result.stdout).not.toContain("started");
    }
  });

  bashIt("refuses a server folder as the deployment root", () => {
    const result = runShowcase("kz_require_showcase; echo started", { KZ_ROOT: "/srv/krajozbior" });

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("folder serwera");
  });

  bashIt("checks the demo flags in the server file alone, without the showcase overlay", () => {
    const clean = runShowcase("kz_assert_no_demo_flags", { CONFIG_OUT: "services: {}" });

    expect(clean.status, clean.stdout).toBe(0);
    expect(clean.log).toContain("/deploy/compose.yaml --profile ops config");
    expect(clean.log).not.toContain("compose.showcase");

    const leaked = runShowcase("kz_assert_no_demo_flags", {
      CONFIG_OUT: "ALLOW_DEMO_SEED: '1'",
    });

    expect(leaked.status).toBe(1);
    expect(leaked.stdout).toContain(
      "flaga demo w deploy/compose.yaml (plik serwera): ALLOW_DEMO_SEED",
    );
  });

  bashIt(
    "runs Compose with the showcase overlay, the target overlay and the showcase secrets",
    () => {
      const result = runShowcase("kz_compose ps");

      expect(result.status, result.stdout).toBe(0);
      expect(result.log).toMatch(
        /^compose -p krajozbior-rehearsal -f \S+\/deploy\/compose\.yaml -f \S+\/deploy\/compose\.showcase\.yaml -f \S+\/overlay\.yaml --env-file \S+\/data\/secrets\.env ps$/m,
      );
      expect(result.log).not.toContain("compose.init.yaml");
    },
  );

  bashIt("backs up with pg_dump only (no age), under the same rotation", () => {
    const result = runShowcase('kz_require_deploy && kz_backup predeploy && ls "$KZ_BACKUPS"');

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toMatch(/krajozbior-\d{8}-\d{6}-predeploy\.dump$/m);
    expect(result.stdout).not.toContain("age must not run");
    expect(result.log).toContain("exec -T -u postgres db pg_dump -Fc -d krajozbior");
  });

  bashIt("keeps the current, the previous and the showcase's own `local` image", () => {
    const result = runShowcase("kz_prune_images aaaaaaaaaaaa bbbbbbbbbbbb", {
      IMAGE_TAGS: "aaaaaaaaaaaa bbbbbbbbbbbb cccccccccccc local",
    });

    expect(result.status, result.stdout).toBe(0);
    expect(result.log).toContain("image rm krajozbior-rehearsal-app:cccccccccccc");
    expect(result.log).toContain("image rm krajozbior-rehearsal-ops:cccccccccccc");
    expect(result.log).not.toMatch(/image rm \S+:(aaaaaaaaaaaa|bbbbbbbbbbbb|local)$/m);
  });

  // E7-R2b: mode aktualnosci runs unchanged on the showcase; only the target arguments differ and
  // the mount reaches Docker untouched by the path conversion of Git Bash.
  const NEWS_FILE = '{"id":"1","title":"Zamki"}\n';
  const NEWS_NAME = "aktualnosci-proba.ndjson";
  const newsEnv = (phase: string) => ({
    KZ_IMPORT_PHASE: phase,
    KZ_IMPORT_NAME: NEWS_NAME,
    KZ_IMPORT_SHA256: createHash("sha256").update(NEWS_FILE).digest("hex"),
    KZ_IMPORT_B64: Buffer.from(NEWS_FILE).toString("base64"),
    KZ_REASON: `Publikacja aktualnosci z pliku ${NEWS_NAME}`,
  });
  const NEWS_DOCKER = [
    'printf \'conv=%s\\n\' "${MSYS2_ARG_CONV_EXCL:-}" >>"$DOCKER_LOG"',
    'printf \'%s\\n\' "$*" >>"$DOCKER_LOG"',
    'case "$*" in *" run "*) echo "ops-output" ;; esac',
  ].join("\n");
  const NEWS_READY = [
    'kz_state_set initialized x; kz_state_set current-tag "aaaaaaaaaaaa"',
    'mkdir -p "$KZ_SRC/scripts"; echo \'"news:import"\' >"$KZ_SRC/package.json"',
    'echo "--confirm-host" >"$KZ_SRC/scripts/news-import.ts"',
    "trap kz_cleanup EXIT",
  ].join("\n");

  for (const [phase, flags] of [
    ["preview", "--dry-run"],
    ["apply", `--operator wlasciciel --reason Publikacja aktualnosci z pliku ${NEWS_NAME}`],
  ] as const) {
    bashIt(`aktualnosci (${phase}): the command gets the file and no server arguments`, () => {
      const result = runShowcase(`${NEWS_READY}\nkz_mode_aktualnosci`, {
        ...newsEnv(phase),
        STUB_BIN: stubBin({ docker: NEWS_DOCKER, age: AGE_MUST_NOT_RUN }),
      });

      expect(result.status, result.stdout).toBe(0);
      expect(result.stdout).toContain("ops-output");
      expect(result.log).toMatch(
        new RegExp(
          `run --rm -T -v \\S*/imports/run-[0-9-]+:/imports:ro ops npm run --silent news:import -- --file /imports/${NEWS_NAME} ${flags}$`,
          "m",
        ),
      );
      expect(result.log).not.toContain("--target");
      expect(result.log).not.toContain("--confirm-host");
      // Git Bash must leave `-v C:/folder:/imports:ro` as it is.
      expect(result.log).toMatch(/^conv=\*$/m);
      expect(result.stdout).toContain("plik usuniety z serwera");
    });
  }

  bashIt(
    "aktualnosci: the target arguments of the showcase are empty, the server's are not",
    () => {
      const showcase = runShowcase('printf "[%s]" "$(kz_news_target_args)"');
      const server = runLib(`. "${REMOTE}"; kz_news_target_args`, {
        KZ_SITE_HOST: "krajozbior.example",
      });

      expect(showcase.stdout).toBe("[]");
      expect(server.stdout.trim()).toBe("--target server --confirm-host krajozbior.example");
    },
  );

  bashIt("reuses an existing showcase volume and never removes it", () => {
    const result = runShowcase("kz_initial_database");

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("wolumen krajozbior-rehearsal-pgdata istnieje: zostaje");
    expect(result.log).not.toContain("volume rm");
  });
});

describe("mode cofnij-karty: legendary cards taken back (remote.sh, W-2)", () => {
  const EVENT = "0b1f6c1e-3f0e-4a5e-9d56-0c7f3f0d6a11";
  const FROM = "2026-05-16T17:00:00.000Z";
  const TO = "2026-05-16T19:00:00+02:00";
  const REASON = "Zla strefa czasowa wydarzenia";
  const CARDS_ENV = {
    KZ_CARDS_EVENT: EVENT,
    KZ_CARDS_FROM: FROM,
    KZ_CARDS_TO: TO,
    KZ_CARDS_REASON: REASON,
    ...PAYLOAD_SECRETS,
  };
  // A running version with the command and its preview (--dry-run) on the server.
  const READY = [
    'kz_state_set initialized x; kz_state_set current-tag "aaaaaaaaaaaa"',
    'mkdir -p "$KZ_SRC/src/features/events/application"',
    'echo \'{"scripts":{"ops:revoke-cards":"tsx x"}}\' >"$KZ_SRC/package.json"',
    'echo "// --dry-run" >"$KZ_SRC/src/features/events/application/ops-revoke-cards-command.ts"',
    "trap kz_cleanup EXIT",
  ].join("\n");
  const opsStub = (status: number) => `kz_ops() { echo "ops $*"; return ${status}; }`;

  function runCards(env: Record<string, string>, prepare: string, call = "kz_mode_cofnij_karty") {
    const box = sandbox(ENV_PRODUCTION);
    const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");

    return runLib(`. "${remote}"\n${prepare}\n${call}`, {
      KZ_ROOT: box.root,
      KZ_RUN: box.run,
      ...CARDS_ENV,
      ...env,
    });
  }

  bashIt(
    "preview: runs the command with --dry-run and the operator label, one word per value",
    () => {
      const result = runCards({ KZ_IMPORT_PHASE: "preview" }, `${READY}\n${opsStub(0)}`);

      expect(result.status, result.stdout).toBe(0);
      expect(result.stdout).toContain(
        `ops ops:revoke-cards -- --event-id ${EVENT} --from ${FROM} --to ${TO} --reason ${REASON} --operator wlasciciel --dry-run\n`,
      );
      expect(result.stdout).toContain("GOTOWE: podglad (nic nie zapisano)");
    },
  );

  bashIt("apply: the same arguments without --dry-run", () => {
    const result = runCards({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(0)}`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain(`--reason ${REASON} --operator wlasciciel\n`);
    expect(result.stdout).not.toContain("--dry-run");
    expect(result.stdout).toContain("GOTOWE: cofniecie wykonane");
  });

  for (const [code, exitCode, message] of [
    [2, 2, "bledne dane (kod 2)"],
    [3, 3, "odmowa (kod 3)"],
    [1, 1, "cofanie kart nieudane (kod 1)"],
    [7, 1, "cofanie kart nieudane (kod 7)"],
  ] as const) {
    bashIt(
      `the command's code ${code} ends the mode with ${exitCode} and says what happened`,
      () => {
        const result = runCards({ KZ_IMPORT_PHASE: "apply" }, `${READY}\n${opsStub(code)}`);

        expect(result.status).toBe(exitCode);
        expect(result.stdout).toContain(message);
        expect(result.stdout).not.toContain("GOTOWE");
      },
    );
  }

  bashIt("refuses on a running version without ops:revoke-cards, before the command", () => {
    const result = runCards(
      { KZ_IMPORT_PHASE: "preview" },
      `${READY}\necho '{"scripts":{"news:import":"tsx x"}}' >"$KZ_SRC/package.json"\n${opsStub(0)}`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("nie ma polecenia ops:revoke-cards");
    expect(result.stdout).not.toContain("ops ops:revoke-cards");
  });

  bashIt("refuses on a version whose command has no preview (--dry-run)", () => {
    const result = runCards(
      { KZ_IMPORT_PHASE: "apply" },
      `${READY}\necho "// first version" >"$KZ_SRC/src/features/events/application/ops-revoke-cards-command.ts"\n${opsStub(0)}`,
    );

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("nie ma podgladu (--dry-run)");
    expect(result.stdout).not.toContain("ops ops:revoke-cards");
  });

  bashIt("refuses before the first deployment", () => {
    const result = runCards({ KZ_IMPORT_PHASE: "preview" }, opsStub(0));

    expect(result.status).toBe(1);
    expect(result.stdout).toContain("pierwsze wdrozenie jeszcze sie nie odbylo");
  });

  for (const [name, env, message] of [
    ["no phase", { KZ_IMPORT_PHASE: "" }, "nieznana faza"],
    ["a bad phase", { KZ_IMPORT_PHASE: "x" }, "nieznana faza"],
    ["no event", { KZ_CARDS_EVENT: "" }, "zly identyfikator wydarzenia"],
    ["a bad event", { KZ_CARDS_EVENT: `${EVENT}; rm -rf x` }, "zly identyfikator wydarzenia"],
    ["a bad start", { KZ_CARDS_FROM: "wczoraj" }, "zly poczatek"],
    ["a start without a zone", { KZ_CARDS_FROM: "2026-05-16T17:00:00" }, "zly poczatek"],
    ["a bad end", { KZ_CARDS_TO: "2026-05-16" }, "zly koniec"],
    ["no reason", { KZ_CARDS_REASON: "" }, "brak powodu"],
    ["an address in the reason", { KZ_CARDS_REASON: "Skarga od jan@example.com" }, "znaku @"],
    ["a reason with two lines", { KZ_CARDS_REASON: "raz\ndwa" }, "kilku linii"],
  ] as const) {
    bashIt(`refuses ${name} before the command runs`, () => {
      const phase: Record<string, string> = { KZ_IMPORT_PHASE: "preview" };
      const result = runCards({ ...phase, ...env }, `${READY}\n${opsStub(0)}`);

      expect(result.status).toBe(1);
      expect(result.stdout).toContain(message);
      expect(result.stdout).toContain("nic nie cofnieto");
      expect(result.stdout).not.toContain("ops ops:revoke-cards");
    });
  }

  bashIt("kz_main runs the mode for KZ_MODE=cofnij-karty", () => {
    const result = runCards(
      { KZ_IMPORT_PHASE: "preview", KZ_MODE: "cofnij-karty" },
      `kz_require_deploy() { :; }\nkz_secrets_lock() { :; }\n${READY}\n${opsStub(0)}`,
      "kz_main",
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("GOTOWE: podglad");
  });

  bashIt(
    "the real kz_ops writes ops.env with DATABASE_OPS_URL only: no owner password, no value of the command",
    () => {
      const result = runCards(
        { KZ_IMPORT_PHASE: "preview" },
        `${READY}\nkz_compose() { echo "compose $*"; echo "ops.env: $(cut -d= -f1 "$KZ_OPS_ENV" | tr '\\n' ' ')"; echo "leaks: $(grep -c -e owner-pw -e ${EVENT} -e wczoraj "$KZ_OPS_ENV" || true)"; }`,
      );

      expect(result.status, result.stdout).toBe(0);
      expect(result.stdout).toContain("ops.env: DATABASE_OPS_URL \n");
      expect(result.stdout).toContain("leaks: 0");
      expect(result.stdout).toMatch(/ops npm run --silent ops:revoke-cards -- --event-id /);
    },
  );

  bashIt("the messages of remote.sh and the code of the mode are ASCII", () => {
    const text = readFileSync(join(SERVER_DIR, "remote.sh"), "utf8");
    const start = text.indexOf("# --- cofnij-karty");

    expect(start).toBeGreaterThan(0);
    expect(text.slice(start, text.indexOf("kz_main() {", start))).toMatch(/^[\t\n\x20-\x7e]*$/);
  });
});

// K3: the diagnosis (`-Diagnoza`) counts the announcements of large events and runs the survey of
// sensitive places (queries A-D of the K4 analysis). Everything is read-only and has no personal data.
describe("diagnosis: events with a special card (remote.sh, K3)", () => {
  const remote = join(SERVER_DIR, "remote.sh").replaceAll("\\", "/");
  const QUERIES = ["KZ_DIAG_SQL_A", "KZ_DIAG_SQL_B", "KZ_DIAG_SQL_C", "KZ_DIAG_SQL_D"];

  function readQuery(name: string): string {
    const result = runLib(`. "${remote}"\nprintf '%s' "$${name}"`);

    expect(result.status, result.stdout).toBe(0);

    return result.stdout;
  }

  bashIt("every query is one plain select (or with-select), ASCII, with no write keyword", () => {
    for (const name of QUERIES) {
      const sql = readQuery(name);

      expect(sql, name).toMatch(/^\s*(select|with)\s/i);
      expect(sql, name).toMatch(/^[\t\n\x20-\x7e]*$/);
      expect(sql, name).not.toMatch(
        /;|\b(insert|update|delete|drop|alter|create|truncate|grant|revoke|copy|call|do|set)\b/i,
      );
    }
  });

  bashIt("no query reads accounts or columns with personal data", () => {
    for (const name of QUERIES) {
      expect(readQuery(name), name).not.toMatch(
        /auth\.users|\bemail\b|\bu\.name\b|user_id|created_by/i,
      );
    }
    // The survey of applications reads only the status and a count.
    expect(readQuery("KZ_DIAG_SQL_B")).toBe(
      "select status, count(*) from public.curator_applications group by status order by status",
    );
  });

  bashIt("the slug of an organisation of the kind person is masked (it comes from a name)", () => {
    for (const name of ["KZ_DIAG_SQL_A", "KZ_DIAG_SQL_C"]) {
      expect(readQuery(name), name).toContain(
        "case when o.kind = 'person' then 'osoba-' || left(md5(o.id::text), 8) else o.slug end",
      );
    }
  });

  bashIt("the widened word list is in the query C (V2 of the verification)", () => {
    const sql = readQuery("KZ_DIAG_SQL_C");

    for (const word of [
      "kirkut",
      "mizar",
      "dzwonnic",
      "kurhan",
      "egzekucj",
      "synagog",
      "twierdz",
      ".wi.tyni",
      "parafi",
      "upami.tn",
      "obelisk",
      "garnizon",
      "strzelnic",
    ]) {
      expect(sql).toContain(word);
    }
    // A Polish letter is written as a dot (the file stays ASCII).
    expect(sql).toContain("ko.ci|");
    expect(sql).toContain("pami.ci|");
  });

  bashIt("the queries run through the read-only superuser session of the db container", () => {
    const result = runLib(`. "${remote}"
kz_compose() { echo "compose $*"; }
kz_diag_query "t" "k" "select 1"`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("--- t");
    expect(result.stdout).toContain("kolumny: k");
    expect(result.stdout).toContain(
      "compose exec -T -u postgres -e PGOPTIONS=-c default_transaction_read_only=on -c statement_timeout=30s db psql -X -At -v ON_ERROR_STOP=1",
    );
  });

  bashIt("the list is cut at the limit and the report says there may be more", () => {
    const result = runLib(`. "${remote}"
kz_compose() { seq 1 6; }
kz_diag_query "t" "k" "select 1" 4; kz_diag_query "u" "k" "select 1" 6`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("(pokazano 4, moze byc wiecej)");
    expect(result.stdout.split("--- u")[0]).not.toMatch(/^5$/m);
    // Exactly at the limit: nothing is cut, no remark.
    expect(result.stdout.match(/moze byc wiecej/g)).toHaveLength(1);
  });

  bashIt("an unreadable journal is not the same as zero announcements", () => {
    const result = runLib(`${WITH_STUBS} . "${remote}"\nkz_compose() { echo x; }\nkz_diag_events`, {
      KZ_PROJECT: "krajozbior",
      STUB_BIN: stubBin({ journalctl: "exit 1\n" }),
    });

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("odczyt dziennika nieudany");
    expect(result.stdout).not.toContain("razem: 0");
  });

  bashIt("the report shows how the last backup and the last restore test ended", () => {
    const box = sandbox(ENV_PRODUCTION);
    const result = runLib(
      `${WITH_STUBS} . "${remote}"\nkz_compose() { :; }; kz_http_code() { echo 200; }; kz_diag_events() { :; }\nkz_mode_diagnoza`,
      {
        KZ_ROOT: box.root,
        KZ_RUN: box.run,
        KZ_SITE_HOST: "krajozbior.example",
        STUB_BIN: stubBin({
          journalctl:
            'case "$*" in *krajozbior-restore-test.service*) echo "test odtworzenia: nieudany (jan@example.com)" ;; *krajozbior-backup.service*) echo "kopia zapisana" ;; esac\n',
          systemctl: "exit 0\n",
          free: "exit 0\n",
        }),
      },
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toMatch(/--- ostatni przebieg: backup\nkopia zapisana/);
    expect(result.stdout).toMatch(/--- ostatni przebieg: restore-test\ntest odtworzenia: nieudany/);
    expect(result.stdout).not.toContain("jan@example.com");
  });

  bashIt("the report says whether the photo backup has its own alarm, without the address", () => {
    const diagnose = (healthchecks: string) => {
      const box = sandbox(ENV_PRODUCTION);

      writeFileSync(join(box.root, "healthchecks.env"), healthchecks);

      return runLib(
        `${WITH_STUBS} . "${remote}"\nkz_compose() { :; }; kz_http_code() { echo 200; }; kz_diag_events() { :; }\nkz_mode_diagnoza`,
        {
          KZ_ROOT: box.root,
          KZ_RUN: box.run,
          KZ_SITE_HOST: "krajozbior.example",
          STUB_BIN: stubBin({
            journalctl: "exit 0\n",
            systemctl: "exit 0\n",
            free: "exit 0\n",
          }),
        },
      );
    };
    const missing = diagnose("HC_BACKUP_URL=https://hc.example/abc\n");

    expect(missing.status, missing.stdout).toBe(0);
    expect(missing.stdout).toContain("BRAK osobnego adresu alarmu kopii zdjec");
    const set = diagnose("HC_PHOTOS_URL=https://hc.example/photos\n");

    expect(set.status, set.stdout).toBe(0);
    expect(set.stdout).toContain("osobny adres alarmu kopii zdjec: ustawiony");
    expect(missing.stdout + set.stdout).not.toContain("hc.example");
  });

  bashIt("a failed query is only noted and the diagnosis goes on (exit code 0)", () => {
    const result = runLib(`. "${remote}"
kz_compose() { return 1; }
kz_diag_query "t" "k" "select 1"; echo "after"`);

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("(odczyt nieudany)");
    expect(result.stdout).toContain("after");
  });

  function runEvents(journal: string): Run {
    const sample = join(mkdtempSync(join(tmpdir(), "krajozbior-diag-")), "journal.log").replaceAll(
      "\\",
      "/",
    );

    writeFileSync(sample, journal);

    return runLib(
      `${WITH_STUBS} . "${remote}"\nkz_compose() { echo "compose-called"; }\nkz_diag_events`,
      {
        KZ_PROJECT: "krajozbior",
        JOURNAL_SAMPLE: sample,
        STUB_BIN: stubBin({
          journalctl: 'echo "$@" >"$JOURNAL_SAMPLE.args"\ncat "$JOURNAL_SAMPLE"\n',
        }),
      },
    );
  }

  bashIt("counts the announcements of large events per day, nothing else of the line", () => {
    const line = (day: string, count: number) =>
      `${day}T10:00:00+0000 host app[1]: {"event":"events.announced_large","eventId":"SECRET-ID","count":${count}}`;
    const result = runEvents(
      [
        line("2026-12-05", 300),
        line("2026-12-05", 500),
        line("2026-12-06", 800),
        '2026-12-06T10:00:00+0000 host app[1]: {"event":"account.deleted"}',
      ].join("\n") + "\n",
    );

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("dzien 2026-12-05: 2");
    expect(result.stdout).toContain("dzien 2026-12-06: 1");
    expect(result.stdout).toContain("razem: 3");
    expect(result.stdout).not.toContain("SECRET-ID");
    expect(result.stdout).not.toContain("account.deleted");
  });

  bashIt("says razem: 0 when the log has no such event", () => {
    const result = runEvents('2026-12-06T10:00:00+0000 host app[1]: {"event":"other"}\n');

    expect(result.status, result.stdout).toBe(0);
    expect(result.stdout).toContain("razem: 0");
    expect(result.stdout).not.toContain("dzien ");
  });

  bashIt("the diagnosis calls the section and the section runs all four surveys", () => {
    const text = readFileSync(join(SERVER_DIR, "remote.sh"), "utf8");
    const start = text.indexOf("kz_mode_diagnoza() {");
    const body = text.slice(start, text.indexOf("\n}\n", start));

    expect(body).toContain("kz_diag_events");
    for (const query of QUERIES) {
      expect(text).toContain(`"$${query}"`);
    }
  });
});
