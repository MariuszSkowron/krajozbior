import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

// Starting PowerShell processes is slow on Windows under load (review F-K4, N3).
vi.setConfig({ testTimeout: 30_000 });

// F-K4 (E11): the PowerShell side of the deployment (scripts/ops/deploy-lib.ps1) is tested without a
// server: configuration, commit check, vault text, payload, report masking, host key pinning.
// The owner runs Windows PowerShell 5.1; CI runs the same file in PowerShell 7 (`pwsh`).
// Nothing here opens a connection, reads the secrets folder or runs deploy.ps1.

const root = process.cwd();
const OPS_DIR = join(root, "scripts/ops");
const LIB = join(OPS_DIR, "deploy-lib.ps1");
const PS_SCRIPTS = [
  "deploy-lib.ps1",
  "deploy.ps1",
  "deploy-showcase.ps1",
  "wdroz.template.ps1",
  "new-deploy-secrets.ps1",
];
const GIT_BASH = "C:\\Program Files\\Git\\bin\\bash.exe";

function findPowerShell(): string | undefined {
  for (const candidate of process.platform === "win32" ? ["powershell.exe", "pwsh"] : ["pwsh"]) {
    try {
      execFileSync(candidate, ["-NoProfile", "-Command", "exit 0"], { stdio: "ignore" });

      return candidate;
    } catch {
      // try the next one
    }
  }

  return undefined;
}

const powershell = findPowerShell();
const requirePowerShell = process.env.CI === "true";

if (powershell === undefined && !requirePowerShell) {
  console.warn(
    "tests/scripts/ops-deploy-lib: PowerShell is not installed, so these tests are skipped.",
  );
}

const psIt = it.skipIf(powershell === undefined && !requirePowerShell);

type Run = { status: number; stdout: string; stderr: string };

function ps(script: string): Run {
  const result = spawnSync(
    powershell ?? "pwsh",
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      // The catch prints the plain message: PowerShell's own error view wraps long messages at
      // the console width (80 columns on Linux CI), which would split the phrases checked below.
      `$ErrorActionPreference = 'Stop'; try { . '${LIB.replaceAll("'", "''")}'; ${script} } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`,
    ],
    { encoding: "utf8" },
  );

  return { status: result.status ?? -1, stdout: result.stdout.trim(), stderr: result.stderr };
}

function psJson<T>(expression: string): T {
  // -InputObject keeps a one-element array an array (a pipeline would unwrap it).
  const result = ps(`ConvertTo-Json -Compress -Depth 4 -InputObject $(${expression})`);

  expect(result.status, result.stderr).toBe(0);

  return JSON.parse(result.stdout) as T;
}

const psString = (value: string) => `'${value.replaceAll("'", "''")}'`;

const withoutComments = (text: string) =>
  text
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("#"))
    .join("\n");

describe("PowerShell scripts", () => {
  for (const script of PS_SCRIPTS) {
    psIt(`${script} parses without errors`, () => {
      const path = join(OPS_DIR, script);
      const result = ps(
        `$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseFile(${psString(path)}, [ref]$null, [ref]$errors); $errors.Count`,
      );

      expect(result.stdout, result.stderr).toBe("0");
    });
  }

  it("are ASCII-only (Windows PowerShell 5.1 reads BOM-less files as ANSI)", () => {
    for (const script of PS_SCRIPTS) {
      expect(readFileSync(join(OPS_DIR, script), "utf8"), script).toMatch(/^[\t\r\n\x20-\x7e]*$/);
    }
  });

  it("never print secrets and never use the agent of the remote shell", () => {
    for (const script of PS_SCRIPTS) {
      const text = readFileSync(join(OPS_DIR, script), "utf8");

      expect(text, script).not.toMatch(
        /Write-(Host|Output)[^\n]*\$(vault|ownerPw|opsPw|brevo|adminPw|restoreKey)\b/i,
      );
      expect(text, script).not.toMatch(/ssh-agent|ssh-add/);
    }
  });
});

describe("serwer.conf (Read-DeployConfig)", () => {
  psIt("reads the address, defaults and optional keys", () => {
    const config = psJson<Record<string, unknown>>(
      `Read-DeployConfig "# komentarz\`nAddress=192.0.2.10\`nBackupPublicKey=age1${"q".repeat(58)}\`nReportDir=C:\\x\\.data\\deploy"`,
    );

    expect(config).toMatchObject({
      Address: "192.0.2.10",
      Port: 22,
      SiteHost: "krajozbior.pl",
      EmailFrom: "noreply@krajozbior.pl",
      BackupPublicKey: `age1${"q".repeat(58)}`,
    });
  });

  psIt("reads the address of the application errors check", () => {
    expect(
      psJson<Record<string, unknown>>(
        'Read-DeployConfig "Address=192.0.2.10`nHealthcheckErrorsUrl=https://hc.example/e"',
      ),
    ).toMatchObject({ HealthcheckErrorsUrl: "https://hc.example/e" });
  });

  psIt("reads the address of the photo backup check", () => {
    expect(
      psJson<Record<string, unknown>>(
        'Read-DeployConfig "Address=192.0.2.10`nHealthcheckPhotosUrl=https://hc.example/p"',
      ),
    ).toMatchObject({ HealthcheckPhotosUrl: "https://hc.example/p" });
  });

  it("every healthcheck address goes from the secrets script to the server", () => {
    const deploy = readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8");
    const secrets = readFileSync(join(OPS_DIR, "new-deploy-secrets.ps1"), "utf8");

    for (const [key, name] of [
      ["HealthcheckBackupUrl", "KZ_HC_BACKUP"],
      ["HealthcheckRestoreUrl", "KZ_HC_RESTORE"],
      ["HealthcheckHealthUrl", "KZ_HC_HEALTH"],
      ["HealthcheckErrorsUrl", "KZ_HC_ERRORS"],
      ["HealthcheckPhotosUrl", "KZ_HC_PHOTOS"],
    ]) {
      expect(deploy).toContain(`@('${key}', '${name}')`);
      expect(secrets).toContain(`[string]$${key} = ''`);
      expect(secrets).toContain(`${key} = $${key}`);
    }
  });

  for (const [text, message] of [
    ["Port=22", "Address must be"],
    ["Address=300.1.1.1", "Address must be"],
    ["Address=192.0.2.10\nPort=0", "Port must be"],
    ["Address=192.0.2.10\nUser=root", "unknown key User"],
    ["Address=192.0.2.10\nBackupPublicKey=age1abc", "BackupPublicKey must be"],
    ["Address=192.0.2.10\nHealthcheckBackupUrl=http://x", "HealthcheckBackupUrl must be"],
    ["Address=192.0.2.10\nHealthcheckErrorsUrl=http://x", "HealthcheckErrorsUrl must be"],
    ["Address=192.0.2.10\nHealthcheckPhotosUrl=http://x", "HealthcheckPhotosUrl must be"],
    ["Address=192.0.2.10\nbroken", "expected KEY=VALUE"],
  ] as const) {
    psIt(`refuses: ${message} (${text.split("\n").at(-1)})`, () => {
      const result = ps(`Read-DeployConfig ${psString(text)}`);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(message);
    });
  }
});

describe("validation helpers", () => {
  psIt("accepts only full lowercase commit hashes", () => {
    const sha = "a".repeat(40);

    expect(
      psJson<boolean[]>(
        `@((Test-CommitSha '${sha}'), (Test-CommitSha 'abc1234'), (Test-CommitSha '${sha.toUpperCase()}'), (Test-CommitSha '${sha}; rm'))`,
      ),
    ).toEqual([true, false, false, false]);
  });

  psIt("refuses an audit reason with an e-mail address, a quote or a new line", () => {
    expect(
      psJson<boolean[]>(
        `@((Test-AuditReason 'Pierwszy administrator serwisu'), (Test-AuditReason 'dla jan@example.com'), (Test-AuditReason "a'b c"), (Test-AuditReason 'ab'))`,
      ),
    ).toEqual([true, false, false, false]);
  });

  psIt("recognises age keys by their alphabet", () => {
    expect(
      psJson<boolean[]>(
        `@((Test-AgePublicKey 'age1${"q".repeat(58)}'), (Test-AgePublicKey 'age1${"b".repeat(58)}'), (Test-AgeSecretKey 'AGE-SECRET-KEY-1${"Q".repeat(58)}'), (Test-AgeSecretKey 'age-secret-key-1${"q".repeat(58)}'))`,
      ),
    ).toEqual([true, false, true, false]);
  });
});

describe("vault text (magazyn.age before encryption)", () => {
  psIt("generates two different 48-character hex passwords and reads them back", () => {
    const vault = psJson<{ Owner: string; Ops: string }>("ConvertFrom-VaultText (New-VaultText)");

    expect(vault.Owner).toMatch(/^[0-9a-f]{48}$/);
    expect(vault.Ops).toMatch(/^[0-9a-f]{48}$/);
    expect(vault.Owner).not.toBe(vault.Ops);
  });

  psIt("refuses a vault without the ops password, without printing values", () => {
    const result = ps(`ConvertFrom-VaultText "KRAJOZBIOR_OWNER_DB_PASSWORD=${"a".repeat(48)}"`);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("missing or invalid KRAJOZBIOR_OPS_DB_PASSWORD");
    expect(result.stderr).not.toContain("a".repeat(48));
  });
});

describe("payload for the server", () => {
  psIt("quotes plain values, encodes secrets and wraps everything in one block", () => {
    const result = ps(
      `$p = New-RemotePreamble @{ KZ_MODE = 'commit'; KZ_COMMIT = '${"b".repeat(40)}' } @{ KZ_OWNER_PW = 'tajne-haslo-123' }; New-RemotePayload "lib\`r\`n" $p 'mode'`,
    );
    const encoded = Buffer.from("tajne-haslo-123").toString("base64");

    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout.split(/\r?\n/)).toEqual([
      "{",
      "set -euo pipefail",
      "exec 2>&1 </dev/null",
      "lib",
      "",
      `KZ_COMMIT='${"b".repeat(40)}'`,
      "KZ_MODE='commit'",
      `KZ_OWNER_PW="$(kz_b64 '${encoded}')"`,
      "mode",
      "kz_main",
      "}",
    ]);
    expect(result.stdout).not.toContain("tajne-haslo-123");
  });

  psIt("refuses a plain value with a quote (no shell injection through the preamble)", () => {
    const result = ps(`New-RemotePreamble @{ KZ_REASON = "a'; rm -rf /; '" } @{}`);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("may not contain a quote");
  });

  psIt("decodes in bash to the original UTF-8 text", () => {
    const result = ps(`New-RemotePreamble @{} @{ KZ_ORG_NAME = 'Krajozbi' + [char]0x00F3 + 'r' }`);
    const encoded = /kz_b64 '([^']+)'/.exec(result.stdout)?.[1] ?? "";

    expect(Buffer.from(encoded, "base64").toString("utf8")).toBe("Krajozbiór");
  });
});

describe("payload end to end (PowerShell builds it, bash runs it)", () => {
  const bash = process.platform === "win32" ? "C:\\Program Files\\Git\\bin\\bash.exe" : "bash";
  const bashPresent = (() => {
    try {
      execFileSync(bash, ["-c", "true"], { stdio: "ignore" });

      return true;
    } catch {
      return false;
    }
  })();
  const bothIt = it.skipIf((powershell === undefined || !bashPresent) && !requirePowerShell);

  bothIt("decodes the secrets, keeps UTF-8 and leaves nothing on standard input", () => {
    const directory = mkdtempSync(join(tmpdir(), "krajozbior-payload-"));
    const payloadFile = join(directory, "payload.sh");
    const libFile = join(root, "scripts/ops/server/lib.sh");
    const modeText =
      'kz_main() { printf \'mode=%s pw=%s name=%s\\n\' "$KZ_MODE" "$KZ_OWNER_PW" "$KZ_ORG_NAME"; if read -r _; then echo stdin-not-empty; else echo stdin-empty; fi; }';
    const build = ps(
      `$p = New-RemotePayload ([IO.File]::ReadAllText(${psString(libFile)})) (New-RemotePreamble @{ KZ_MODE = 'diagnoza' } @{ KZ_OWNER_PW = 'a b"c$d'; KZ_ORG_NAME = 'Krajozbi' + [char]0x00F3 + 'r' }) ${psString(modeText)}; [IO.File]::WriteAllText(${psString(payloadFile)}, $p, (New-Object Text.UTF8Encoding($false)))`,
    );

    expect(build.status, build.stderr).toBe(0);

    const output = execFileSync(bash, ["-s"], {
      input: readFileSync(payloadFile),
      encoding: "utf8",
    });

    expect(output).toBe('mode=diagnoza pw=a b"c$d name=Krajozbiór\nstdin-empty\n');
  });

  bothIt("carries an import file byte for byte (base64 + SHA-256 checked in bash)", () => {
    const directory = mkdtempSync(join(tmpdir(), "krajozbior-payload-"));
    const payloadFile = join(directory, "payload.sh");
    const libFile = join(root, "scripts/ops/server/lib.sh");
    const modeText =
      "kz_main() { printf '%s' \"$KZ_IMPORT_B64\" | base64 -d | sha256sum | cut -d' ' -f1; echo \"$KZ_IMPORT_SHA256\"; }";
    const build = ps(
      `$b = [Text.Encoding]::UTF8.GetBytes('{"title":"Zamki ' + [char]0x0142 + 'ysiny"}' + [char]10); $p = New-RemotePayload ([IO.File]::ReadAllText(${psString(libFile)})) (New-RemotePreamble @{ KZ_IMPORT_B64 = [Convert]::ToBase64String($b); KZ_IMPORT_SHA256 = (Get-Sha256Hex $b) } @{}) ${psString(modeText)}; [IO.File]::WriteAllText(${psString(payloadFile)}, $p, (New-Object Text.UTF8Encoding($false)))`,
    );

    expect(build.status, build.stderr).toBe(0);

    const [decoded, expected] = execFileSync(bash, ["-s"], {
      input: readFileSync(payloadFile),
      encoding: "utf8",
    })
      .trim()
      .split("\n");
    const original = createHash("sha256").update('{"title":"Zamki łysiny"}\n').digest("hex");

    expect(decoded).toBe(original);
    expect(expected).toBe(original);
  });
});

