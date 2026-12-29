import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

// `wdroz.ps1 -KluczBrevo` (mode `klucz-brevo` of remote.sh) and the lock shared by every command that
// uses the passwords and keys. The real scripts run from `kz_main` on; only docker and curl are
// stand-ins. On Linux (CI) the lock is the real `flock`; Git Bash has none, so Windows uses a stand-in.
vi.setConfig({ testTimeout: 60_000 });

const windows = process.platform === "win32";
const bash = windows ? "C:\\Program Files\\Git\\bin\\bash.exe" : "bash";
const bashIt = it.skipIf(windows && !existsSync(bash));
const linuxIt = it.skipIf(windows);

const SERVER_DIR = join(process.cwd(), "scripts/ops/server");
const TIMERS = ["cleanup-abandoned.sh", "report-digest.sh"];
const slashes = (path: string) => path.replaceAll("\\", "/");

const OLD = "xkeysib-old-0123456789abcdef";
const NEW = "xkeysib-new-0123456789abcdef";
const envFile = (key: string) =>
  [
    "# BREVO_API_KEY=comment-stays",
    "OTHER_BREVO_API_KEY=stays",
    "DATABASE_URL=postgres://krajozbior_app:p%40ss\\w@db:5432/krajozbior",
    `  export BREVO_API_KEY=${key}`,
    "EMAIL_FROM=Krajozbior <noreply@krajozbior.example>",
    `BREVO_API_KEY=${key}`,
    "EMAIL_TRANSPORT=brevo",
  ].join("\n");

// The application of the stand-in starts with the key that is in the file at that moment, like
// Compose, which reads the file on every `up`. DIE kills the script right after the named step.
const DOCKER = `printf '%s\\n' "$*" >>"$BOX/docker.log"
case "$*" in
  "ps -q "*) [ -z "\${PS_FAILS:-}" ] || exit 1; [ -z "\${OPS_RUNNING:-}" ] || echo container ;;
  *" config -q") [ -z "\${BROKEN_FILE:-}" ] || { echo "unexpected character in BETTER_AUTH_SECRET=quoted-secret"; exit 1; } ;;
  *" up -d --wait "*" --no-deps --force-recreate app")
    [ "\${DIE:-}" != before-start ] || { kill -KILL "$MAIN"; exit 1; }
    key="$(sed -n 's/^ *\\(export \\)\\{0,1\\}BREVO_API_KEY=//p' "$KZ_ROOT/.env.production" | tail -n 1)"
    case " \${BAD:-} " in *" $key "*) echo "container is unhealthy"; rm -f "$BOX/app"; exit 1 ;; esac
    printf '%s' "$key" >"$BOX/app"
    [ "\${DIE:-}" != after-start ] || kill -KILL "$MAIN" ;;
esac
`;
const CURL = `printf '%s\\n' "$*" >>"$BOX/curl.log"
cat >"$BOX/curl.stdin"
printf '%s' "\${CODE:-200}"
exit "\${CURL_EXIT:-0}"
`;
const FLOCK = '[ ! -e "$BOX/busy" ]\n';

function server({ oldTimers = false } = {}) {
  const box = slashes(mkdtempSync(join(tmpdir(), "krajozbior-brevo-key-")));
  const root = `${box}/srv`;
  const scripts = `${root}/src/scripts/ops/server`;

  for (const folder of [scripts, `${root}/state`, `${box}/run`, `${box}/bin`]) {
    mkdirSync(folder, { recursive: true });
  }
  writeFileSync(`${root}/.env.production`, envFile(OLD), { mode: 0o600 });
  writeFileSync(`${root}/state/initialized`, "x\n");
  writeFileSync(`${root}/state/current-tag`, "aaaaaaaaaaaa\n");
  writeFileSync(`${box}/app`, OLD);
  for (const timer of TIMERS) {
    if (oldTimers) writeFileSync(`${scripts}/${timer}`, "kz_ops something\n");
    else copyFileSync(join(SERVER_DIR, timer), `${scripts}/${timer}`);
  }

  const programs: Record<string, string> = { docker: DOCKER, curl: CURL };

  if (windows) programs.flock = FLOCK;
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(`${box}/bin/${name}`, `#!/usr/bin/env bash\n${body}`, { mode: 0o755 });
  }

  function run(script: string, env: Record<string, string> = {}) {
    const result = spawnSync(
      bash,
      [
        "-c",
        [
          'PATH="$(cygpath -u "$BOX/bin" 2>/dev/null || printf %s "$BOX/bin"):$PATH"',
          "export PATH MAIN=$$",
          "exec 2>&1 </dev/null",
          "set -euo pipefail",
          // A variable, not the path in the text of the command (CodeQL).
          '. "$SCRIPTS/lib.sh"',
          '. "$SCRIPTS/remote.sh"',
          "kz_require_deploy() { :; }",
          'ln() { command ln "$@"; [ "${DIE:-}" != copy ] || kill -KILL $$; }',
          'mv() { command mv "$@"; [ "${DIE:-}" != swap ] || kill -KILL $$; [ -z "${SIGNAL:-}" ] || kill -"$SIGNAL" $$; }',
          script,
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
          ...env,
        },
      },
    );

    return { status: result.status, output: result.stdout };
  }

  const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "");

  return {
    box,
    root,
    run,
    change: (env: Record<string, string> = {}, key = NEW, script = "kz_main") =>
      run(`KZ_MODE=klucz-brevo; KZ_BREVO_KEY='${key}'\n${script}`, env),
    file: () => read(`${root}/.env.production`),
    app: () => read(`${box}/app`),
    docker: () => read(`${box}/docker.log`),
    curl: () => ({ args: read(`${box}/curl.log`), stdin: read(`${box}/curl.stdin`) }),
    copies: () => readdirSync(root).filter((name) => name.startsWith(".env.production.")),
  };
}

