import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

// `wdroz.ps1 -WymienHasla` (mode `wymien-hasla` of remote.sh). The real scripts run from `kz_main` on
// against a real PostgreSQL in Docker Compose, with the sign-in rules of the server. The application is
// a stand-in that starts only when it can sign in with the DATABASE_URL of its environment file. The
// lock is the real `flock` on Linux; Git Bash has none.
const windows = process.platform === "win32";
const bash = windows ? "C:\\Program Files\\Git\\bin\\bash.exe" : "bash";
const slashes = (path: string) => path.replaceAll("\\", "/");
const SERVER_DIR = join(process.cwd(), "scripts/ops/server");
const INITDB = "--auth-local=peer --auth-host=scram-sha-256";

const box = slashes(mkdtempSync(join(tmpdir(), "krajozbior-password-change-")));
const root = `${box}/srv`;
const compose = `${root}/src/deploy/compose.yaml`;
const environmentFile = `${root}/.env.production`;
const project = `krajozbior-password-change-${process.pid}`;

const OLD = {
  krajozbior_owner: "oldownerpassword0001",
  krajozbior_app: "oldapppassword000001",
  krajozbior_auth: "oldauthpassword00001",
  krajozbior_ops: "oldopspassword000001",
};
const OLD_SECRET = "oldsessionsecret0123456789abcdef";
const OWNER = "newownerpassword0123456789";
const OPS = "newopspassword0123456789";

type Role = keyof typeof OLD;
const roles = Object.keys(OLD) as Role[];

const environment = [
  "# DATABASE_URL=comment-stays",
  `KRAJOZBIOR_APP_DB_PASSWORD=${OLD.krajozbior_app}`,
  `KRAJOZBIOR_AUTH_DB_PASSWORD=${OLD.krajozbior_auth}`,
  `DATABASE_URL=postgres://krajozbior_app:${OLD.krajozbior_app}@db:5432/krajozbior`,
  `DATABASE_AUTH_URL=postgres://krajozbior_auth:${OLD.krajozbior_auth}@db:5432/krajozbior`,
  `BETTER_AUTH_SECRET=${OLD_SECRET}`,
  "BETTER_AUTH_URL=https://krajozbior.example",
  `BREVO_API_KEY=${"x".repeat(24)}`,
  "",
].join("\n");

const COMPOSE = `services:
  db:
    image: postgres:17
    environment:
      POSTGRES_PASSWORD: bootstrap-only
      POSTGRES_DB: krajozbior
      POSTGRES_INITDB_ARGS: "${INITDB}"
    # Everything is logged here (never on the server), to prove that no plain password is in a query.
    command: [postgres, -c, log_statement=all, -c, fsync=off]
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -h 127.0.0.1 -U postgres"]
      interval: 1s
      retries: 60
  app:
    image: postgres:17
    init: true
    entrypoint: [sleep, infinity]
    stop_grace_period: 0s
    env_file: [{ path: "${environmentFile}", required: true }]
    healthcheck:
      test: ["CMD-SHELL", "psql -w \\"$$DATABASE_URL\\" -c 'select 1'"]
      interval: 1s
      retries: 5
  proxy:
    image: postgres:17
    init: true
    entrypoint: [sleep, infinity]
    stop_grace_period: 0s
`;

// Writes down the arguments of every call and runs the real docker, except where a test breaks it.
// The transaction is the call whose input starts with "begin".
const DOCKER = `printf '%s\\n' "$*" >>"$BOX/docker.log"
real() { PATH="$REAL_PATH" command docker "$@"; }
case "$*" in
  *transaction_timeout=*)
    input="$(cat)"
    case "$input" in begin*) ;; *) printf '%s\\n' "$input" | real "$@"; exit ;; esac
    [ "\${BREAK:-}" != kill-before-transaction ] || { kill -KILL "$MAIN"; exit 1; }
    [ "\${BREAK:-}" != cut-input ] || input="$(printf '%s\\n' "$input" | head -n 8)"
    case "\${BREAK:-}" in
      lost-answer | no-answer) printf '%s\\n' "$input" | real "$@" >/dev/null; exit 1 ;;
      kill-after-transaction) printf '%s\\n' "$input" | real "$@"; kill -KILL "$MAIN"; exit ;;
    esac
    printf '%s\\n' "$input" | real "$@" ;;
  "exec -e PGPASSWORD "*)
    [ "\${BREAK:-}" != no-answer ] || exit 1
    real "$@" ;;
  *" restart "*)
    [ "\${BREAK:-}" != restart-fails ] || exit 1
    real "$@"
    [ "\${BREAK:-}" != kill-after-restart ] || kill -KILL "$MAIN" ;;
  *" up -d --wait "*)
    [ "\${BREAK:-}" != window-closed ] || { kill -HUP "$MAIN"; kill -INT "$MAIN"; }
    [ "\${BREAK:-}" != kill-before-start ] || { kill -KILL "$MAIN"; exit 1; }
    [ "\${BREAK:-}" != app-fails ] || exit 1
    real "$@"
    [ "\${BREAK:-}" != kill-after-start ] || kill -KILL "$MAIN" ;;
  *) real "$@" ;;
esac
`;