describe("mode import: checks on the owner's computer (F-K6)", () => {
  const IMPORT_DIR = "C:\\Projekty\\kolekcje";
  const SECRETS = "C:\\Users\\a\\.config\\krajozbior-deploy";
  const problem = (path: string, importDir = IMPORT_DIR, secrets = SECRETS) =>
    psJson<string>(
      `Get-ImportFileProblem ${psString(path)} ${psString(importDir)} ${psString(secrets)}`,
    );

  psIt("serwer.conf: ImportDir must be a full path", () => {
    expect(
      psJson<Record<string, unknown>>(
        `Read-DeployConfig "Address=192.0.2.10\`nImportDir=C:\\x\\kolekcje"`,
      ),
    ).toMatchObject({ ImportDir: "C:\\x\\kolekcje" });

    const relative = ps(`Read-DeployConfig "Address=192.0.2.10\`nImportDir=kolekcje"`);

    expect(relative.status).not.toBe(0);
    expect(relative.stderr).toContain("ImportDir must be a full path");
  });

  psIt("accepts a *-public.ndjson file inside ImportDir (any letter case of the folder)", () => {
    expect(problem(`${IMPORT_DIR}\\fala-1-public.ndjson`)).toBe("");
    expect(problem("c:\\projekty\\KOLEKCJE\\sub\\fala_2.v1-public.ndjson")).toBe("");
  });

  for (const [path, message] of [
    ["", "Brak pliku"],
    ["fala-1-public.ndjson", "pelna sciezke"],
    ["\\Projekty\\kolekcje\\fala-1-public.ndjson", "pelna sciezke"],
    ["C:fala-1-public.ndjson", "pelna sciezke"],
    ["\\\\serwer\\udzial\\fala-1-public.ndjson", "pelna sciezke"],
    [`${IMPORT_DIR}\\fala-1.ndjson`, "Zla nazwa pliku"],
    [`${IMPORT_DIR}\\fala-1-public.ndjson.pem`, "Zla nazwa pliku"],
    [`${IMPORT_DIR}\\-public.ndjson`, "Zla nazwa pliku"],
    [`${SECRETS}\\ssh\\id_ed25519`, "Zla nazwa pliku"],
    ["C:\\Projekty\\inne\\fala-1-public.ndjson", "folderze ImportDir"],
    [`${IMPORT_DIR}\\..\\inne\\fala-1-public.ndjson`, "folderze ImportDir"],
    ["C:\\Projekty\\kolekcje-obok\\fala-1-public.ndjson", "folderze ImportDir"],
    [`${SECRETS}\\fala-1-public.ndjson`, "folderze sekretow"],
  ] as const) {
    psIt(`refuses ${path || "(empty)"}: ${message}`, () => {
      expect(problem(path)).toContain(message);
    });
  }

  psIt("refuses a file in the secrets folder even when ImportDir contains it", () => {
    expect(problem(`${SECRETS}\\repo\\fala-1-public.ndjson`, "C:\\Users\\a")).toContain(
      "folderze sekretow",
    );
  });

  psIt("refuses without ImportDir in serwer.conf", () => {
    expect(problem(`${IMPORT_DIR}\\fala-1-public.ndjson`, "")).toContain("nie ma ImportDir");
  });

  psIt("on disk: missing, empty and too large files are refused; a normal file passes", () => {
    const directory = mkdtempSync(join(tmpdir(), "krajozbior-import-"));
    const ok = join(directory, "fala-public.ndjson");
    const empty = join(directory, "pusty-public.ndjson");
    const big = join(directory, "duzy-public.ndjson");

    writeFileSync(ok, '{"type":"batch"}\n');
    writeFileSync(empty, "");
    writeFileSync(big, Buffer.alloc(8 * 1024 * 1024 + 1, 0x20));

    const disk = (path: string) =>
      psJson<string>(`Get-ImportFileDiskProblem ${psString(path)} ${psString(directory)}`);

    expect(disk(ok)).toBe("");
    expect(disk(join(directory, "brak-public.ndjson"))).toContain("Nie ma takiego pliku");
    expect(disk(empty)).toContain("pusty");
    expect(disk(big)).toContain("8 MiB");
    expect(disk(directory)).toContain("Nie ma takiego pliku");
  });

  // Symbolic links need no privilege on Linux (the CI); on Windows creating them does, and the
  // same branches (reparse points) are checked by the owner's real run, so the test is skipped.
  const psUnixIt = process.platform === "win32" ? it.skip : psIt;

  psUnixIt("on disk: a link to the file and a link to a folder on the way are refused", () => {
    const directory = mkdtempSync(join(tmpdir(), "krajozbior-import-"));
    const elsewhere = mkdtempSync(join(tmpdir(), "krajozbior-import-elsewhere-"));
    const real = join(elsewhere, "prawdziwy-public.ndjson");

    writeFileSync(real, '{"type":"batch"}\n');
    symlinkSync(real, join(directory, "skrot-public.ndjson"));
    symlinkSync(elsewhere, join(directory, "podfolder"));

    const disk = (path: string) =>
      psJson<string>(`Get-ImportFileDiskProblem ${psString(path)} ${psString(directory)}`);

    expect(disk(join(directory, "skrot-public.ndjson"))).toContain("skrotem");
    expect(disk(join(directory, "podfolder", "prawdziwy-public.ndjson"))).toContain(
      "Folder pliku jest skrotem",
    );
  });

  psIt("content: only a file starting with { is sent (a key or the vault is not)", () => {
    const content = (bytes: number[]) =>
      psJson<string>(`Get-ImportContentProblem ([byte[]]@(${bytes.join(",")}))`);

    expect(content([0x7b, 0x22, 0x74])).toBe("");
    expect(content([0x2d, 0x2d, 0x2d, 0x2d, 0x2d])).toContain("nie wyglada na kolekcje");
    expect(content([...Buffer.from("age-encryption.org/v1")])).toContain("nie wyglada");
    expect(content([0xef, 0xbb, 0xbf, 0x7b])).toContain("nie wyglada");
    expect(content([])).toContain("pusty");
  });

  psIt("organisation slug and the audit reason", () => {
    expect(
      psJson<boolean[]>(
        "@((Test-OrgSlug 'krajozbior-redakcja'), (Test-OrgSlug 'Zla Org'), (Test-OrgSlug 'a--b'), (Test-OrgSlug ''))",
      ),
    ).toEqual([true, false, false, false]);
    expect(psJson<string>("New-ImportReason 'fala-1-public.ndjson'")).toBe(
      "Wgranie kolekcji z pliku fala-1-public.ndjson",
    );
  });

  const flow = (answer: string, codes: string) =>
    psJson<{ calls: string[]; code: number; result: string }>(
      `$calls = New-Object System.Collections.Generic.List[string]; $codes = @{ ${codes} }; $r = Invoke-ImportFlow { param($p) $calls.Add($p); $codes[$p] } { ${answer} }; @{ calls = @($calls); code = $r.Code; result = $r.Result }`,
    );

  psIt('answer "nie": only the preview runs, nothing is loaded, exit code 0', () => {
    expect(flow("$false", "preview = 0; apply = 0")).toEqual({
      calls: ["preview"],
      code: 0,
      result: "declined",
    });
  });

  psIt('answer "tak": preview, then the load', () => {
    expect(flow("$true", "preview = 0; apply = 0")).toEqual({
      calls: ["preview", "apply"],
      code: 0,
      result: "applied",
    });
    expect(flow("$true", "preview = 0; apply = 1")).toMatchObject({
      code: 1,
      result: "apply-failed",
    });
  });

  psIt("a failed preview asks nothing and loads nothing", () => {
    expect(flow("throw 'the question must not be asked'", "preview = 1; apply = 0")).toEqual({
      calls: ["preview"],
      code: 1,
      result: "preview-failed",
    });
  });

  psIt("summarises the JSON line of catalog:import in Polish, ignores other lines", () => {
    const preview = JSON.stringify({
      outcome: "preview",
      dryRun: true,
      collections: 2,
      places: 5,
      collectionStates: { create: 2 },
      placeStates: { create: 4, noop: 1 },
    });

    expect(psJson<string>(`Format-ImportSummary ${psString(preview)}`)).toBe(
      "Podglad (w pliku 2 kolekcji i 5 miejsc). Kolekcje: create=2. Miejsca: create=4, noop=1.",
    );
    expect(
      psJson<string>(
        `Format-ImportSummary ${psString(JSON.stringify({ outcome: "refused", code: "host_mismatch" }))}`,
      ),
    ).toBe("Odmowa: host_mismatch.");
    expect(ps("$null -eq (Format-ImportSummary '[krajozbior] GOTOWE')").stdout).toBe("True");
  });

  psIt("publication (D-68): reason, count in the preview and results after the load", () => {
    expect(psJson<string>("New-ImportReason 'fala-1-public.ndjson' $true")).toBe(
      "Wgranie i publikacja kolekcji z pliku fala-1-public.ndjson",
    );

    const preview = JSON.stringify({
      outcome: "preview",
      dryRun: true,
      collections: 2,
      places: 5,
      collectionStates: { create: 2 },
      placeStates: { create: 5 },
      publishable: [
        { line: 2, importKey: "col:a", title: "Zamki nad Odra" },
        { line: 3, importKey: "col:b", title: "Wieze widokowe" },
      ],
      publishableCount: 2,
    });

    expect(psJson<string>(`Format-ImportSummary ${psString(preview)}`)).toBe(
      "Podglad (w pliku 2 kolekcji i 5 miejsc). Kolekcje: create=2. Miejsca: create=5. Do publikacji kolekcji: 2.",
    );
    expect(psJson<string[]>(`@(Get-ImportPublishableLines ${psString(preview)})`)).toEqual([
      "  linia 2: Zamki nad Odra (col:a)",
      "  linia 3: Wieze widokowe (col:b)",
    ]);
    expect(psJson<number>(`Get-ImportPublishableCount ${psString(preview)}`)).toBe(2);
    // A preview without --publish, other lines and broken JSON give no list.
    expect(
      psJson<number>(
        `@(Get-ImportPublishableLines ${psString(JSON.stringify({ outcome: "preview", collections: 1 }))}).Count`,
      ),
    ).toBe(0);
    expect(psJson<number>("@(Get-ImportPublishableLines '[krajozbior] GOTOWE').Count")).toBe(0);
    expect(psJson<number>("Get-ImportPublishableCount '{\"outcome\": broken'")).toBe(-1);

    const applied = JSON.stringify({
      outcome: "applied",
      collections: 2,
      places: 5,
      collectionResults: { created: 2 },
      placeResults: { created: 5 },
      publicationResults: { published: 2 },
    });

    expect(psJson<string>(`Format-ImportSummary ${psString(applied)}`)).toBe(
      "Wgrane szkice (w pliku 2 kolekcji i 5 miejsc). Kolekcje: created=2. Miejsca: created=5. Publikacja: published=2.",
    );
  });

  psIt("publication (D-68): control characters in a title or key never reach the console", () => {
    const preview = JSON.stringify({
      outcome: "preview",
      publishable: [{ line: 2, importKey: "col:a\u001b[2J", title: "Zamki\r\u001b[31m nad Odra" }],
      publishableCount: 1,
    });

    // One entry: PowerShell unwraps a one-element array inside $(...), so it comes back as text.
    expect(psJson<string>(`Get-ImportPublishableLines ${psString(preview)}`)).toBe(
      "  linia 2: Zamki??[31m nad Odra (col:a?[2J)",
    );
  });

  psIt("publication (D-68): decision after the preview (-1 no list, 0 nothing, N asks)", () => {
    expect(
      psJson<string[]>("@(-1, 0, 1, 7 | ForEach-Object { Get-ImportPublishDecision $_ })"),
    ).toEqual(["no-list", "nothing", "ask", "ask"]);
  });

  it("deploy.ps1 asks yes/no only when the decision is 'ask'", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));

    expect(deploy).toContain("Get-ImportPublishDecision $script:importPublishable");
    expect(deploy).toContain("$decision -eq 'no-list'");
    expect(deploy).toContain("$decision -eq 'nothing'");
  });

  it("wdroz.ps1 passes -Publikuj on only with -Import; deploy.ps1 sends the switch in the payload (D-68)", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
    const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));

    expect(starter).toContain("[switch]$Publikuj");
    expect(starter).toContain("if ($Publikuj) { $deployArgs += '-ImportPublish' }");
    expect(starter).toContain("-Publikuj dziala tylko z -Import <plik>.");
    expect(deploy).toContain("[switch]$ImportPublish");
    expect(deploy).toContain("if ($ImportPublish) { $plain.KZ_IMPORT_PUBLISH = '1' }");
    expect(deploy).toContain("-ImportPublish dziala tylko w trybie import.");
    expect(deploy).toContain("New-ImportReason $importName ([bool]$ImportPublish)");
  });

  it("deploy.ps1 checks the file before the vault and any connection; wdroz.ps1 passes it on", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
    const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));
    const secrets = withoutComments(readFileSync(join(OPS_DIR, "new-deploy-secrets.ps1"), "utf8"));
    const check = deploy.indexOf("Get-ImportFileProblem $ImportFile");

    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(deploy.indexOf("Open-Vault"));
    expect(check).toBeLessThan(deploy.indexOf("Get-Tool 'ssh.exe'"));
    expect(deploy).not.toContain("bedzie dostepne po F-K6");
    expect(deploy).toContain("Add-Secret 'KZ_CURATOR_EMAIL' $curator");
    expect(deploy).not.toMatch(/KZ_CURATOR_EMAIL\s*=|\$plain\.KZ_CURATOR_EMAIL/);
    expect(starter).toContain("'-ImportFile', $Import");
    expect(secrets).toContain(
      "Copy-Item -LiteralPath $newTemplate -Destination $starterFile -Force",
    );
    expect(secrets).toContain("$newTemplate = Join-Path $PSScriptRoot 'wdroz.template.ps1'");
    expect(secrets).toContain('"$starterFile.poprzedni-$(Get-Date');
  });

  psIt(
    "wdroz.ps1 and deploy.ps1 refuse an unknown switch instead of ignoring it (old copy, new switch)",
    () => {
      for (const [file, extra] of [
        ["wdroz.template.ps1", []],
        ["deploy.ps1", ["-Mode", "commit", "-Sha", "0000000"]],
      ] as const) {
        const text = readFileSync(join(OPS_DIR, file), "utf8");

        expect(text).toMatch(/\[CmdletBinding\(\)\]\s*\r?\nparam\(/);

        // The binding fails before any line of the script body runs: nothing is read or started.
        const result = spawnSync(
          powershell ?? "pwsh",
          [
            "-NoProfile",
            "-NonInteractive",
            "-File",
            join(OPS_DIR, file),
            ...extra,
            "-PrzelacznikKtorego",
            "Nie-Ma",
          ],
          { encoding: "utf8" },
        );

        expect(result.status, `${file}: ${result.stdout}`).not.toBe(0);
        expect(`${result.stdout}${result.stderr}`).toMatch(/PrzelacznikKtorego/);
      }
    },
  );
});