describe("a new Brevo key on the server (mode klucz-brevo)", () => {
  bashIt("asks Brevo first, changes only the key and recreates only the application", () => {
    const site = server();
    const { status, output } = site.change();

    expect(status, output).toBe(0);
    expect(output).toContain("GOTOWE: klucz Brevo wymieniony");
    expect(site.file()).toBe(envFile(NEW));
    expect(site.app()).toBe(NEW);
    expect(site.copies()).toEqual([]);
    if (!windows) expect(statSync(`${site.root}/.env.production`).mode & 0o777).toBe(0o600);

    // Caddy, the password gate and the mark of the opening are not touched.
    expect(site.docker()).not.toMatch(/proxy|caddy/);
    expect(site.docker()).toContain("--wait-timeout 180");
    expect(existsSync(`${site.root}/state/opened`)).toBe(false);

    // The key goes to curl through standard input, never as an argument, and is never printed.
    expect(site.curl().stdin).toBe(`api-key: ${NEW}\n`);
    expect(site.curl().args).toContain("--max-time 20 -H @- https://api.brevo.com/v3/account");
    for (const text of [output, site.docker(), site.curl().args]) {
      expect(text).not.toContain(NEW);
      expect(text).not.toContain(OLD);
    }
  });

  bashIt("changes nothing and says why when Brevo does not accept the key", () => {
    for (const [env, says] of [
      [{ CODE: "401" }, "Brevo odrzucilo klucz (kod 401)"],
      [{ CODE: "503" }, "Brevo odpowiedzialo bledem (kod 503)"],
      [{ CODE: "000", CURL_EXIT: "28" }, "nie odpowiedzialo w 20 sekund"],
      [{ CODE: "000", CURL_EXIT: "6" }, "brak polaczenia z Brevo"],
    ] as const) {
      const site = server();
      const { status, output } = site.change(env);

      expect(status, output).toBe(5);
      expect(output).toContain(says);
      expect(output).toContain("nic sie nie zmienilo");
      expect(site.file()).toBe(envFile(OLD));
      expect(site.docker()).toBe("");
      expect(site.copies()).toEqual([]);
    }
  });

  bashIt("refuses a text that could break the file, before it asks anybody", () => {
    const site = server();

    for (const key of ["", "short", `${NEW} x`, `${NEW}"`, `${NEW}$HOME`, `${NEW}\nX=1`]) {
      expect(site.change({}, key).status, key).toBe(5);
    }
    expect(site.curl().args).toBe("");
    expect(site.file()).toBe(envFile(OLD));
  });

  bashIt("a full disk changes nothing, also when only one line in the middle does not fit", () => {
    for (const fails of ['[ -e "$KZ_ENV.part" ]', '[[ "${2:-}" = EMAIL_FROM=* ]]']) {
      const site = server();
      const { status, output } = site.change(
        {},
        NEW,
        `printf() { ! ${fails} || return 1; builtin printf "$@"; }\nkz_main`,
      );

      expect(status, output).toBe(5);
      expect(output).toContain("nie udalo sie zapisac nowego pliku");
      expect(site.file()).toBe(envFile(OLD));
      expect(site.docker()).not.toContain("up -d");
      expect(site.copies()).toEqual([]);
    }
  });

  bashIt("a file that was already broken stops it, and Compose does not get to quote it", () => {
    const site = server();
    const { status, output } = site.change({ BROKEN_FILE: "1" });

    expect(status, output).toBe(5);
    expect(output).toContain("plik srodowiska na serwerze ma blad");
    expect(output).not.toContain("quoted-secret");
    expect(site.file()).toBe(envFile(OLD));
    expect(site.docker()).not.toContain("up -d");
  });

  bashIt("says so when the pasted key is the one already in the file", () => {
    const site = server();
    const { status, output } = site.change({}, OLD);

    expect(status, output).toBe(0);
    expect(output).toContain("to ten sam klucz");
    expect(site.file()).toBe(envFile(OLD));
    expect(server().change().output).not.toContain("to ten sam klucz");
  });

  for (const signal of ["HUP", "INT"]) {
    bashIt(`goes on after ${signal} once the file is changed`, () => {
      const site = server();
      const { status, output } = site.change({ SIGNAL: signal });

      expect(status, output).toBe(0);
      expect(site.app()).toBe(NEW);
      expect(site.copies()).toEqual([]);
    });
  }

  bashIt("refuses a file without the variable", () => {
    const site = server();

    writeFileSync(`${site.root}/.env.production`, "EMAIL_TRANSPORT=brevo\n");
    expect(site.change().status).toBe(5);
    expect(site.file()).toBe("EMAIL_TRANSPORT=brevo\n");
  });

  bashIt("puts the old key back when the application does not start with the new one", () => {
    const site = server();
    const { status, output } = site.change({ BAD: NEW });

    expect(status, output).toBe(6);
    expect(output).toContain("nowy klucz NIE zostal zapisany");
    expect(output).not.toContain("GOTOWE");
    expect(site.file()).toBe(envFile(OLD));
    expect(site.app()).toBe(OLD);
    expect(site.copies()).toEqual([]);
  });

  bashIt("says so when the application does not start with the old file either", () => {
    const site = server();
    const { status, output } = site.change({ BAD: `${NEW} ${OLD}` });

    expect(status, output).toBe(7);
    expect(site.file()).toBe(envFile(OLD));
    expect(site.copies()).toEqual([]);
    // The cause is gone: the same command again ends the work.
    expect(site.change().status).toBe(0);
    expect(site.app()).toBe(NEW);
  });

  for (const [step, key, app] of [
    ["copy", OLD, OLD],
    ["swap", NEW, OLD],
    ["before-start", NEW, OLD],
    ["after-start", NEW, NEW],
  ] as const) {
    bashIt(`killed after the step "${step}": the same command again ends the work`, () => {
      const site = server();
      const killed = site.change({ DIE: step });

      expect(killed.status).not.toBe(0);
      expect(killed.output).not.toContain("GOTOWE");
      expect(site.file()).toBe(envFile(key));
      expect(site.app()).toBe(app);

      const { status, output } = site.change();

      expect(status, output).toBe(0);
      expect(site.file()).toBe(envFile(NEW));
      expect(site.app()).toBe(NEW);
      expect(site.copies()).toEqual([]);
    });
  }

  bashIt("ends its work also when the owner's window is gone", () => {
    const site = server();

    // `head` reads the first message (the file is already changed) and closes the pipe.
    site.change({ BAD: NEW }, NEW, "(kz_main) | head -n 1 || true");

    expect(site.file()).toBe(envFile(OLD));
    expect(site.app()).toBe(OLD);
    expect(site.copies()).toEqual([]);
  });

  bashIt(
    "an older version of the service gives a warning, and stops it only with a job at work",
    () => {
      const quiet = server({ oldTimers: true });
      const done = quiet.change();

      expect(done.status, done.output).toBe(0);
      expect(done.output).toContain("UWAGA: dzialajaca wersja serwisu nie zna blokady");

      const working = server({ oldTimers: true });
      const refused = working.change({ OPS_RUNNING: "1" });

      expect(refused.status, refused.output).toBe(5);
      expect(refused.output).toContain("inne polecenie jeszcze trwa");
      expect(working.file()).toBe(envFile(OLD));

      // No answer from Docker is not "nothing is at work".
      const silent = server({ oldTimers: true });

      expect(silent.change({ PS_FAILS: "1" }).status).toBe(5);
      expect(silent.file()).toBe(envFile(OLD));

      // The current timers wait for the lock themselves, so a container alone stops nothing.
      expect(server().change({ OPS_RUNNING: "1" }).status).toBe(0);
    },
  );

  bashIt("a mode without the lock never deletes the copies of a change that is under way", () => {
    const site = server();

    writeFileSync(`${site.root}/.env.production.stary`, "in use");
    site.run("KZ_MODE=diagnoza; kz_mode_diagnoza() { :; }; kz_main");

    expect(site.copies()).toEqual([".env.production.stary"]);
  });
});