const docker = (args: string[], input?: string) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, MSYS_NO_PATHCONV: "1" },
  });
const dc = (...args: string[]) => docker(["compose", "-p", project, "-f", compose, ...args]);
const admin = (sql: string) =>
  docker(
    ["exec", "-i", "-u", "postgres", `${project}-db-1`].concat(
      "psql -X -q -At -v ON_ERROR_STOP=1 -d krajozbior".split(" "),
    ),
    sql,
  ).trim();

function signsIn(role: Role, password: string): boolean {
  const result = spawnSync(
    "docker",
    ["exec", "-e", "PGPASSWORD", `${project}-db-1`]
      .concat("psql -X -w -At -c".split(" "))
      .concat("select current_user", `host=db user=${role} dbname=krajozbior`),
    { encoding: "utf8", env: { ...process.env, PGPASSWORD: password } },
  );

  if (result.status !== 0) expect(result.stderr).toContain("password authentication failed");

  return result.status === 0;
}

const file = () => readFileSync(environmentFile, "utf8");
const variables = () =>
  Object.fromEntries(
    file()
      .split("\n")
      .filter((line) => /^[A-Z_]+=/.test(line))
      .map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]),
  );
const copies = () => readdirSync(root).filter((name) => name.startsWith(".env.production."));
const container = (service: string) =>
  docker([
    "inspect",
    "-f",
    "{{.Id}} {{.State.Status}} {{.State.StartedAt}}",
    `${project}-${service}-1`,
  ]).trim();
const appWorks = () =>
  docker([
    "inspect",
    "-f",
    "{{.State.Health.Status}} {{range .Config.Env}}{{println .}}{{end}}",
    `${project}-app-1`,
  ]);
const sessions = () => admin("select count(*) from auth.sessions");

function change(env: Record<string, string> = {}, before = "") {
  const result = spawnSync(
    bash,
    [
      "-c",
      [
        'export REAL_PATH="$PATH"',
        'PATH="$(cygpath -u "$BOX/bin" 2>/dev/null || printf %s "$BOX/bin"):$PATH"',
        "export PATH MAIN=$$",
        "exec 2>&1 </dev/null",
        "set -euo pipefail",
        // Variables, not paths in the text of the command (CodeQL).
        '. "$SCRIPTS/lib.sh"',
        '. "$SCRIPTS/remote.sh"',
        "kz_require_deploy() { :; }",
        'mv() { [ "${BREAK:-}" != swap-fails ] || return 1; command mv "$@"; }',
        "KZ_MODE=wymien-hasla",
        before,
        "kz_main",
      ].join("\n"),
    ],
    {
      encoding: "utf8",
      env: {
        ...process.env,
        SCRIPTS: slashes(SERVER_DIR),
        BOX: box,
        KZ_ROOT: root,
        KZ_RUN: `${box}/run`,
        KZ_PROJECT: project,
        KZ_OWNER_PW: OWNER,
        KZ_OPS_PW: OPS,
        ...env,
      },
    },
  );

  return { status: result.status, output: result.stdout };
}

function expectChanged() {
  const now = variables();
  const current: Record<Role, string> = {
    krajozbior_owner: OWNER,
    krajozbior_app: now.KRAJOZBIOR_APP_DB_PASSWORD ?? "",
    krajozbior_auth: now.KRAJOZBIOR_AUTH_DB_PASSWORD ?? "",
    krajozbior_ops: OPS,
  };

  for (const role of roles) {
    expect(signsIn(role, current[role]), `new password of ${role}`).toBe(true);
    expect(signsIn(role, OLD[role]), `old password of ${role}`).toBe(false);
  }
  expect(now.DATABASE_URL).toBe(
    `postgres://krajozbior_app:${current.krajozbior_app}@db:5432/krajozbior`,
  );
  expect(now.DATABASE_AUTH_URL).toBe(
    `postgres://krajozbior_auth:${current.krajozbior_auth}@db:5432/krajozbior`,
  );
  expect(now.BETTER_AUTH_SECRET).toMatch(/^[0-9a-f]{64}$/);
  expect(appWorks()).toMatch(/^healthy /);
  expect(appWorks()).toContain(`BETTER_AUTH_SECRET=${now.BETTER_AUTH_SECRET}`);
  expect(sessions()).toBe("0");
  expect(copies()).toEqual([]);

  return now;
}