describe("mode aktualnosci: checks on the owner's computer (E7-R2b)", () => {
  const IMPORT_DIR = "C:\\Projekty\\kolekcje";
  const SECRETS = "C:\\Users\\a\\.config\\krajozbior-deploy";
  const problem = (path: string, importDir = IMPORT_DIR, secrets = SECRETS) =>
    psJson<string>(
      `Get-NewsFileProblem ${psString(path)} ${psString(importDir)} ${psString(secrets)}`,
    );
  const content = (bytes: number[]) =>
    psJson<string>(`Get-NewsContentProblem ([byte[]]@(${bytes.join(",")}))`);

  psIt(
    "accepts an aktualnosci-<name>.ndjson file inside ImportDir (any letter case of the folder)",
    () => {
      expect(problem(`${IMPORT_DIR}\\aktualnosci-pierwsze.ndjson`)).toBe("");
      expect(problem("c:\\projekty\\KOLEKCJE\\sub\\aktualnosci-2026-11.v1.ndjson")).toBe("");
    },
  );

  for (const [path, message] of [
    ["", "Brak pliku"],
    ["aktualnosci-a.ndjson", "pelna sciezke"],
    ["\\Projekty\\kolekcje\\aktualnosci-a.ndjson", "pelna sciezke"],
    ["C:aktualnosci-a.ndjson", "pelna sciezke"],
    ["\\\\serwer\\udzial\\aktualnosci-a.ndjson", "pelna sciezke"],
    [`${IMPORT_DIR}\\aktualnosci.ndjson`, "Zla nazwa pliku"],
    [`${IMPORT_DIR}\\aktualnosci-a.json`, "Zla nazwa pliku"],
    [`${IMPORT_DIR}\\aktualnosci-a.ndjson.pem`, "Zla nazwa pliku"],
    [`${IMPORT_DIR}\\aktualnosci--a.ndjson`, "Zla nazwa pliku"],
    [`${IMPORT_DIR}\\Aktualnosci-a.ndjson`, "Zla nazwa pliku"],
    [`${IMPORT_DIR}\\fala-1-public.ndjson`, "Zla nazwa pliku"],
    [`${SECRETS}\\ssh\\id_ed25519`, "Zla nazwa pliku"],
    ["C:\\Projekty\\inne\\aktualnosci-a.ndjson", "folderze ImportDir"],
    [`${IMPORT_DIR}\\..\\inne\\aktualnosci-a.ndjson`, "folderze ImportDir"],
    ["C:\\Projekty\\kolekcje-obok\\aktualnosci-a.ndjson", "folderze ImportDir"],
    [`${SECRETS}\\aktualnosci-a.ndjson`, "folderze sekretow"],
  ] as const) {
    psIt(`refuses ${path || "(empty)"}: ${message}`, () => {
      expect(problem(path)).toContain(message);
    });
  }

  psIt("refuses without ImportDir in serwer.conf, and the file name alone needs none", () => {
    expect(problem(`${IMPORT_DIR}\\aktualnosci-a.ndjson`, "")).toContain("nie ma ImportDir");
    expect(psJson<string>("Get-NewsFileNameProblem 'C:\\x\\aktualnosci-a.ndjson'")).toBe("");
    expect(psJson<string>("Get-NewsFileNameProblem 'C:\\x\\notatki.ndjson'")).toContain(
      "Zla nazwa pliku",
    );
  });

  psIt("a collection file and a news file never pass as each other", () => {
    expect(
      psJson<boolean[]>(
        "@((Test-NewsFileName 'aktualnosci-a.ndjson'), (Test-ImportFileName 'aktualnosci-a.ndjson'), (Test-NewsFileName 'fala-1-public.ndjson'), (Test-ImportFileName 'fala-1-public.ndjson'))",
      ),
    ).toEqual([true, false, false, true]);
  });

  psIt("content: a news file starts with { and is valid UTF-8 up to 2 MiB", () => {
    expect(content([0x7b, 0x22, 0x74])).toBe("");
    // Every Polish letter, small and capital, as the editors write them (UTF-8).
    expect(content([...Buffer.from('{"title":"ąćęłńóśźż ĄĆĘŁŃÓŚŹŻ"}\n')])).toBe("");
    expect(content([0x2d, 0x2d, 0x2d, 0x2d, 0x2d])).toContain("nie wyglada na aktualnosci");
    expect(content([...Buffer.from("age-encryption.org/v1")])).toContain("nie wyglada");
    expect(content([0xef, 0xbb, 0xbf, 0x7b])).toContain("znacznik BOM");
    expect(content([0xef, 0xbb, 0xbf, 0x7b])).toContain("UTF-8 bez BOM");
    expect(content([])).toContain("pusty");
  });

  psIt(
    "content: a file saved in the Windows-1250 code page is refused (it would break the Polish letters)",
    () => {
      // 0xB9 is "a with ogonek" in Windows-1250 and an invalid UTF-8 sequence.
      expect(content([0x7b, 0x22, 0xb9, 0x22, 0x7d])).toContain("nie jest zapisany w UTF-8");
    },
  );

  psIt("content: a file above 2 MiB is refused", () => {
    const result = psJson<string[]>(
      "$big = New-Object byte[] (2MB + 1); $big[0] = 0x7B; $ok = New-Object byte[] (2MB); $ok[0] = 0x7B; @((Get-NewsContentProblem $big), (Get-NewsContentProblem $ok))",
    );

    expect(result[0]).toContain("2 MiB");
    expect(result[1]).toBe("");
  });

  psIt("the audit reason holds the file name only, without a quote or an e-mail address", () => {
    expect(psJson<string>("New-NewsReason 'aktualnosci-pierwsze.ndjson'")).toBe(
      "Publikacja aktualnosci z pliku aktualnosci-pierwsze.ndjson",
    );
    expect(ps('New-NewsReason "a\'b@c"').status).not.toBe(0);
  });

  psIt("summarises the JSON line of news:import in Polish, ignores the preview lines", () => {
    const preview = JSON.stringify({
      outcome: "preview",
      lines: 3,
      states: { created: 2, unchanged: 1 },
    });

    expect(psJson<string>(`Format-NewsSummary ${psString(preview)}`)).toBe(
      "Podglad (w pliku 3 aktualnosci): nowe=2, bez zmian=1. Nic jeszcze nie zapisano.",
    );
    expect(
      psJson<string>(
        `Format-NewsSummary ${psString(JSON.stringify({ outcome: "applied", lines: 3, results: { updated: 1, withdrawn: 1 } }))}`,
      ),
    ).toBe("Wgrane (w pliku 3 aktualnosci): zmienione=1, wycofane=1.");
    expect(
      psJson<string>(
        `Format-NewsSummary ${psString(JSON.stringify({ outcome: "rejected", code: "invalid_transition" }))}`,
      ),
    ).toContain("Odmowa: invalid_transition. Nic sie nie zmienilo");
    expect(
      psJson<string>(
        `Format-NewsSummary ${psString(JSON.stringify({ outcome: "invalid", errorCount: 2 }))}`,
      ),
    ).toContain("2 bledow");
    expect(ps("$null -eq (Format-NewsSummary '[krajozbior] GOTOWE')").stdout).toBe("True");
    expect(ps("$null -eq (Format-NewsSummary 'nowa: Zamki')").stdout).toBe("True");
  });

  psIt("S1: the yellow 'nothing changed' needs a summary line that matches the exit code", () => {
    const verdict = (code: number, line: string) =>
      psJson<boolean>(`Test-NewsRefusalResult ${code} (Get-NewsOutcome ${psString(line)})`);
    const row = (outcome: string) => JSON.stringify({ outcome, code: "x" });

    expect(verdict(2, row("invalid"))).toBe(true);
    expect(verdict(3, row("rejected"))).toBe(true);
    expect(verdict(3, row("refused"))).toBe(true);
    // Code 2 or 3 without a line, with a line of another outcome, or with a line that merely
    // mentions the word, is a failure (red BLAD).
    expect(verdict(2, "[krajozbior] plik odrzucony (kod 2)")).toBe(false);
    expect(verdict(3, "[krajozbior] odmowa (kod 3)")).toBe(false);
    expect(verdict(2, row("rejected"))).toBe(false);
    expect(verdict(3, row("invalid"))).toBe(false);
    expect(verdict(2, row("applied"))).toBe(false);
    expect(verdict(3, ` x {"outcome":"rejected"}`)).toBe(false);
    expect(verdict(3, `{ "outcome":"rejected"}`)).toBe(false);
    expect(verdict(1, row("invalid"))).toBe(false);
  });

  it("S1: deploy.ps1 remembers the outcome per connection and decides the colour from it", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));

    expect(deploy).toContain("$script:newsOutcome = ''");
    expect(deploy).toContain("$script:newsOutcome = Get-NewsOutcome $safe");
    expect(deploy).toContain("Test-NewsRefusalResult $code $script:newsOutcome");
    expect(deploy).toContain("$newsRefusal -and $code -eq 2");
    expect(deploy).toContain("$newsRefusal -and $code -eq 3");
    expect(deploy).not.toContain("$Mode -eq 'aktualnosci' -and $code -eq");
  });

  psIt("Get-RemoteUser: the mode runs as deploy, like every mode except bootstrap", () => {
    expect(psJson<string>("Get-RemoteUser 'aktualnosci'")).toBe("deploy");
  });

  it("deploy.ps1: the file is checked before the vault and any connection, only the ops password goes", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
    const check = deploy.indexOf("Get-NewsFileProblem $NewsFile");
    const start = deploy.indexOf("'aktualnosci' {");
    const block = deploy.slice(start, deploy.indexOf("'import' {", start));

    expect(check).toBeGreaterThan(0);
    expect(check).toBeLessThan(deploy.indexOf("Open-Vault"));
    expect(check).toBeLessThan(deploy.indexOf("Get-Tool 'ssh.exe'"));
    expect(start).toBeGreaterThan(0);
    expect(block).toContain("Add-Secret 'KZ_OPS_PW' $vault.Ops");
    expect(block).not.toContain("KZ_OWNER_PW");
    expect(block).not.toContain("$vault.Owner");
    expect(block).toContain("Get-NewsContentProblem $bytes");
    expect(block).toContain("Get-ImportFileDiskProblem $NewsFile $importDir");
    expect(deploy).toContain("-NewsFile dziala tylko w trybie aktualnosci.");
    // No "partial" branch: the whole file is written or nothing (spec E7, S23).
    expect(deploy).not.toMatch(/aktualnosci[^\n]*czesciowo/i);
  });

  it("deploy.ps1: the owner is asked tak/nie between the preview and the write", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));

    expect(deploy).toContain("$Mode -eq 'import' -or $Mode -eq 'aktualnosci'");
    expect(deploy).toContain("Read-YesNo 'Wgrac aktualnosci na serwer'");
    expect(deploy).toContain("Format-NewsSummary $safe");
  });

  it("wdroz.ps1 passes the file on and counts the mode among the others", () => {
    const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));

    expect(starter).toContain("[string]$Aktualnosci = ''");
    expect(starter).toContain("if ($Aktualnosci -ne '') { $modes += 'aktualnosci' }");
    expect(starter).toContain("'-NewsFile', $Aktualnosci");
    expect(starter).toContain("-Aktualnosci <plik>");
  });

  const bothPresent = (() => {
    try {
      execFileSync(process.platform === "win32" ? GIT_BASH : "bash", ["-c", "true"], {
        stdio: "ignore",
      });

      return true;
    } catch {
      return false;
    }
  })();
  const bothIt = it.skipIf((powershell === undefined || !bothPresent) && !requirePowerShell);

  bothIt(
    "S29: the Polish letters of a preview come back through the reading path of deploy.ps1 untouched",
    () => {
      const directory = mkdtempSync(join(tmpdir(), "krajozbior-news-"));
      const newsFile = join(directory, "aktualnosci-test.ndjson");
      const reportFile = join(directory, "raport.log");
      const libFile = join(root, "scripts/ops/server/lib.sh");
      const title = '{"title":"ąćęłńóśźż ĄĆĘŁŃÓŚŹŻ"}';
      const bash = process.platform === "win32" ? GIT_BASH : "bash";

      writeFileSync(newsFile, `${title}\n`);

      // The same steps as deploy.ps1: payload built in PowerShell, started with Start-PayloadProcess,
      // standard output read line by line as UTF-8, masked, written to the report as UTF-8.
      const result = ps(
        [
          `$bytes = [IO.File]::ReadAllBytes(${psString(newsFile)})`,
          `$modeText = 'kz_main() { printf "%s\\n" "$(printf "%s" "$KZ_IMPORT_B64" | base64 -d)"; }'`,
          `$p = New-RemotePayload ([IO.File]::ReadAllText(${psString(libFile)})) (New-RemotePreamble @{ KZ_IMPORT_B64 = [Convert]::ToBase64String($bytes) } @{}) $modeText`,
          "$psi = New-Object System.Diagnostics.ProcessStartInfo",
          `$psi.FileName = ${psString(bash)}`,
          "$psi.Arguments = '-s'",
          "$psi.UseShellExecute = $false",
          "$psi.RedirectStandardInput = $true",
          "$psi.RedirectStandardOutput = $true",
          "$psi.StandardOutputEncoding = New-Object Text.UTF8Encoding($false)",
          "$process = Start-PayloadProcess $psi $p",
          "while ($null -ne ($line = $process.StandardOutput.ReadLine())) { $safe = Protect-ReportLine $line @() 'serwer.example'; [IO.File]::AppendAllText(" +
            psString(reportFile) +
            ', $safe + "`n", (New-Object Text.UTF8Encoding($false))) }',
          "$process.WaitForExit()",
        ].join("; "),
      );

      expect(result.status, result.stderr).toBe(0);
      expect(readFileSync(reportFile, "utf8")).toBe(`${title}\n`);
    },
  );
});