describe("one lock for the commands that use the passwords and keys", () => {
  const remote = readFileSync(join(SERVER_DIR, "remote.sh"), "utf8");
  const modes = [...remote.matchAll(/^ {4}([a-z-]+)\) (kz_mode_[a-z_]+) ;;$/gm)];
  const FREE = ["diagnoza", "otworz", "zamknij", "wyloguj", "odtworz"];
  // A second process holds the lock (Linux) or the stand-in says so (Windows).
  const HOLD = windows
    ? ': >"$BOX/busy"'
    : '( exec 8>>"$KZ_RUN/secrets.lock"; flock 8; : >"$BOX/ready"; exec sleep 20 ) >/dev/null &\nholder=$!\nuntil [ -e "$BOX/ready" ]; do sleep 0.05; done';
  const RELEASE = windows ? "" : 'kill "$holder"';

  bashIt("a busy lock stops them at once with code 5, and never the emergency modes", () => {
    const site = server();
    const { output } = site.run(
      [
        HOLD,
        ...modes.map(([, , name]) => `${name}() { echo "ran"; }`),
        ...modes.map(
          ([, mode]) =>
            `s=0; out="$(set +e; KZ_MODE=${mode}; (set -e; kz_main); echo "code $?")"; echo "${mode}: $out" | tr '\\n' ' '; echo`,
        ),
        RELEASE,
      ].join("\n"),
    );
    const lines = output.split("\n").filter((line) => /^[a-z-]+: /.test(line));

    expect(modes.length).toBeGreaterThan(10);
    expect(lines, output).toHaveLength(modes.length);
    for (const line of lines) {
      const mode = line.split(":")[0];

      if (FREE.includes(mode)) {
        expect(line).toBe(`${mode}: ran code 0 `);
      } else {
        expect(line).toContain("inne polecenie jeszcze trwa");
        expect(line).toContain("code 5");
        expect(line).not.toContain("ran");
      }
    }
  });

  linuxIt("the lock is free again after the holder was killed", () => {
    const site = server();
    const { output } = site.run(
      `${HOLD}\nkill -KILL "$holder"; wait "$holder" || true\nkz_secrets_lock 0 && echo "taken"`,
    );

    expect(output).toContain("taken");
  });

  // git may leave its housekeeping working in the background after the command has ended.
  linuxIt("a program that git leaves behind does not keep the lock", () => {
    const site = server();

    writeFileSync(
      `${site.box}/bin/git`,
      '#!/usr/bin/env bash\ncase "$*" in *clone*|*fetch*) sleep 20 >/dev/null 2>&1 & ;; esac\n',
      { mode: 0o755 },
    );
    for (const cloned of [false, true]) {
      if (cloned) mkdirSync(`${site.root}/src/.git`);
      const { status, output } = site.run(
        [
          `(KZ_REPO_URL=x; kz_secrets_lock 0; kz_checkout ${"a".repeat(40)})`,
          'kz_secrets_lock 0 && echo "free"',
        ].join("\n"),
      );

      expect(status, output).toBe(0);
      expect(output).toContain("free");
    }
  });

  for (const timer of TIMERS) {
    linuxIt(`${timer} waits until the lock is free`, () => {
      const site = server();

      writeFileSync(
        `${site.root}/.env.production`,
        `${envFile(OLD)}\nDATABASE_AUTH_URL=x\nBETTER_AUTH_SECRET=x\nBETTER_AUTH_URL=x\nAUTH_CLIENT_IP_HEADER=x\n`,
      );
      const { status, output } = site.run(
        `${HOLD.replace("sleep 20", "sleep 3")}\nstart=$SECONDS\nbash "$SCRIPTS/${timer}"\necho "waited=$((SECONDS - start))"`,
      );

      expect(status, output).toBe(0);
      expect(Number(/waited=(\d+)/.exec(output)?.[1])).toBeGreaterThanOrEqual(2);
      expect(site.docker()).toContain("--profile ops run --rm");
    });

    bashIt(`${timer} does nothing and ends with an error when the lock stays busy`, () => {
      const site = server();

      writeFileSync(`${site.box}/bin/flock`, "#!/usr/bin/env bash\nexit 1\n", { mode: 0o755 });
      const { status, output } = site.run(`bash "$SCRIPTS/${timer}"`);

      expect(status, output).toBe(1);
      expect(output).toContain("inne polecenie jeszcze trwa");
      expect(site.docker()).toBe("");
    });
  }
});