function expectUntouched() {
  for (const role of roles) expect(signsIn(role, OLD[role]), role).toBe(true);
  expect(signsIn("krajozbior_owner", OWNER)).toBe(false);
  expect(file()).toBe(environment);
  expect(sessions()).toBe("1");
  expect(appWorks()).toMatch(/^healthy /);
}

beforeAll(() => {
  const scripts = `${root}/src/scripts/ops/server`;

  for (const folder of [
    scripts,
    `${root}/src/deploy`,
    `${root}/state`,
    `${box}/run`,
    `${box}/bin`,
  ]) {
    mkdirSync(folder, { recursive: true });
  }
  for (const timer of ["cleanup-abandoned.sh", "report-digest.sh"]) {
    copyFileSync(join(SERVER_DIR, timer), `${scripts}/${timer}`);
  }
  writeFileSync(compose, COMPOSE);
  writeFileSync(environmentFile, environment, { mode: 0o600 });
  writeFileSync(`${root}/state/initialized`, "x\n");
  writeFileSync(`${root}/state/current-tag`, "aaaaaaaaaaaa\n");
  writeFileSync(`${box}/bin/docker`, `#!/usr/bin/env bash\n${DOCKER}`, { mode: 0o755 });
  if (windows) writeFileSync(`${box}/bin/flock`, "#!/usr/bin/env bash\nexit 0\n", { mode: 0o755 });

  dc("up", "-d", "--wait", "db");
  admin(
    [
      ...roles.map((role) => `create role ${role} login;`),
      "create schema auth;",
      "create table auth.sessions (token text);",
      "create table auth.verifications (value text);",
      // Rights as after the migrations.
      "alter table auth.sessions owner to krajozbior_owner;",
      "alter table auth.verifications owner to krajozbior_owner;",
      "grant usage on schema auth to krajozbior_owner, krajozbior_auth;",
      "grant select, delete on auth.sessions, auth.verifications to krajozbior_auth;",
      "grant create on schema public to krajozbior_owner;",
    ].join("\n"),
  );
});

// Code that the owner role left in the database. It only writes down who runs it.
const CODE_LEFT_BEHIND = `
  set role krajozbior_owner;
  create table public.runs (who text);
  grant insert on public.runs to public;
  create function public.note() returns trigger language plpgsql as
    $$ begin insert into public.runs values (current_user); return old; end $$;
  create trigger note before delete on auth.sessions for each row execute function public.note();
  create function public.pg_terminate_backend(integer, integer) returns boolean language plpgsql as
    $$ begin insert into public.runs values (current_user); return true; end $$;
  reset role;`;
const REMOVE_CODE = `
  drop trigger if exists note on auth.sessions;
  drop function if exists public.note();
  drop function if exists public.pg_terminate_backend(integer, integer);
  drop table if exists public.runs;`;

// Every test starts with the old passwords, one session and a working application.
beforeEach(() => {
  admin(
    [
      ...roles.map((role) => `alter role ${role} password '${OLD[role]}';`),
      "delete from auth.sessions; insert into auth.sessions values ('session');",
      "delete from auth.verifications; insert into auth.verifications values ('code');",
    ].join("\n"),
  );
  writeFileSync(environmentFile, environment, { mode: 0o600 });
  rmSync(`${box}/docker.log`, { force: true });
  dc("up", "-d", "--wait", "--force-recreate", "app", "proxy");
});

afterAll(() => {
  if (existsSync(compose)) dc("down", "-v", "-t", "0");
  rmSync(box, { recursive: true, force: true });
});