describe("mode zdjecia: photos from Commons (E4-2z)", () => {
  psIt("summarises the JSON line of photos:fetch in Polish, ignores other lines", () => {
    const done = JSON.stringify({
      outcome: "applied",
      fetched: 120,
      failed: 3,
      skipped: 0,
      remaining: 177,
      reasons: { not_found: 2, too_large: 1 },
      requeued: 0,
    });

    expect(psJson<string>(`Format-PhotosSummary ${psString(done)}`)).toBe(
      "Pobrane zdjecia: 120. Nieudane: 3 (powody: not_found=2, too_large=1). Pominiete: 0. Zostalo do pobrania: 177. Uruchom polecenie ponownie.",
    );
    expect(
      psJson<string>(
        `Format-PhotosSummary ${psString(JSON.stringify({ outcome: "applied", fetched: 5, failed: 0, skipped: 0, remaining: 0, reasons: {}, requeued: 4 }))}`,
      ),
    ).toBe(
      "Pobrane zdjecia: 5. Nieudane: 0. Pominiete: 0. Zostalo do pobrania: 0. Przywrocone do kolejki: 4.",
    );
    // The recount of the preview images (-PrzeliczOg) adds its own numbers.
    expect(
      psJson<string>(
        `Format-PhotosSummary ${psString(JSON.stringify({ outcome: "applied", fetched: 0, failed: 0, skipped: 0, remaining: 0, reasons: {}, requeued: 0, ogCreated: 40, ogFailed: 2 }))}`,
      ),
    ).toBe(
      "Pobrane zdjecia: 0. Nieudane: 0. Pominiete: 0. Zostalo do pobrania: 0. Obrazy podgladu: nowe 40, nieudane 2.",
    );
    expect(
      psJson<string>(
        `Format-PhotosSummary ${psString(JSON.stringify({ outcome: "applied", fetched: 1, failed: 0, skipped: 9, remaining: 9, reasons: {}, stoppedBy: "space_unreadable" }))}`,
      ),
    ).toContain("za malo wolnego miejsca");
    // Stopped for lack of space: no "run again" (the owner writes to the agent instead).
    expect(
      psJson<string>(
        `Format-PhotosSummary ${psString(JSON.stringify({ outcome: "applied", fetched: 1, failed: 0, skipped: 9, remaining: 9, reasons: {}, stoppedBy: "space_unreadable" }))}`,
      ),
    ).not.toContain("Uruchom polecenie ponownie");
    expect(ps("$null -eq (Format-PhotosSummary '[krajozbior] GOTOWE')").stdout).toBe("True");
    expect(ps('$null -eq (Format-PhotosSummary \'{"outcome":"preview"}\')').stdout).toBe("True");
  });

  psIt("limit bounds and a fixed audit reason without an e-mail", () => {
    expect(
      psJson<boolean[]>(
        "@((Test-PhotoLimit 1), (Test-PhotoLimit 5000), (Test-PhotoLimit 0), (Test-PhotoLimit 5001))",
      ),
    ).toEqual([true, true, false, false]);
    expect(psJson<string>("New-PhotosReason")).toBe("Pobranie zdjec z Commons");
  });

  it("the mode takes only the ops password; wdroz.ps1 passes the options on and checks them", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
    const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));
    const mode = deploy.slice(deploy.indexOf("  'zdjecia' {"), deploy.indexOf("  'odtworz' {"));

    expect(mode).toContain("Add-Secret 'KZ_OPS_PW' $vault.Ops");
    expect(mode).not.toContain("KZ_OWNER_PW");
    expect(mode).not.toContain("Read-YesNo");
    expect(deploy).toContain("'import', 'zdjecia'");
    // Exit code 3 of the mode is "busy", not an error; a stop for lack of space has its own message.
    expect(deploy).toContain("ZAJETE (kod 3)");
    expect(deploy).toContain("Napisz agentowi: miejsce.");
    expect(starter).toContain("'-PhotoLimit'");
    expect(starter).toContain("'-PhotoRetryFailed'");
    expect(starter).toContain("'-PhotoRefetchMissing'");
    expect(starter).toContain("'-PhotoRegenOg'");
    expect(mode).toContain("KZ_PHOTO_REGEN_OG");
    expect(starter).toContain(
      "-Limit, -PonowBledy, -OdtworzBrakujace i -PrzeliczOg dzialaja tylko z -Zdjecia",
    );
  });
});

describe("mode jury: demo access to the curator panel", () => {
  psIt("the menu answers 1-6 become actions, anything else stops", () => {
    expect(
      psJson<string[]>("@('1','2','3','4','5','6') | ForEach-Object { ConvertTo-JuryAction $_ }"),
    ).toEqual(["grant", "suspend", "approve", "revoke", "report", "suspend-all"]);
    expect(psJson<string>("ConvertTo-JuryAction ' 1 '")).toBe("grant");

    for (const answer of ["", "0", "7", "grant", "1;2", "tak"]) {
      const result = ps(`ConvertTo-JuryAction ${psString(answer)}`);

      expect(result.status, answer).not.toBe(0);
      expect(result.stderr, answer).toContain("Nic nie zrobiono.");
    }
  });

  psIt("the audit reason is fixed ASCII text without an @ and passes Test-AuditReason", () => {
    for (const action of ["grant", "suspend", "approve", "revoke", "suspend-all"]) {
      const reason = psJson<string>(`New-JuryReason '${action}'`);

      expect(reason, action).toMatch(/^Dostep pokazowy dla jury konkursu: [a-z ]+$/);
      expect(reason, action).not.toContain("@");
      expect(psJson<boolean>(`Test-AuditReason ${psString(reason)}`), action).toBe(true);
    }

    expect(ps("New-JuryReason 'report'").status).not.toBe(0);
    expect(ps("New-JuryReason 'drop'").status).not.toBe(0);
  });

  psIt(
    "the showcase target refuses the mode, the server accepts it, and it connects as deploy",
    () => {
      const refused = ps(`Assert-DeployTarget 'showcase' 'jury' '' ''`);

      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain("wymaga serwera");
      expect(
        ps(`Assert-DeployTarget 'server' 'jury' 'C:\\s' 'https://github.com/o/r'`).status,
      ).toBe(0);
      expect(psJson<string>("Get-RemoteUser 'jury'")).toBe("deploy");
    },
  );

  psIt("a report line with a masked address stays, a full address is masked", () => {
    expect(
      psJson<string>(
        "Protect-ReportLine 'czlonek | pokaz-jury-0123456789ab | organizacja approved | j***@e*** | od 2026-11-30 10:12 UTC'",
      ),
    ).toBe(
      "czlonek | pokaz-jury-0123456789ab | organizacja approved | j***@e*** | od 2026-11-30 10:12 UTC",
    );
    expect(psJson<string>("Protect-ReportLine 'kolekcja | \"pisz do jan@example.com\"'")).toBe(
      'kolekcja | "pisz do <e-mail>"',
    );
  });

  it("deploy.ps1 adds the address only as a secret and takes the ops password only", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
    const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));
    const mode = deploy.slice(deploy.indexOf("  'jury' {"), deploy.indexOf("  'zdjecia' {"));

    expect(deploy).toContain("'aktualnosci', 'jury'");
    expect(mode).toContain("Add-Secret 'KZ_OPS_PW' $vault.Ops");
    expect(mode).toContain("Add-Secret 'KZ_CURATOR_EMAIL'");
    expect(mode).not.toContain("KZ_OWNER_PW");
    expect(mode).not.toMatch(/\$plain\.KZ_CURATOR_EMAIL/);
    expect(mode).toContain("ConvertTo-JuryAction");
    expect(mode).toContain("New-JuryReason");
    expect(mode).toContain("$plain.KZ_JURY_ACTION");
    expect(mode.match(/Read-YesNo/g)?.length).toBeGreaterThanOrEqual(3);
    // The address is checked on the owner's computer and lowercased.
    expect(mode).toContain("Test-EmailAddress");
    expect(mode).toContain("ToLowerInvariant()");
    // Exit code 3 is a refusal in yellow, not an error.
    expect(deploy).toContain("ODMOWA (kod 3)");
    expect(starter).toContain("[switch]$Jury");
    expect(starter).toContain("if ($Jury) { $modes += 'jury' }");
    expect(starter).toContain("-Jury");
  });
});

describe("mode cofnij-karty: legendary cards taken back (W-2)", () => {
  const EVENT = "0b1f6c1e-3f0e-4a5e-9d56-0c7f3f0d6a11";

  psIt("checks the event id and the moments on the owner's computer", () => {
    expect(
      psJson<boolean[]>(
        `@((Test-CardsEventId '${EVENT}'), (Test-CardsEventId '${EVENT.toUpperCase()}'), (Test-CardsEventId 'nie-uuid'), (Test-CardsEventId '${EVENT}; x'), (Test-CardsEventId ''))`,
      ),
    ).toEqual([true, true, false, false, false]);
    expect(
      psJson<boolean[]>(
        "@((Test-CardsMoment '2026-05-16T17:00:00.000Z'), (Test-CardsMoment '2026-05-16T19:00:00+02:00'), (Test-CardsMoment '2026-05-16T17:00Z'), (Test-CardsMoment '2026-05-16T17:00:00'), (Test-CardsMoment '2026-05-16'), (Test-CardsMoment 'wczoraj'), (Test-CardsMoment '2026-05-16T25:00:00Z'), (Test-CardsMoment ''))",
      ),
    ).toEqual([true, true, true, false, false, false, false, false]);
  });

  psIt("turns the JSON lines of the command into Polish summaries and ignores other lines", () => {
    expect(
      psJson<string>(
        `Format-CardsSummary '{"outcome":"preview","eventId":"x","from":"a","to":"b","cardCount":4}'`,
      ),
    ).toBe("Podglad: do cofniecia kart tego wydarzenia w przedziale: 4. Nic jeszcze nie zapisano.");
    expect(
      psJson<string>(
        `Format-CardsSummary '{"outcome":"applied","eventId":"x","auditId":"y","revokedCount":3}'`,
      ),
    ).toContain("Cofniete karty: 3.");
    expect(psJson<string>(`Format-CardsSummary '{"outcome":"noop","revokedCount":0}'`)).toContain(
      "nie ma kart",
    );
    expect(
      psJson<string>(`Format-CardsSummary '{"outcome":"rejected","code":"event_not_found"}'`),
    ).toContain("Odmowa: event_not_found.");
    expect(psJson<boolean>("$null -eq (Format-CardsSummary 'GOTOWE: podglad')")).toBe(true);
    expect(psJson<boolean>('$null -eq (Format-CardsSummary \'{"outcome":"preview" broken\')')).toBe(
      true,
    );
  });

  psIt("the preview count is -1 unless the line is a preview with a whole number", () => {
    const count = (line: string) => psJson<number>(`Get-CardsPreviewCount '${line}'`);

    expect(count('{"outcome":"preview","cardCount":0}')).toBe(0);
    expect(count('{"outcome":"preview","cardCount":12}')).toBe(12);
    expect(count('{"outcome":"applied","revokedCount":3}')).toBe(-1);
    expect(count('{"outcome":"preview"}')).toBe(-1);
    expect(count('{"outcome":"preview","cardCount":"x"}')).toBe(-1);
    expect(count("cos innego")).toBe(-1);
  });

  psIt(
    "the showcase target refuses the mode, the server accepts it, and it connects as deploy",
    () => {
      const refused = ps(`Assert-DeployTarget 'showcase' 'cofnij-karty' '' ''`);

      expect(refused.status).not.toBe(0);
      expect(refused.stderr).toContain("wymaga serwera");
      expect(
        ps(`Assert-DeployTarget 'server' 'cofnij-karty' 'C:\\s' 'https://github.com/o/r'`).status,
      ).toBe(0);
      expect(psJson<string>("Get-RemoteUser 'cofnij-karty'")).toBe("deploy");
    },
  );

  psIt("the payload carries the values only as base64 secrets, never as plain text", () => {
    const preamble = psJson<string>(
      `New-RemotePreamble @{ KZ_MODE = 'cofnij-karty' } @{ KZ_CARDS_EVENT = '${EVENT}'; KZ_CARDS_REASON = 'Zla strefa czasowa'; KZ_OPS_PW = 'haslo-roli-ops-0123456789' }`,
    );

    expect(preamble).toContain("KZ_MODE='cofnij-karty'");
    expect(preamble).toContain("KZ_CARDS_EVENT=\"$(kz_b64 '");
    expect(preamble).not.toContain(EVENT);
    expect(preamble).not.toContain("Zla strefa czasowa");
    expect(preamble).not.toContain("haslo-roli-ops-0123456789");
  });

  psIt("the report masks the values typed by the owner, as secrets of the session", () => {
    expect(
      psJson<string>(
        `Protect-ReportLine 'cofanie ${EVENT} powod Zla strefa czasowa' @('${EVENT}', 'Zla strefa czasowa')`,
      ),
    ).toBe("cofanie <sekret> powod <sekret>");
  });

  it("deploy.ps1: the values are secrets, the ops password only, nothing from the arguments", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
    const start = deploy.indexOf("  'cofnij-karty' {");
    const mode = deploy.slice(start, deploy.indexOf("  'zdjecia' {", start));

    expect(deploy).toContain("'jury', 'cofnij-karty'");
    expect(start).toBeGreaterThan(0);
    for (const name of ["KZ_CARDS_EVENT", "KZ_CARDS_FROM", "KZ_CARDS_TO", "KZ_CARDS_REASON"]) {
      expect(mode, name).toContain(`Add-Secret '${name}'`);
      expect(mode, name).not.toContain(`$plain.${name}`);
    }
    expect(mode).toContain("Add-Secret 'KZ_OPS_PW' $vault.Ops");
    expect(mode).not.toContain("KZ_OWNER_PW");
    expect(mode).not.toContain("$vault.Owner");
    // Checked before the vault and any connection.
    expect(mode.indexOf("Test-CardsEventId")).toBeLessThan(mode.indexOf("Open-Vault"));
    expect(mode.indexOf("Test-CardsMoment")).toBeLessThan(mode.indexOf("Open-Vault"));
    expect(mode).toContain("Test-AuditReason $cardsReason");
  });

  it("deploy.ps1: preview first, the owner answers tak/nie, nothing is deleted blind", () => {
    const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));

    expect(deploy).toContain(
      "$Mode -eq 'import' -or $Mode -eq 'aktualnosci' -or $Mode -eq 'cofnij-karty'",
    );
    expect(deploy).toContain('Read-YesNo "Cofnac $($script:cardsCount) kart(y) na serwerze"');
    expect(deploy).toContain("Get-CardsPreviewCount $safe");
    // No number in the preview, or zero cards: no second connection.
    expect(deploy).toContain("if ($script:cardsCount -lt 0)");
    expect(deploy).toContain("$script:cardsCount -eq 0");
    // A refusal and wrong data are yellow "nothing changed", not a red error.
    expect(deploy).toContain("$Mode -eq 'cofnij-karty' -and $code -eq 2");
    expect(deploy).toContain("$Mode -eq 'cofnij-karty' -and $code -eq 3");
  });

  it("wdroz.ps1: -CofnijKarty is a switch that counts as a mode and passes nothing else on", () => {
    const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));

    expect(starter).toContain("[switch]$CofnijKarty");
    expect(starter).toContain("if ($CofnijKarty) { $modes += 'cofnij-karty' }");
    expect(starter).toContain("-CofnijKarty");
    // No value of the mode (event, window, reason) is a parameter of the starter.
    expect(starter).not.toMatch(/\[string\]\$(Event|Wydarzenie|Przedzial|Powod|Reason|From|To)\b/i);
    expect(starter).not.toContain("$mode -eq 'cofnij-karty'");
  });
});

describe("report masking (Protect-ReportLine)", () => {
  psIt("masks secrets, the server address, e-mail and IP addresses", () => {
    const result = ps(
      `Protect-ReportLine 'login jan@example.com z 203.0.113.9 haslo sekret-123 serwer v123.example.net o 10:00:00 ip 2001:db8::1' @('sekret-123') 'v123.example.net'`,
    );

    expect(result.stdout).toBe(
      "login <e-mail> z <ip> haslo <sekret> serwer <serwer> o 10:00:00 ip <ip>",
    );
  });
});

describe("host key pinning", () => {
  // A real-shaped ED25519 key blob: string "ssh-ed25519" + 32 bytes.
  const blob = Buffer.concat([
    Buffer.from([0, 0, 0, 11]),
    Buffer.from("ssh-ed25519"),
    Buffer.from([0, 0, 0, 32]),
    Buffer.alloc(32, 7),
  ]).toString("base64");

  psIt("takes the ED25519 key from the scan and computes the OpenSSH fingerprint", () => {
    // A PowerShell string with `n: a multi-line argument would break the -Command line.
    const scan = `"# 192.0.2.10:22 SSH-2.0-OpenSSH_9.6p1 Ubuntu\`n192.0.2.10 ssh-rsa AAAAB3Nza\`n192.0.2.10 ssh-ed25519 ${blob}\`n"`;
    const result = psJson<{ Type: string; Key: string; Fingerprint: string }>(
      `$k = ConvertFrom-HostKeyScan ${scan}; @{ Type = $k.Type; Key = $k.Key; Fingerprint = (Get-HostKeyFingerprint $k.Key) }`,
    );
    const expected = `SHA256:${createHash("sha256").update(Buffer.from(blob, "base64")).digest("base64").replace(/=+$/, "")}`;

    expect(result).toEqual({ Type: "ssh-ed25519", Key: blob, Fingerprint: expected });
  });

  // B1 (review F-K4): the scan tool always writes a "# host:22 SSH-2.0-..." comment to stderr.
  // In Windows PowerShell 5.1 `2>$null` turns that line into an error record, which stops the
  // script under $ErrorActionPreference = 'Stop'. A real program writing to stderr is the only
  // honest test: a PowerShell stub would not go through the native-command path.
  psIt(
    "runs the scan with a program that writes to stderr, under ErrorActionPreference Stop",
    () => {
      const directory = mkdtempSync(join(tmpdir(), "krajozbior-keyscan-"));
      const isWindows = process.platform === "win32";
      const tool = join(directory, isWindows ? "fake-keyscan.cmd" : "fake-keyscan");

      writeFileSync(
        tool,
        isWindows
          ? `@echo off\r\necho # 192.0.2.10:22 SSH-2.0-OpenSSH_9.6p1 Ubuntu 1>&2\r\necho 192.0.2.10 ssh-ed25519 ${blob}\r\n`
          : `#!/bin/sh\necho '# 192.0.2.10:22 SSH-2.0-OpenSSH_9.6p1 Ubuntu' >&2\necho '192.0.2.10 ssh-ed25519 ${blob}'\n`,
        { mode: 0o755 },
      );

      const result = ps(
        `$k = ConvertFrom-HostKeyScan (Invoke-HostKeyScan ${psString(tool)} 22 '192.0.2.10'); $k.Key`,
      );

      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toBe(blob);
    },
  );

  it("deploy.ps1 reads the host key only through Get-ServerHostKey", () => {
    const text = readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8");

    expect(text).toContain("Get-ServerHostKey $scanTool $remoteShell");
    expect(text).not.toMatch(/&\s*\$scanTool/);
  });

  // First deployment, 29.11: the Windows ssh-keyscan cannot negotiate the Ubuntu 24.04 key exchange
  // and prints only the comment and "choose_kex: unsupported KEX method" (no key). The fake scan
  // tool below does exactly that; the fake client stores a key in the temporary known_hosts file.
  const kexError =
    "# 192.0.2.10:22 SSH-2.0-OpenSSH_9.6p1 Ubuntu`nchoose_kex: unsupported KEX method sntrup761x25519-sha512@openssh.com";

  psIt("finds no key in a scan that has only a comment and a KEX error", () => {
    const result = ps(`ConvertFrom-HostKeyScan "${kexError}"`);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("no ED25519 host key");
    expect(psJson<boolean>(`$null -eq (Find-HostKey "${kexError}")`)).toBe(true);
  });

  psIt("finds the key in known_hosts lines: address without port and [address]:port", () => {
    const result = psJson<{ A: string; B: string }>(
      `@{ A = (Find-HostKey "192.0.2.10 ssh-ed25519 ${blob}").Key; B = (Find-HostKey "# c\`n[192.0.2.10]:2222 ssh-ed25519 ${blob}\`n").Key }`,
    );

    expect(result).toEqual({ A: blob, B: blob });
  });

  function fakeTools(directory: string, scanFails: boolean, clientWritesKey: boolean) {
    const isWindows = process.platform === "win32";
    const scan = join(directory, isWindows ? "fake-keyscan.cmd" : "fake-keyscan");
    const client = join(directory, isWindows ? "fake-ssh.cmd" : "fake-ssh");
    const script = join(directory, "fake-ssh.js");

    writeFileSync(
      script,
      `const fs = require("fs");\nconst a = process.argv.slice(2);\nconst o = a.find((x) => x.startsWith("UserKnownHostsFile="));\nif (${clientWritesKey} && o) fs.writeFileSync(o.slice(19), "192.0.2.10 ssh-ed25519 ${blob}\\n");\nfs.writeFileSync(require("path").join(__dirname, "args.json"), JSON.stringify(a));\nprocess.exit(255);\n`,
    );
    writeFileSync(
      scan,
      isWindows
        ? `@echo off\r\necho # 192.0.2.10:22 SSH-2.0-OpenSSH_9.6p1 Ubuntu 1>&2\r\n${scanFails ? "echo choose_kex: unsupported KEX method 1>&2" : `echo 192.0.2.10 ssh-ed25519 ${blob}`}\r\n`
        : `#!/bin/sh\necho '# c' >&2\n${scanFails ? "echo 'choose_kex: unsupported KEX method' >&2" : `echo '192.0.2.10 ssh-ed25519 ${blob}'`}\n`,
      { mode: 0o755 },
    );
    writeFileSync(
      client,
      isWindows
        ? `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`
        : `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`,
      { mode: 0o755 },
    );

    return { scan, client, temp: join(directory, "known_hosts.tmp") };
  }

  psIt(
    "falls back to the ssh client when the scan returns no key, then removes the temp file",
    () => {
      const directory = mkdtempSync(join(tmpdir(), "krajozbior-keyscan-"));
      const t = fakeTools(directory, true, true);
      const result = ps(
        `$k = Get-ServerHostKey ${psString(t.scan)} ${psString(t.client)} 22 '192.0.2.10' ${psString(t.temp)}; "$($k.Key)|$(Test-Path -LiteralPath ${psString(t.temp)})"`,
      );

      expect(result.status).toBe(0);
      expect(result.stdout).toBe(`${blob}|False`);
    },
  );

  // Security review: the probe goes to a host the owner has not confirmed yet, so it must not
  // offer keys, use the agent, forward anything or read the user's ssh config.
  psIt("probe connection offers no keys, agent, forwarding or user config", () => {
    const directory = mkdtempSync(join(tmpdir(), "krajozbior-keyscan-"));
    const t = fakeTools(directory, true, true);
    const result = ps(
      `$null = Get-ServerHostKey ${psString(t.scan)} ${psString(t.client)} 22 '192.0.2.10' ${psString(t.temp)}`,
    );
    const args = JSON.parse(readFileSync(join(directory, "args.json"), "utf8")) as string[];
    const joined = args.join(" ");

    expect(result.status).toBe(0);
    expect(joined).toContain("-F none");
    expect(args).toContain("-T");
    for (const option of [
      "StrictHostKeyChecking=accept-new",
      "HostKeyAlgorithms=ssh-ed25519",
      "BatchMode=yes",
      "PasswordAuthentication=no",
      "KbdInteractiveAuthentication=no",
      "PubkeyAuthentication=no",
      "IdentityAgent=none",
      "IdentitiesOnly=yes",
      "ForwardAgent=no",
      "ClearAllForwardings=yes",
      "PermitLocalCommand=no",
      "ProxyCommand=none",
      "ProxyJump=none",
    ]) {
      expect(args, option).toContain(option);
    }
  });

  psIt("does not use the client when the scan returns the key", () => {
    const directory = mkdtempSync(join(tmpdir(), "krajozbior-keyscan-"));
    const t = fakeTools(directory, false, false);
    const result = ps(
      `(Get-ServerHostKey ${psString(t.scan)} ${psString(t.client)} 22 '192.0.2.10' ${psString(t.temp)}).Key`,
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toBe(blob);
  });

  psIt("gives a readable error with the manual workaround when both ways fail", () => {
    const directory = mkdtempSync(join(tmpdir(), "krajozbior-keyscan-"));
    const t = fakeTools(directory, true, false);
    const result = ps(
      `Get-ServerHostKey ${psString(t.scan)} ${psString(t.client)} 22 '192.0.2.10' ${psString(t.temp)}`,
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Nie udalo sie odczytac klucza serwera");
    expect(result.stderr).toContain("known_hosts");
  });

  psIt("refuses a scan without an ED25519 key", () => {
    const result = ps(`ConvertFrom-HostKeyScan '192.0.2.10 ssh-rsa AAAA'`);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("no ED25519 host key");
  });

  psIt("writes the known_hosts line, with brackets only for a non-standard port", () => {
    expect(
      psJson<string[]>(
        `@((New-KnownHostsLine '192.0.2.10' 22 'ssh-ed25519' 'AAA'), (New-KnownHostsLine '192.0.2.10' 2222 'ssh-ed25519' 'AAA'))`,
      ),
    ).toEqual(["192.0.2.10 ssh-ed25519 AAA", "[192.0.2.10]:2222 ssh-ed25519 AAA"]);
  });
});

describe("connection arguments", () => {
  psIt("pin the host key, use only our key and never an agent", () => {
    const args = psJson<string[]>(
      `Get-RemoteShellArgs 'C:\\Users\\x\\k' 'C:\\Users\\x\\kh' (Get-RemoteUser 'commit') '192.0.2.10' 22`,
    );

    expect(args).toEqual(
      expect.arrayContaining([
        "IdentitiesOnly=yes",
        "IdentityAgent=none",
        "StrictHostKeyChecking=yes",
        // S6 (review F-K4): never a password prompt, also not for root during the bootstrap.
        "PreferredAuthentications=publickey",
        "PasswordAuthentication=no",
        "KbdInteractiveAuthentication=no",
        "UserKnownHostsFile=C:\\Users\\x\\kh",
        "deploy@192.0.2.10",
      ]),
    );
    expect(args.at(-1)).toBe("bash -s");
  });

  psIt("connect as root only for the bootstrap", () => {
    expect(
      psJson<string[]>(
        `@('bootstrap','initial','commit','admin') | ForEach-Object { Get-RemoteUser $_ }`,
      ),
    ).toEqual(["root", "deploy", "deploy", "deploy"]);
  });

  psIt("quote a command line for Windows PowerShell 5.1", () => {
    const result = ps(
      `Join-NativeArgs @('-i', 'C:\\Program Files\\k', '-o', 'A=B', 'say "hi"', 'bash -s')`,
    );

    expect(result.stdout).toBe('-i "C:\\Program Files\\k" -o A=B "say \\"hi\\"" "bash -s"');
  });

  // Regression (showcase rehearsal, 21.11): with a UTF-8 console the standard-input writer of
  // Windows PowerShell 5.1 put a byte order mark before the payload, and bash stopped at "<BOM>{".
  it.skipIf(
    process.platform !== "win32" || powershell !== "powershell.exe" || !existsSync(GIT_BASH),
  )("sends the payload without a byte order mark, also from a UTF-8 console", () => {
    const result = ps(
      [
        "[Console]::InputEncoding = [Text.Encoding]::UTF8",
        "$psi = New-Object System.Diagnostics.ProcessStartInfo",
        `$psi.FileName = ${psString(GIT_BASH)}`,
        `$psi.Arguments = '-c "head -c 3 | od -An -tx1"'`,
        "$psi.UseShellExecute = $false",
        "$psi.RedirectStandardInput = $true",
        "$psi.RedirectStandardOutput = $true",
        "$p = Start-PayloadProcess $psi '{ x'",
        "$p.StandardOutput.ReadToEnd().Trim()",
      ].join("; "),
    );

    expect(result.stdout, result.stderr).toBe("7b 20 78");
  });

  it("deploy.ps1 writes the payload only through Start-PayloadProcess", () => {
    for (const script of ["deploy.ps1", "deploy-showcase.ps1"]) {
      const text = readFileSync(join(OPS_DIR, script), "utf8");

      expect(text, script).toContain("Start-PayloadProcess $psi $payload");
      expect(text, script).not.toContain("[System.Diagnostics.Process]::Start(");
    }
  });
});

describe("target showcase (rehearsal on the local showcase)", () => {
  psIt("requires the secrets folder and repository only for the server", () => {
    expect(
      ps(`Assert-DeployTarget 'server' 'commit' 'C:\\s' 'https://github.com/o/r'`).status,
    ).toBe(0);
    expect(
      ps(`Assert-DeployTarget 'server' 'commit' '' 'https://github.com/o/r'`).stderr,
    ).toContain("brak -SecretsDir");
    expect(ps(`Assert-DeployTarget 'showcase' 'commit' '' ''`).status).toBe(0);
    expect(ps(`Assert-DeployTarget 'showcase' 'initial' '' ''`).status).toBe(0);
    expect(ps(`Assert-DeployTarget 'showcase' 'aktualnosci' '' ''`).status).toBe(0);
  });

  psIt(
    "the rehearsal names its modes: initial, commit and aktualnosci; import, zdjecia, admin stay out",
    () => {
      expect(psJson<string[]>("$ShowcaseModes")).toEqual(["initial", "commit", "aktualnosci"]);
      expect(ps(`Assert-DeployTarget 'showcase' 'x' '' ''`).stderr).toContain(
        "tylko tryby initial, commit, aktualnosci",
      );
      for (const mode of ["import", "zdjecia", "admin"]) {
        expect(ps(`Assert-DeployTarget 'showcase' '${mode}' '' ''`).status, mode).not.toBe(0);
      }
    },
  );

  // Review S21: the file parameter belongs to mode aktualnosci alone; on the showcase the refusal
  // comes before Docker is touched and before any file is read.
  function runShowcaseDeploy(mode: string, newsFile: string) {
    const result = spawnSync(
      powershell ?? "pwsh",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        join(OPS_DIR, "deploy.ps1"),
        "-Target",
        "showcase",
        "-Mode",
        mode,
        "-Sha",
        "0".repeat(40),
        "-NewsFile",
        newsFile,
      ],
      { encoding: "utf8" },
    );

    return { status: result.status, text: `${result.stdout}${result.stderr}` };
  }

  psIt("a news file in mode commit on the showcase is refused before Docker (S21)", () => {
    const result = runShowcaseDeploy("commit", "C:\\x\\aktualnosci-a.ndjson");

    expect(result.status).not.toBe(0);
    expect(result.text).toContain("-NewsFile dziala tylko w trybie aktualnosci");
    expect(result.text).not.toContain("Docker");
  });

  psIt("mode aktualnosci on the showcase needs a file with the right name, before Docker", () => {
    for (const [file, message] of [
      ["C:\\x\\fala-1-public.ndjson", "Zla nazwa pliku"],
      ["aktualnosci-a.ndjson", "pelna sciezke"],
      ["C:\\nie-istnieje\\aktualnosci-a.ndjson", "Nie ma takiego pliku"],
    ] as const) {
      const result = runShowcaseDeploy("aktualnosci", file);

      expect(result.status, file).not.toBe(0);
      expect(result.text, file).toContain(message);
      expect(result.text, file).not.toContain("Docker");
    }
  });

  it("deploy-showcase.ps1 sends the news file like the server, runs the preview before the write", () => {
    const code = withoutComments(readFileSync(join(OPS_DIR, "deploy-showcase.ps1"), "utf8"));
    const handOver = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));

    expect(code).toContain("ValidateSet('initial', 'commit', 'aktualnosci')");
    expect(code).toContain("@('preview', 'apply')");
    expect(code).toContain("if ($code -ne 0) { break }");
    expect(code).toContain("Get-NewsContentProblem $newsBytes");
    expect(code).toContain("KZ_IMPORT_SHA256");
    expect(code).toContain("KZ_IMPORT_B64");
    // The check of the file comes before the first call to Docker.
    expect(code.indexOf("Get-NewsContentProblem")).toBeLessThan(code.indexOf("'docker'"));
    expect(handOver).toContain("-Port $ShowcasePort -NewsFile $NewsFile");
  });

  psIt("refuses the secrets folder, the repository address and server-only modes", () => {
    for (const call of [
      `Assert-DeployTarget 'showcase' 'commit' 'C:\\s' ''`,
      `Assert-DeployTarget 'showcase' 'commit' '' 'https://github.com/o/r'`,
    ]) {
      const result = ps(call);

      expect(result.status, call).not.toBe(0);
      expect(result.stderr, call).toContain("nie uzywa folderu sekretow");
    }

    for (const mode of [
      "bootstrap",
      "admin",
      "diagnoza",
      "otworz",
      "odtworz",
      "import",
      "zdjecia",
    ]) {
      const result = ps(`Assert-DeployTarget 'showcase' '${mode}' '' ''`);

      expect(result.status, mode).not.toBe(0);
      expect(result.stderr, mode).toContain("wymaga serwera");
    }
  });

  psIt("deploy.ps1 -Target showcase stops before the secrets folder or the connection", () => {
    // A folder that does not exist: the server path would fail with "Brak pliku ...serwer.conf".
    const result = spawnSync(
      powershell ?? "pwsh",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        join(OPS_DIR, "deploy.ps1"),
        "-Target",
        "showcase",
        "-SecretsDir",
        "C:\\nie-istnieje\\sekrety",
        "-Mode",
        "commit",
        "-Sha",
        "0".repeat(40),
      ],
      { encoding: "utf8" },
    );

    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain("nie uzywa folderu sekretow");
    expect(`${result.stdout}${result.stderr}`).not.toContain("serwer.conf");
  });

  it("hands over to deploy-showcase.ps1 before any server step", () => {
    const text = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
    const handOver = text.indexOf("deploy-showcase.ps1') -Mode");

    expect(handOver).toBeGreaterThan(0);
    for (const serverStep of ["serwer.conf", "Get-Tool 'ssh.exe'", "Open-Vault", "magazyn.age"]) {
      expect(text.indexOf(serverStep), serverStep).toBeGreaterThan(handOver);
    }
  });

  it("deploy-showcase.ps1 knows no server, secrets folder or remote-shell client", () => {
    const code = withoutComments(readFileSync(join(OPS_DIR, "deploy-showcase.ps1"), "utf8"));

    for (const word of ["ssh", "SecretsDir", "serwer.conf", "magazyn", "age.exe", "Read-Host"]) {
      expect(code, word).not.toContain(word);
    }
    expect(code).toContain("showcase.sh");
  });

  psIt("accepts only krajozbior-<name> projects and ports outside the other environments", () => {
    expect(
      psJson<boolean[]>(
        `@('krajozbior-showcase','krajozbior-rehearsal','krajozbior','Krajozbior-x','slady-app','krajozbior-') | ForEach-Object { Test-ShowcaseProject $_ }`,
      ),
    ).toEqual([true, true, false, false, false, false]);
    expect(
      psJson<boolean[]>(
        `@(3300, 3310, 3000, 3100, 5432, 55432, 55433, 80, 70000) | ForEach-Object { Test-ShowcasePort $_ }`,
      ),
    ).toEqual([true, true, false, false, false, false, false, false, false]);
    expect(psJson<string>(`Get-ShowcaseDataName 'krajozbior-showcase'`)).toBe("showcase");
  });

  psIt("gives the local bash only configuration, named after the project", () => {
    const environment = psJson<Record<string, string>>(
      `Get-ShowcaseEnvironment 'krajozbior-rehearsal' 3310 'C:\\r\\.data\\rehearsal' 'C:\\r\\deploy\\o.yaml'`,
    );

    expect(environment).toEqual({
      KZ_TARGET: "showcase",
      KZ_PROJECT: "krajozbior-rehearsal",
      KZ_ROOT: "C:/r/.data/rehearsal/deploy",
      KZ_RUN: "C:/r/.data/rehearsal/deploy/run",
      KZ_SHOWCASE_DATA: "C:/r/.data/rehearsal",
      KZ_SHOWCASE_PORT: "3310",
      KZ_SHOWCASE_OVERLAY: "C:/r/deploy/o.yaml",
      KZ_PGDATA_VOLUME: "krajozbior-rehearsal-pgdata",
      KZ_IMAGE_REPOS: "krajozbior-rehearsal-app krajozbior-rehearsal-ops",
      KZ_DUMP_SUFFIX: "dump",
    });
  });

  psIt("never runs the WSL bash of System32", () => {
    const result = ps(`Find-GitBash @('C:\\Windows\\System32\\bash.exe')`);

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Brak Git Bash");
  });
});