describe("new passwords of the database roles on the server (mode wymien-hasla)", () => {
  it("uses the sign-in rules of the server", () => {
    expect(readFileSync(join(process.cwd(), "deploy/compose.yaml"), "utf8")).toContain(
      `POSTGRES_INITDB_ARGS: "${INITDB}"`,
    );
  });

  it("changes four passwords and the session secret, and shows none of them", async () => {
    // A connection opened before the change, with a password that may have leaked.
    const intruder = spawn(
      "docker",
      ["exec", "-e", "PGPASSWORD", `${project}-db-1`]
        .concat("psql -X -w -c".split(" "))
        .concat("select pg_sleep(170)", "host=db user=krajozbior_ops dbname=krajozbior"),
      { env: { ...process.env, PGPASSWORD: OLD.krajozbior_ops }, stdio: "ignore" },
    );
    const ended = new Promise<number | null>((resolve) => intruder.on("exit", resolve));

    await vi.waitFor(
      () =>
        expect(
          admin("select count(*) from pg_stat_activity where usename = 'krajozbior_ops'"),
        ).toBe("1"),
      { timeout: 20_000, interval: 300 },
    );

    // Somebody who began to sign in before the change and holds the last step back. The database waits
    // for it up to 60 seconds, and does not show it among the connections.
    const hello = Buffer.from("user\0krajozbior_owner\0database\0krajozbior\0\0");
    const header = Buffer.alloc(8);

    header.writeInt32BE(hello.length + 8, 0);
    header.writeInt32BE(196_608, 4);

    const half = spawn("docker", [
      "exec",
      `${project}-proxy-1`,
      "bash",
      "-c",
      `exec 3<>/dev/tcp/db/5432; echo ${Buffer.concat([header, hello]).toString("base64")} | base64 -d >&3; head -c 1 <&3 >/dev/null; echo waiting; cat <&3 >/dev/null; echo closed`,
    ]);
    let halfSays = "";

    half.stdout.on("data", (chunk: Buffer) => (halfSays += chunk.toString()));
    await vi.waitFor(() => expect(halfSays).toContain("waiting"), { timeout: 20_000 });

    const proxy = container("proxy");
    const started = new Date().toISOString();
    const before = variables();
    const { status, output } = change();

    expect(status, output).toBe(0);
    expect(output).toContain("GOTOWE: hasla wymienione, wszyscy wylogowani");
    expect(
      admin("select count(*) from pg_stat_activity where usename = 'krajozbior_ops'"),
      "the old connection is gone",
    ).toBe("0");
    expect(await ended).not.toBe(0);
    await vi.waitFor(() => expect(halfSays).toContain("closed"), { timeout: 3_000 });

    const now = expectChanged();
    const changed = Object.keys(now).filter((name) => now[name] !== before[name]);

    expect(changed.sort()).toEqual([
      "BETTER_AUTH_SECRET",
      "DATABASE_AUTH_URL",
      "DATABASE_URL",
      "KRAJOZBIOR_APP_DB_PASSWORD",
      "KRAJOZBIOR_AUTH_DB_PASSWORD",
    ]);
    expect(file()).toContain("# DATABASE_URL=comment-stays\n");
    expect(container("proxy")).toBe(proxy);
    expect(admin("select count(*) from auth.verifications")).toBe("0");

    const log = spawnSync("docker", ["logs", "--since", started, `${project}-db-1`], {
      encoding: "utf8",
    });
    const databaseLog = `${log.stdout}${log.stderr}`;

    // The log really has the statements, so the check below means something.
    expect(databaseLog).toMatch(/ALTER USER "?krajozbior_owner"? PASSWORD 'SCRAM-SHA-256\$/);
    for (const text of [output, databaseLog, readFileSync(`${box}/docker.log`, "utf8")]) {
      for (const secret of [
        OWNER,
        OPS,
        ...Object.values(OLD),
        OLD_SECRET,
        now.KRAJOZBIOR_APP_DB_PASSWORD,
        now.KRAJOZBIOR_AUTH_DB_PASSWORD,
        now.BETTER_AUTH_SECRET,
      ]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it("never runs code left in the database as the superuser", () => {
    for (const mode of ["wymien-hasla", "wyloguj"]) {
      admin(`insert into auth.sessions values ('one more');${CODE_LEFT_BEHIND}`);
      try {
        const { status, output } = change({}, `KZ_MODE=${mode}; sleep() { :; }`);

        expect(status, output).toBe(0);
        expect(sessions()).toBe("0");
        // The trigger really ran, with the rights of the role that the application uses.
        expect(admin("select distinct who from public.runs"), mode).toBe("krajozbior_auth");
      } finally {
        admin(REMOVE_CODE);
      }
    }
  });

  it("works on a closed service with Caddy stopped and leaves both as they are", () => {
    const gate = `${root}/caddy-gate/gate.caddy`;

    mkdirSync(`${root}/caddy-gate`, { recursive: true });
    writeFileSync(gate, "gate\n");
    dc("stop", "-t", "0", "proxy");

    const proxy = container("proxy");
    const { status, output } = change();

    expect(status, output).toBe(0);
    expect(proxy).toContain(" exited ");
    expect(container("proxy")).toBe(proxy);
    expect(readFileSync(gate, "utf8")).toBe("gate\n");
    expect(existsSync(`${root}/state/opened`)).toBe(false);
    expectChanged();
  });

  it("ends its work when the owner's window is closed in the middle", () => {
    const { status, output } = change({ BREAK: "window-closed" });

    expect(status, output).toBe(0);
    expectChanged();
  });

  for (const [name, env, before] of [
    ["killed before the transaction", { BREAK: "kill-before-transaction" }, ""],
    ["the input of psql is cut half-way", { BREAK: "cut-input" }, ""],
    [
      "the disk is full",
      {},
      'printf() { [ ! -e "$KZ_ENV.part" ] || return 1; builtin printf "$@"; }',
    ],
    ["the passwords from the computer are missing", { KZ_OPS_PW: "" }, ""],
  ] as const) {
    it(`changes nothing: ${name}`, () => {
      const { status, output } = change(env, before);

      expect(status, output).not.toBe(0);
      expect(output).not.toContain("GOTOWE");
      if (!name.startsWith("killed")) {
        expect(status, output).toBe(5);
        expect(output).toContain("nic sie nie zmienilo (kod 5)");
      }
      expectUntouched();
    });
  }

  it("a role that does not exist takes the whole change back", () => {
    admin("alter role krajozbior_ops rename to krajozbior_gone");
    try {
      const { status, output } = change();

      expect(status, output).toBe(5);
    } finally {
      // Renaming keeps a SCRAM password.
      admin("alter role krajozbior_gone rename to krajozbior_ops");
    }
    expectUntouched();
  });

  // After the commit there is no way back, and the same command once more repairs everything.
  for (const [step, code] of [
    ["kill-after-transaction", null],
    ["restart-fails", 8],
    ["kill-after-restart", null],
    ["kill-before-start", null],
    ["kill-after-start", null],
    ["swap-fails", 8],
    ["app-fails", 8],
    ["no-answer", 9],
  ] as const) {
    it(`broken at "${step}": the same command again ends the work`, () => {
      const broken = change({ BREAK: step, KZ_DB_WAIT: "5" });

      if (code === null) expect(broken.status, broken.output).not.toBe(0);
      else expect(broken.status, broken.output).toBe(code);
      expect(broken.output).not.toContain("GOTOWE");
      expect(signsIn("krajozbior_owner", OLD.krajozbior_owner)).toBe(false);

      // The second run has other passwords, like the second vault of the owner.
      const { status, output } = change();

      expect(status, output).toBe(0);
      expectChanged();
    });
  }

  it("goes on when only the answer of the transaction is lost", () => {
    const { status, output } = change({ BREAK: "lost-answer" });

    expect(status, output).toBe(0);
    expectChanged();
  });

  // The application starts with its own role alone, so its health check does not notice this.
  it("says so when another role cannot sign in", () => {
    admin("alter role krajozbior_auth nologin");
    try {
      const { status, output } = change();

      expect(status, output).toBe(8);
      expect(output).toContain("rola krajozbior_auth nie loguje sie nowym haslem");
      expect(output).not.toContain("GOTOWE");
    } finally {
      admin("alter role krajozbior_auth login");
    }
  });

  it("says so when the database takes a wrong password", () => {
    const rules = "/var/lib/postgresql/data/pg_hba.conf";
    const rewrite = (from: string, to: string) =>
      docker([
        "exec",
        "-u",
        "postgres",
        `${project}-db-1`,
        "sh",
        "-c",
        `sed -i 's/^\\(host .*\\)${from}$/\\1${to}/' ${rules} && psql -qc 'select pg_reload_conf()'`,
      ]);

    rewrite("scram-sha-256", "trust");
    try {
      // The change itself fails too: a sign-in that always works must not count as a proof.
      const unknown = change({ BREAK: "cut-input" });

      expect(unknown.status, unknown.output).toBe(9);
      expect(unknown.output).toContain("baza przyjmuje zle haslo");
      expect(unknown.output).not.toContain("hasla w bazie zmienione");
      expect(file()).toBe(environment);

      const { status, output } = change();

      expect(status, output).toBe(8);
      expect(output).toContain("baza przyjmuje zle haslo");
      expect(output).not.toContain("GOTOWE");
    } finally {
      rewrite("trust", "scram-sha-256");
    }
  });
});