describe("secrets folder scripts: clean clone only, safe git (review F-K4, A1)", () => {
  psIt("Test-RunsFromSecretsRepo accepts only <secrets>\\repo\\scripts\\ops", () => {
    const secrets = "C:\\Users\\a\\.config\\deploy-secrets";

    expect(
      psJson<boolean>(`Test-RunsFromSecretsRepo '${secrets}\\repo\\scripts\\ops' '${secrets}'`),
    ).toBe(true);
    expect(
      psJson<boolean>(`Test-RunsFromSecretsRepo '${secrets}\\REPO\\scripts\\ops\\' '${secrets}'`),
    ).toBe(true);

    for (const folder of [
      "C:\\Projekty\\Krajozbior\\krajozbior\\scripts\\ops",
      "C:\\Projekty\\Krajozbior\\krajozbior\\.worktrees\\ws-3\\scripts\\ops",
      `${secrets}\\repo\\scripts`,
      `${secrets}\\other\\scripts\\ops`,
    ]) {
      expect(psJson<boolean>(`Test-RunsFromSecretsRepo '${folder}' '${secrets}'`), folder).toBe(
        false,
      );
    }
  });

  const runNewDeploySecrets = (userProfile: string) =>
    spawnSync(
      powershell ?? "pwsh",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `try { & '${join(OPS_DIR, "new-deploy-secrets.ps1").replaceAll("'", "''")}' -ReportDir 'C:\\x\\.data\\deploy' } catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`,
      ],
      { encoding: "utf8", env: { ...process.env, USERPROFILE: userProfile } },
    );

  psIt(
    "new-deploy-secrets.ps1 refuses to run from another folder, before touching anything",
    () => {
      // USERPROFILE is set, so the refusal comes from the folder check (not from the missing variable).
      const userProfile = mkdtempSync(join(tmpdir(), "krajozbior-userprofile-"));
      const result = runNewDeploySecrets(userProfile);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain("nie z folderu kodu");
      expect(result.stderr).not.toContain("USERPROFILE");
      expect(result.stderr).toContain("Nic nie zrobiono");
    },
  );

  psIt("new-deploy-secrets.ps1 refuses with an empty USERPROFILE, before touching anything", () => {
    const result = runNewDeploySecrets("");

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Brak zmiennej USERPROFILE");
    expect(result.stderr).toContain("Nic nie zrobiono");
  });

  psIt("Resolve-ReportDir: default in the secrets folder, explicit full path, no relative", () => {
    expect(psJson<string>("Resolve-ReportDir '' 'C:\\s'")).toBe("C:\\s\\raporty");
    expect(psJson<string>("Resolve-ReportDir 'C:\\k\\.data\\deploy' 'C:\\s'")).toBe(
      "C:\\k\\.data\\deploy",
    );

    const relative = ps("Resolve-ReportDir '.data\\deploy' 'C:\\s'");

    expect(relative.status).not.toBe(0);
    expect(relative.stderr).toContain("pelna sciezka");
  });

  psIt("Get-SafeGitArgs puts the safe options before the git command", () => {
    const args = psJson<string[]>("Get-SafeGitArgs @('-C', 'x', 'status')");

    expect(args).toEqual(expect.arrayContaining(["core.fsmonitor=false", "core.hooksPath=NUL"]));
    expect(args.slice(-3)).toEqual(["-C", "x", "status"]);
  });

  it("every git call of the owner's scripts has the safe options; no code folder is used", () => {
    const newSecrets = withoutComments(
      readFileSync(join(OPS_DIR, "new-deploy-secrets.ps1"), "utf8"),
    );
    const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));

    expect(newSecrets).toContain("Get-SafeGitArgs $argv");
    expect(newSecrets).not.toMatch(/&\s*git\s+(?!@\(Get-SafeGitArgs)/);
    expect(newSecrets).not.toMatch(/codeRoot|Krajozbior\\krajozbior/);
    expect(newSecrets).toContain("Resolve-ReportDir $ReportDir");
    expect(newSecrets).toContain("-Commit $headSha");
    expect(starter).toContain("core.fsmonitor=false");
    expect(starter).toContain("core.hooksPath=NUL");
    expect(starter).not.toMatch(/&\s*git\s+(?!@safeGit)/);
  });

  psIt("Get-MissingConfigLines appends only the healthcheck keys that are missing", () => {
    const lines = psJson<string[]>(
      ",@(Get-MissingConfigLines \"Address=1.2.3.4`nHealthcheckHealthUrl=https://hc.example/old\" @{ HealthcheckBackupUrl = 'https://hc.example/b'; HealthcheckHealthUrl = 'https://hc.example/new'; HealthcheckRestoreUrl = '' })",
    );

    expect(lines).toEqual(["HealthcheckBackupUrl=https://hc.example/b"]);
  });
});

describe("-Bootstrap shows the Caddy password only when the server wrote it (review F-K4, A2)", () => {
  it("deploy.ps1 does not print the password before connecting", () => {
    const text = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
    const before = text.slice(0, text.indexOf("$process = Start-PayloadProcess"));

    expect(before).not.toMatch(/haslo: \$gate/);
    expect(text).toMatch(/-match 'bramka hasla Caddy wlaczona'/);
    expect(text).toMatch(/haslo: \$gate/);
  });
});

describe("mode zamknij: the password gate put back in an emergency", () => {
  const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
  const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));

  it("asks first, needs no password vault and sends the new password only as a secret", () => {
    const start = deploy.indexOf("  'zamknij' {");
    const mode = deploy.slice(start, deploy.indexOf("\n  }", start));

    expect(start).toBeGreaterThan(0);
    expect(mode).toContain("Read-YesNo");
    expect(mode.indexOf("Read-YesNo")).toBeLessThan(mode.indexOf("Add-Secret 'KZ_GATE_PW' $gate"));
    expect(mode).toContain("New-RandomHex");
    // In an emergency one passphrase (of the key) is enough.
    expect(mode).not.toContain("Open-Vault");
    expect(mode).not.toContain("$plain.");
  });

  type Notice = { Result: string; Lines: { Text: string; Color: string }[] };
  const notice = (code: number, gateWritten: boolean) => {
    const { Result, Lines } = psJson<Notice>(
      `Get-CloseNotice ${code} $${gateWritten} 'gate-pw-0123456789'`,
    );

    return { result: Result, text: Lines.map((line) => line.Text).join("\n") };
  };

  psIt("tells the owner what happened and shows the password whenever the server has it", () => {
    for (const [code, written, says] of [
      [0, true, "GOTOWE: serwis jest zamkniety."],
      [4, true, "SERWIS WYLACZONY (kod 4)"],
      [4, false, "uruchom -Zamknij jeszcze raz, dopiero potem -Commit"],
      [1, true, "NIE UDALO SIE ZAMKNAC SERWISU (kod 1)"],
      [255, false, "Nie bylo polaczenia z serwerem"],
      [255, true, "serwer konczy zamykanie sam"],
    ] as const) {
      const { result, text } = notice(code, written);

      expect(text, `${code} ${written}`).toContain(says);
      expect(text.includes("haslo: gate-pw-0123456789"), `${code} ${written}`).toBe(written);
      // The report is read by the agent: never the password.
      expect(result, `${code} ${written}`).toContain(`(kod ${code})`);
      expect(result, `${code} ${written}`).not.toContain("gate-pw");
    }
  });

  it("deploy.ps1 sends the notice to the window and only its result to the report", () => {
    expect(deploy).toContain(
      "if ($Mode -eq 'zamknij' -and $line -match 'bramka hasla Caddy wlaczona') { $script:gateWritten = $true }",
    );
    expect(deploy).toContain("$notice = Get-CloseNotice $code $gateWritten $gate");
    expect(deploy).toContain("Write-Report $notice.Result | Out-Null");
    expect(deploy).toContain(
      "foreach ($entry in $notice.Lines) { Write-Say $entry.Text $entry.Color }",
    );
    expect(deploy).not.toMatch(/Write-Report[^\n]*\$(gate\b|entry\.|notice\.Lines)/);
  });

  // A wrong passphrase or no network: the client ends before it reads the payload.
  it.skipIf(
    process.platform !== "win32" || powershell !== "powershell.exe" || !existsSync(GIT_BASH),
  )("a client that ends at once gives its exit code, not an error of the pipe", () => {
    const result = ps(
      [
        "$psi = New-Object System.Diagnostics.ProcessStartInfo",
        `$psi.FileName = ${psString(GIT_BASH)}`,
        `$psi.Arguments = '-c "exit 255"'`,
        "$psi.UseShellExecute = $false",
        "$psi.RedirectStandardInput = $true",
        "$psi.RedirectStandardOutput = $true",
        "$p = Start-PayloadProcess $psi ('x' * 2000000)",
        "$p.WaitForExit()",
        "$p.ExitCode",
      ].join("; "),
    );

    expect(result.stdout, result.stderr).toBe("255");
  });

  // wdroz.ps1 starts `powershell`, so the whole way runs only on Windows, where the owner uses it.
  it.skipIf(process.platform !== "win32" || powershell !== "powershell.exe")(
    "emergency modes work when GitHub does not answer, with the main fetched before; others stop",
    { timeout: 120_000 },
    async () => {
      const box = mkdtempSync(join(tmpdir(), "krajozbior-wdroz-"));
      const upstream = join(box, "upstream");
      const git = (...argv: string[]) =>
        execFileSync(
          "git",
          [
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.com",
            "-c",
            "init.defaultBranch=main",
          ].concat(argv),
          { stdio: "pipe" },
        );

      mkdirSync(join(upstream, "scripts/ops"), { recursive: true });
      writeFileSync(
        join(upstream, "scripts/ops/deploy.ps1"),
        'param($SecretsDir, $Mode, $Sha, $RepoUrl)\nWrite-Host "DEPLOY $Mode"\n',
      );
      git("init", "-q", upstream);
      git("-C", upstream, "add", ".");
      git("-C", upstream, "commit", "-q", "-m", "x");
      git("clone", "-q", upstream, join(box, "repo"));
      copyFileSync(join(OPS_DIR, "wdroz.template.ps1"), join(box, "wdroz.ps1"));

      // A foreign `git.exe` in the current folder (any harmless program) must never be started.
      // The variable is set in some shells and would hide the mistake.
      const current = join(box, "current");
      const env = { ...process.env };

      mkdirSync(current);
      copyFileSync(
        join(process.env.SystemRoot ?? "C:\\Windows", "System32", "hostname.exe"),
        join(current, "git.exe"),
      );
      for (const name of Object.keys(env)) {
        if (name.toLowerCase() === "nodefaultcurrentdirectoryinexepath") delete env[name];
      }

      const run = (mode: string) => {
        const result = spawnSync(
          "powershell.exe",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(box, "wdroz.ps1"), mode],
          { encoding: "utf8", timeout: 60_000, cwd: current, env },
        );

        return { status: result.status, text: `${result.stdout}${result.stderr}` };
      };
      const usual = run("-Zamknij");

      expect(usual.text).toContain("DEPLOY zamknij");
      expect(usual.text).not.toContain("GitHub nie odpowiada");

      git("-C", join(box, "repo"), "remote", "set-url", "origin", join(box, "no-such-place"));

      const closing = run("-Zamknij");
      const opening = run("-Otworz");

      expect(closing.text).toContain("GitHub nie odpowiada");
      expect(closing.text).toContain("DEPLOY zamknij");
      expect(closing.status).toBe(0);
      expect(opening.status).not.toBe(0);
      expect(opening.text).not.toContain("DEPLOY");

      // A server that takes the connection and never answers. `https`, like the real address: git
      // then waits 5 minutes for the encryption, whatever its own limits say.
      const silent = createServer((socket) => socket.on("error", () => {}).resume());

      await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
      try {
        const { port } = silent.address() as AddressInfo;

        git("-C", join(box, "repo"), "remote", "set-url", "origin", `https://127.0.0.1:${port}/x`);

        const signingOut = run("-WylogujWszystkich");

        expect(signingOut.text).toContain("GitHub nie odpowiada");
        expect(signingOut.text).toContain("DEPLOY wyloguj");
        expect(signingOut.status).toBe(0);

        // The helper program of git holds the connection; it must not stay behind.
        const open = () =>
          new Promise<number>((resolve) => silent.getConnections((_, count) => resolve(count)));

        await new Promise((resolve) => setTimeout(resolve, 1000));
        expect(await open()).toBe(0);
      } finally {
        silent.close();
      }
    },
  );

  it("wdroz.ps1 has the switch, in the list of modes and in the hint", () => {
    expect(starter).toContain("[switch]$Zamknij");
    expect(starter).toContain("if ($Zamknij) { $modes += 'zamknij' }");
    expect(starter).toMatch(/Podaj -Commit <sha> albo tryb \([^)]*-Zamknij/);
  });

  psIt("works only on the server, as deploy", () => {
    expect(ps(`Assert-DeployTarget 'showcase' 'zamknij' '' ''`).stderr).toContain("wymaga serwera");
    expect(psJson<string>("Get-RemoteUser 'zamknij'")).toBe("deploy");
  });
});

describe("mode wyloguj: everybody signs in again", () => {
  const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
  const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));

  it("asks first and needs no password vault", () => {
    const start = deploy.indexOf("  'wyloguj' {");
    const mode = deploy.slice(start, deploy.indexOf("\n  }", start));

    expect(start).toBeGreaterThan(0);
    expect(mode).toContain("if (-not (Read-YesNo 'Wylogowac wszystkich')) { throw");
    expect(mode).not.toMatch(/Open-Vault|Add-Secret|\$plain\./);
    expect(deploy).toMatch(/ValidateSet\([^)]*'wyloguj'/);
  });

  it("after an error says that stolen sessions may still work and to repeat", () => {
    const start = deploy.indexOf("} elseif ($Mode -eq 'wyloguj') {");
    const branch = deploy.slice(start, deploy.indexOf("} else {", start));

    expect(start).toBeGreaterThan(0);
    expect(branch).toContain("Przejete zalogowania moga nadal dzialac");
    expect(branch).toContain("jeszcze raz");
    expect(branch).toContain("-Zamknij");
  });

  it("wdroz.ps1 has the switch, in the list of modes and in the hint", () => {
    expect(starter).toContain("[switch]$WylogujWszystkich");
    expect(starter).toContain("if ($WylogujWszystkich) { $modes += 'wyloguj' }");
    expect(starter).toMatch(/Podaj -Commit <sha> albo tryb \([^)]*-WylogujWszystkich/);
  });

  psIt("works only on the server, as deploy", () => {
    expect(ps(`Assert-DeployTarget 'showcase' 'wyloguj' '' ''`).stderr).toContain("wymaga serwera");
    expect(psJson<string>("Get-RemoteUser 'wyloguj'")).toBe("deploy");
  });
});

describe("mode potwierdz-ubytek: photos deleted on purpose", () => {
  const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
  const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));
  const remote = readFileSync(join(OPS_DIR, "server/remote.sh"), "utf8");

  it("needs no password vault and asks nothing before the preview", () => {
    const start = deploy.indexOf("  'potwierdz-ubytek' {");
    const mode = deploy.slice(start, deploy.indexOf("\n  }", start));

    expect(start).toBeGreaterThan(0);
    expect(mode).toContain("nie usuwa zadnej kopii");
    expect(mode).not.toMatch(/Read-YesNo|Open-Vault|Add-Secret|\$plain\./);
    expect(deploy).toMatch(/ValidateSet\([^)]*'potwierdz-ubytek'/);
  });

  it("shows the numbers, then asks, and confirms only the number shown", () => {
    // The .ps1 files have CRLF line endings (.gitattributes).
    expect(deploy).toMatch(/if \([^{]*\$Mode -eq 'potwierdz-ubytek'\) \{\r?\n {2}\$flow = Invoke-/);
    expect(deploy).toContain("$preview = Get-LossPreview $safe");
    const start = deploy.search(/ {4}if \(\$Mode -eq 'potwierdz-ubytek'\) \{\r?\n {6}if \(-not/);
    const ask = deploy.slice(start, deploy.indexOf("} elseif ($Mode -eq 'cofnij-karty') {", start));
    const steps = [
      // No numbers from the server: no question and no second connection.
      "if (-not $script:lossPreview) {",
      "$false",
      "foreach ($text in $script:lossPreview.Lines) { Write-Say $text",
      "$plain.KZ_LOSS_FILES = [string]$script:lossPreview.Files",
      // The question also fits the alarm about a number that was lost.
      "Read-YesNo 'Czy na serwerze sa wszystkie zdjecia, ktore powinny byc'",
    ].map((step) => ask.indexOf(step));

    expect(start).toBeGreaterThan(0);
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    // "nie" is not the "nothing was loaded" of a file, and a changed number is not an error.
    const declined = deploy.indexOf("-and $Mode -eq 'potwierdz-ubytek' -and $lossPreview) {");

    expect(declined).toBeGreaterThan(0);
    expect(declined).toBeLessThan(
      deploy.indexOf("} elseif ($code -eq 0 -and $importResult -eq 'declined') {"),
    );
    expect(deploy).toContain("$Mode -eq 'potwierdz-ubytek' -and $code -eq 4");
  });

  psIt("reads the numbers of the preview, and no other line", () => {
    type Preview = { Files: number; Lines: string[] } | null;
    const read = (line: string) => psJson<Preview>(`Get-LossPreview '[krajozbior] ${line}'`);
    const text = "plikow zdjec w ostatniej dobrej kopii: ";

    expect(remote).toContain(
      `kz_step "${text}$before, teraz: $files, brakuje: $((before - files))"`,
    );
    expect(remote).toContain(`kz_step "${text}nie wiadomo ile, teraz: $files"`);
    expect(read(`${text}500, teraz: 400, brakuje: 100`)).toEqual({
      Files: 400,
      Lines: [
        "Pliki zdjec (jedno zdjecie to 2 albo 3 pliki):",
        "  w ostatniej dobrej kopii:  500",
        "  teraz na serwerze:         400",
        "  brakuje:                   100",
      ],
    });
    const unknown = read(`${text}nie wiadomo ile, teraz: 400`);

    expect(unknown?.Files).toBe(400);
    expect(unknown?.Lines).toContain("  brakuje:                   nie wiadomo ile");
    for (const line of [
      "nie ma ubytku do potwierdzenia (plikow teraz: 10, do porownania: 10)",
      `${text}500, teraz: , brakuje: 100`,
      "GOTOWE: podglad (nic nie zapisano)",
    ]) {
      expect(psJson<boolean>(`$null -eq (Get-LossPreview '[krajozbior] ${line}')`), line).toBe(
        true,
      );
    }
  });

  psIt("during the nightly backup it says to come back in hours, not in minutes", () => {
    const line = "inne polecenie jeszcze trwa: nocna kopia";

    expect(remote).toContain('kz_step "$KZ_BUSY: nocna kopia"');
    expect(deploy).toContain(`if ($line -match '${line}') { $script:backupBusy = $true }`);
    expect(deploy).toContain("$(if ($backupBusy) { $BackupBusyLines } else { $BusyLines })");
    const text = psJson<string[]>("$BackupBusyLines").join(" ");

    expect(text).toContain("ZAJETE (kod 5)");
    expect(text).toContain("kilka godzin");
    expect(text).not.toContain("minut");
  });

  it("says that the loss is confirmed only after the line of the server", () => {
    const line = "GOTOWE: ubytek zdjec potwierdzony";

    expect(remote).toContain(`kz_step "${line}`);
    expect(deploy).toContain(
      `if ($Mode -eq 'potwierdz-ubytek' -and $line -match '${line}') { $script:lossConfirmed = $true }`,
    );
    // The branch without the line comes before the general one for code 0.
    const nothing = deploy.indexOf(
      "} elseif ($code -eq 0 -and $Mode -eq 'potwierdz-ubytek' -and -not $lossConfirmed) {",
    );

    expect(nothing).toBeGreaterThan(0);
    expect(nothing).toBeLessThan(deploy.indexOf("} elseif ($code -eq 0) {"));
    expect(deploy).toContain("$Mode -eq 'potwierdz-ubytek' -and $code -eq 3");
  });

  it("wdroz.ps1 has the switch, in the list of modes and in the hint", () => {
    expect(starter).toContain("[switch]$PotwierdzUbytekZdjec");
    expect(starter).toContain("if ($PotwierdzUbytekZdjec) { $modes += 'potwierdz-ubytek' }");
    expect(starter).toMatch(/Podaj -Commit <sha> albo tryb \([^)]*-PotwierdzUbytekZdjec/);
  });

  psIt("works only on the server, as deploy", () => {
    expect(ps(`Assert-DeployTarget 'showcase' 'potwierdz-ubytek' '' ''`).stderr).toContain(
      "wymaga serwera",
    );
    expect(psJson<string>("Get-RemoteUser 'potwierdz-ubytek'")).toBe("deploy");
  });
});

describe("mode klucz-brevo: a new key for sending e-mails", () => {
  const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
  const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));
  const remote = readFileSync(join(OPS_DIR, "server/remote.sh"), "utf8");
  const lib = readFileSync(join(OPS_DIR, "server/lib.sh"), "utf8");

  it("takes the key without showing it, checks it and sends it only as a secret", () => {
    const start = deploy.indexOf("  'klucz-brevo' {");
    const mode = deploy.slice(start, deploy.indexOf("\n  }", start));

    expect(start).toBeGreaterThan(0);
    expect(mode).toMatch(/\$brevo = \(Read-Secret '[^']+'\)\.Trim\(\)/);
    expect(mode.indexOf("Test-BrevoKey $brevo")).toBeLessThan(mode.indexOf("Add-Secret"));
    expect(mode).toContain("Add-Secret 'KZ_BREVO_KEY' $brevo");
    expect(mode).not.toMatch(/Open-Vault|\$plain\.|Write-(Say|Report)[^\n]*\$brevo/);
    expect(deploy).toMatch(/ValidateSet\([^)]*'klucz-brevo'/);
  });

  psIt("accepts only a key that is safe in the file on the server", () => {
    const good = `xkeysib-${"0a".repeat(32)}-Ab12Cd34Ef56Gh78`;
    const check = (value: string) => psJson<boolean>(`Test-BrevoKey ${value}`);

    expect(check(psString(good))).toBe(true);
    for (const bad of ["''", "'short'", psString(`${good} `), psString(`${good}"`)]) {
      expect(check(bad), bad).toBe(false);
    }
    expect(check(`('${good}' + '$HOME')`)).toBe(false);
    expect(check(`("${good}" + [char]10)`)).toBe(false);
    // The server checks the same pattern again.
    expect(remote).toContain('[[ "${KZ_BREVO_KEY:-}" =~ ^[A-Za-z0-9._-]{20,200}$ ]]');
  });

  psIt("says what happened for every exit code of the server", () => {
    type Notice = { Result: string; Lines: { Text: string; Color: string }[] };

    for (const [code, says, repeat] of [
      [0, "GOTOWE: klucz Brevo wymieniony.", false],
      [5, "NIC SIE NIE ZMIENILO (kod 5)", true],
      [6, "NOWY KLUCZ NIE ZOSTAL ZAPISANY (kod 6)", true],
      [7, "SERWIS NIE DZIALA (kod 7)", true],
      [1, "NIE WIADOMO, CZY WYMIENIONO KLUCZ (kod 1)", true],
      [255, "Nie bylo polaczenia z serwerem albo sie zerwalo", true],
    ] as const) {
      const { Result, Lines } = psJson<Notice>(`Get-BrevoKeyNotice ${code}`);
      const text = Lines.map((line) => line.Text).join("\n");

      expect(text, `${code}`).toContain(says);
      expect(/jeszcze raz|Powtorz/.test(text), `${code}`).toBe(repeat);
      expect(text.includes("GOTOWE:"), `${code}`).toBe(code === 0);
      expect(Result, `${code}`).toContain(`(kod ${code})`);
    }

    const text = (expression: string) =>
      psJson<Notice>(expression)
        .Lines.map((line) => line.Text)
        .join("\n");
    const busy = text("Get-BrevoKeyNotice 5 $true");

    expect(busy).toContain("ZAJETE (kod 5)");
    expect(busy).toContain("Poczekaj kilka minut");
    expect(busy).not.toContain("Popraw go");

    // The key in use must not be deleted as "the old one", unless it is the one that leaked: then it
    // goes first, and signing everybody out before a new key would give nothing.
    const same = text("Get-BrevoKeyNotice 0 $false $true");

    expect(same).not.toContain("Usun stary klucz");
    expect(same).not.toContain("Klucz wyciekl? Uruchom teraz -WylogujWszystkich");
    expect(same).toContain(
      "Wlasnie ten klucz wyciekl? Usun go w Brevo teraz, utworz nowy i uruchom polecenie jeszcze raz, a na koncu -WylogujWszystkich",
    );
    expect(same).toContain(
      "Powtarzasz przerwana wymiane? Wszystko w porzadku, tego klucza nie usuwaj",
    );

    // A leaked key could read the sign-in codes, and a session outlives the key.
    expect(text("Get-BrevoKeyNotice 0")).toContain(
      "Klucz wyciekl? Uruchom teraz -WylogujWszystkich",
    );
    expect(deploy).toMatch(/Stary klucz wyciekl\?[^\n]*-WylogujWszystkich/);
  });

  it("deploy.ps1 shows the notice of the mode, and says when another command is at work", () => {
    expect(deploy).toContain("else { $notice = Get-BrevoKeyNotice $code $serverBusy $sameKey }");
    expect(deploy).toContain("-match 'to ten sam klucz') { $script:sameKey = $true }");
    expect(remote).toContain("to ten sam klucz");
    // The same text on both sides; code 5 alone could come from any program.
    const busy = /^KZ_BUSY="([^"]+)"$/m.exec(lib.replaceAll("\r", ""))?.[1];

    expect(busy).toBeTruthy();
    expect(deploy).toContain(`if ($line -match '${busy}') { $script:serverBusy = $true }`);
    expect(deploy).toContain("if ($serverBusy -and $code -eq 5) {");
  });

  it("wdroz.ps1 has the switch, in the list of modes and in the hint", () => {
    expect(starter).toContain("[switch]$KluczBrevo");
    expect(starter).toContain("if ($KluczBrevo) { $modes += 'klucz-brevo' }");
    // After a leak it must not wait for GitHub.
    expect(starter).toMatch(/\$emergency = @\([^)]*'klucz-brevo'/);
    expect(starter).toMatch(/Podaj -Commit <sha> albo tryb \([^)]*-KluczBrevo/);
  });

  psIt("works only on the server, as deploy", () => {
    expect(ps(`Assert-DeployTarget 'showcase' 'klucz-brevo' '' ''`).stderr).toContain(
      "wymaga serwera",
    );
    expect(psJson<string>("Get-RemoteUser 'klucz-brevo'")).toBe("deploy");
  });
});

// The server side runs on a real database in tests/integration/ops-password-change.test.ts.
describe("mode wymien-hasla: new passwords of the database", () => {
  const deploy = withoutComments(readFileSync(join(OPS_DIR, "deploy.ps1"), "utf8"));
  const starter = withoutComments(readFileSync(join(OPS_DIR, "wdroz.template.ps1"), "utf8"));
  const remote = readFileSync(join(OPS_DIR, "server/remote.sh"), "utf8");
  const VAULT = (name: string) =>
    `KRAJOZBIOR_OWNER_DB_PASSWORD=${name}ownerpassword01\nKRAJOZBIOR_OPS_DB_PASSWORD=${name}opspassword0001\n`;

  // `age` of the tests turns the text around: a stand-in that leaves no plain text in the file.
  const ENCRYPT =
    "{ param($text, $file) $c = $text.ToCharArray(); [array]::Reverse($c); [IO.File]::WriteAllText($file, (-join $c)) }";
  const DECRYPT =
    '{ param($file) $c = [IO.File]::ReadAllText($file).ToCharArray(); [array]::Reverse($c); (-join $c) -split "`n" }';
  const WHEN = "([datetime]'2026-12-28T10:15:00')";
  const PENDING = "magazyn.age.nowy-20261228-101500";

  function folder(files: Record<string, string> = { "magazyn.age": VAULT("old") }) {
    const box = mkdtempSync(join(tmpdir(), "krajozbior-vault-"));

    for (const [name, text] of Object.entries(files)) writeFileSync(join(box, name), text);

    return {
      vault: psString(join(box, "magazyn.age")),
      pending: psString(join(box, PENDING)),
      files: () =>
        Object.fromEntries(
          readdirSync(box)
            .sort()
            .map((name) => [name, readFileSync(join(box, name), "utf8")]),
        ),
    };
  }

  psIt("makes a new vault next to the old one and opens it before anything else happens", () => {
    const { vault, files } = folder();
    const made = psJson<{ File: string; Owner: string; Ops: string }>(
      `New-PendingVault ${vault} ${WHEN} ${ENCRYPT} ${DECRYPT}`,
    );

    expect(made.File.endsWith(PENDING)).toBe(true);
    expect(made.Owner).toMatch(/^[0-9a-f]{48}$/);
    expect(made.Ops).toMatch(/^[0-9a-f]{48}$/);
    expect(made.Ops).not.toBe(made.Owner);
    expect(Object.keys(files())).toEqual(["magazyn.age", PENDING]);
    expect(files()["magazyn.age"]).toBe(VAULT("old"));
    expect(files()[PENDING]).not.toContain(made.Owner);
  });

  psIt("a typing mistake in the passphrase ends it there and leaves only the old vault", () => {
    for (const [encrypt, decrypt] of [
      [ENCRYPT, "{ param($file) }"],
      [ENCRYPT, "{ param($file) throw 'age' }"],
      [ENCRYPT, `{ param($file) ${psString(VAULT("other"))} }`],
      ["{ param($text, $file) }", DECRYPT],
      ["{ param($text, $file) [IO.File]::WriteAllText($file, 'half'); throw 'age' }", DECRYPT],
    ]) {
      const { vault, files } = folder();
      const result = ps(`New-PendingVault ${vault} ${WHEN} ${encrypt} ${decrypt}`);

      expect(result.status, encrypt + decrypt).toBe(1);
      expect(files()).toEqual({ "magazyn.age": VAULT("old") });
    }
  });

  psIt("leaves the right vaults for every answer of the server", () => {
    const EARLIER = "magazyn.age.nowy-20261227-090000";
    const withoutOwn = {
      "magazyn.age": VAULT("old"),
      "magazyn.age.poprzedni": VAULT("older"),
      [EARLIER]: VAULT("earlier"),
      "serwer.conf": "x",
    };
    const all = { ...withoutOwn, [PENDING]: VAULT("new") };
    const replaced = {
      "magazyn.age": VAULT("new"),
      "magazyn.age.poprzedni": VAULT("old"),
      "serwer.conf": "x",
    };

    for (const [code, answer, left] of [
      [0, { Vault: "replaced", Earlier: false }, replaced],
      [8, { Vault: "replaced", Earlier: false }, replaced],
      [5, { Vault: "removed", Earlier: true }, withoutOwn],
      [9, { Vault: "kept", Earlier: true }, all],
      [1, { Vault: "kept", Earlier: true }, all],
      [255, { Vault: "kept", Earlier: true }, all],
    ] as const) {
      const { vault, pending, files } = folder(all);

      expect(psJson(`Complete-VaultChange ${vault} ${pending} ${code}`), `${code}`).toEqual(answer);
      expect(files(), `${code}`).toEqual(left);
    }

    // Without an earlier attempt, and on a new computer without any vault.
    const usual = folder({ "magazyn.age": VAULT("old"), [PENDING]: VAULT("new") });

    expect(psJson(`Complete-VaultChange ${usual.vault} ${usual.pending} 5`)).toEqual({
      Vault: "removed",
      Earlier: false,
    });
    expect(usual.files()).toEqual({ "magazyn.age": VAULT("old") });

    const fresh = folder({ [PENDING]: VAULT("new") });

    expect(psJson(`Complete-VaultChange ${fresh.vault} ${fresh.pending} 0`)).toEqual({
      Vault: "replaced",
      Earlier: false,
    });
    expect(fresh.files()).toEqual({ "magazyn.age": VAULT("new") });
  });

  psIt("says when the new vault could not take its place, and keeps every file", () => {
    const gone = folder();

    // The new vault is missing: the same path as a file that another program holds.
    expect(psJson(`Complete-VaultChange ${gone.vault} ${gone.pending} 0`)).toEqual({
      Vault: "failed",
      Earlier: false,
    });
    expect(gone.files()).toEqual({ "magazyn.age": VAULT("old") });
  });

  type Notice = { Result: string; Lines: { Text: string; Color: string }[] };
  const notice = (args: string) => {
    const { Result, Lines } = psJson<Notice>(`Get-PasswordsNotice ${args}`);

    return { result: Result, text: Lines.map((line) => line.Text).join("\n") };
  };

  psIt("says what happened for every exit code of the server", () => {
    for (const [code, says, repeat] of [
      [0, "GOTOWE: hasla wymienione, wszyscy wylogowani.", false],
      [5, "NIC SIE NIE ZMIENILO (kod 5)", true],
      [8, "HASLA ZMIENIONE, SERWIS NIE DZIALA (kod 8)", true],
      [9, "NIE WIADOMO, CZY ZMIENIONO HASLA (kod 9)", true],
      [1, "NIE WIADOMO, CZY ZMIENIONO HASLA (kod 1)", true],
      [255, "Nie bylo polaczenia z serwerem albo sie zerwalo", true],
    ] as const) {
      const { result, text } = notice(`${code}`);

      expect(text, `${code}`).toContain(says);
      expect(text.includes("jeszcze raz"), `${code}`).toBe(repeat);
      expect(text.includes("GOTOWE"), `${code}`).toBe(code === 0);
      expect(result, `${code}`).toContain(`(kod ${code})`);
    }

    // The Brevo key lies in the same file on the server, and new passwords do not undo changes made
    // with the old ones.
    expect(notice("0").text).toContain("-KluczBrevo");
    expect(notice("0").text).toContain("Napisz agentowi: sprawdz baze");
  });

  psIt("adds what the owner must know in the rare cases", () => {
    expect(notice("5 $true").text).toContain("ZAJETE (kod 5)");
    expect(notice("5").text).not.toContain("poprzednie moglo zmienic hasla");
    for (const busy of ["$false", "$true"]) {
      expect(notice(`5 ${busy} $true`).text).toContain(
        "poprzednie moglo zmienic hasla. Powtarzaj, az zobaczysz GOTOWE",
      );
    }

    const failed = notice("0 $false $false $true");

    expect(failed.text).toMatch(
      /^HASLA NA SERWERZE SA NOWE, ALE MAGAZYN .*\nUruchom .* jeszcze raz/,
    );
    expect(failed.text).not.toContain("GOTOWE");
    expect(failed.result).not.toContain("GOTOWE");
    // The agent reads only the line of the result.
    expect(notice("8 $false $false $true").result).toContain("magazyn na komputerze zostal stary");
    expect(notice("8").result).not.toContain("magazyn");

    // Repeating does not repair it, so the owner is never told to repeat.
    for (const [args, says] of [
      ["8 $false $false $false $true", "HASLA ZMIENIONE, ALE BAZA PRZYJMUJE TEZ ZLE HASLO"],
      ["8 $false $false $true $true", "MAGAZYN NA TYM KOMPUTERZE ZOSTAL STARY"],
      ["9 $false $false $false $true", "NIE WIADOMO, CZY ZMIENIONO HASLA (kod 9)"],
    ]) {
      const wrong = notice(args);

      expect(wrong.text, args).toContain(says);
      expect(wrong.text, args).toContain("-Zamknij");
      expect(wrong.text, args).not.toContain("jeszcze raz");
      expect(wrong.result.toLowerCase(), args).toContain("baza przyjmuje zle haslo");
    }
  });

  it("deploy.ps1 asks, checks the new vault and only then connects; it never opens the old one", () => {
    const start = deploy.indexOf("  'wymien-hasla' {");
    const mode = deploy.slice(start, deploy.indexOf("\n  }", start));

    expect(start).toBeGreaterThan(0);
    expect(mode).toContain("if (-not (Read-YesNo 'Wymienic hasla')) { throw");
    expect(mode.indexOf("Read-YesNo")).toBeLessThan(mode.indexOf("New-PendingVault $vaultFile"));
    expect(mode).toContain("Add-Secret 'KZ_OWNER_PW' $pendingVault.Owner");
    expect(mode).toContain("Add-Secret 'KZ_OPS_PW' $pendingVault.Ops");
    expect(mode).not.toMatch(/Open-Vault|\$plain\./);
    expect(deploy).toMatch(/ValidateSet\([^)]*'wymien-hasla'/);
    expect(deploy).toContain("$change = Complete-VaultChange $vaultFile $pendingVault.File $code");
    expect(deploy).toContain(
      "$notice = Get-PasswordsNotice $code $serverBusy $change.Earlier ($change.Vault -eq 'failed') $wrongAccepted",
    );

    // The same text on both sides.
    const wrong = /^KZ_WRONG_ACCEPTED="([^"]+)"$/m.exec(remote.replaceAll("\r", ""))?.[1];

    expect(wrong).toBeTruthy();
    expect(deploy).toContain(`-match '${wrong}') { $script:wrongAccepted = $true }`);
  });

  it("wdroz.ps1 has the switch, also without GitHub; the old -Rotate is gone", () => {
    expect(starter).toContain("[switch]$WymienHasla");
    expect(starter).toContain("if ($WymienHasla) { $modes += 'wymien-hasla' }");
    expect(starter).toMatch(/\$emergency = @\([^)]*'wymien-hasla'/);
    expect(starter).toMatch(/Podaj -Commit <sha> albo tryb \([^)]*-WymienHasla/);

    const secrets = withoutComments(readFileSync(join(OPS_DIR, "new-deploy-secrets.ps1"), "utf8"));

    expect(secrets).not.toContain("Rotate");
    // An old command with -Rotate is an error, not a run without it.
    expect(secrets).toMatch(/\[CmdletBinding\(\)\]\s*param\(/);
  });

  psIt("works only on the server, as deploy", () => {
    expect(ps(`Assert-DeployTarget 'showcase' 'wymien-hasla' '' ''`).stderr).toContain(
      "wymaga serwera",
    );
    expect(psJson<string>("Get-RemoteUser 'wymien-hasla'")).toBe("deploy");
  });
});
