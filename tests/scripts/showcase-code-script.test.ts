import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Each test starts a separate PowerShell process (1-3 s, longer on a busy machine).
vi.setConfig({ testTimeout: 30_000 });

// scripts/showcase/showcase-code.ps1 reads only the outbox directory given to it, so no
// showcase, Docker or secrets file is needed.
const script = "scripts/showcase/showcase-code.ps1";
const shell = ["powershell", "pwsh"].find(
  (name) => spawnSync(name, ["-NoProfile", "-Command", "exit 0"]).status === 0,
);

const DEMO = "user@demo.krajozbior.local";
const OTHER = "user2@demo.krajozbior.local";

function b64(text: string): string {
  return (
    Buffer.from(text, "utf8")
      .toString("base64")
      .match(/.{1,76}/g) ?? []
  ).join("\r\n");
}

function multipart(to: string, text: string, tag = "sign_in_code"): string {
  return [
    "From: Krajozbior <noreply@krajozbior.local>",
    `To: ${to}`,
    `X-App-Tag: ${tag}`,
    "Subject: =?UTF-8?B?a29k?=",
    'Content-Type: multipart/alternative; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(text),
    "--b",
    "Content-Type: text/html; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64("<p>999999</p>"),
    "--b--",
    "",
  ].join("\r\n");
}

let root: string;
let outbox: string;

function put(name: string, content: string, ageSeconds: number) {
  const file = path.join(outbox, name);
  writeFileSync(file, content);
  const when = new Date(Date.now() - ageSeconds * 1000);
  utimesSync(file, when, when);
}

// File times are set explicitly, so unless a test says otherwise every file counts as new.
const LONG_AGO = "2000-01-01T00:00:00Z";

function run(email: string, extra: string[] = [], dir?: string) {
  const since = extra.includes("-Since") ? [] : ["-Since", LONG_AGO];
  const result = spawnSync(
    shell!,
    [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-File",
      script,
      "-Email",
      email,
      "-OutboxDir",
      dir ?? outbox,
      "-WaitSeconds",
      "0",
      ...since,
      ...extra,
    ],
    { encoding: "utf8" },
  );
  return { code: result.status, out: `${result.stdout}${result.stderr}`.trim() };
}

describe("showcase-code.ps1 source", () => {
  const source = readFileSync(script, "utf8");

  it("keeps the file ASCII so Windows PowerShell 5.1 reads it correctly", () => {
    expect(/^[\x00-\x7f]*$/.test(source)).toBe(true);
  });

  it("never reads the secrets file", () => {
    expect(source).not.toMatch(/Get-Content[^\n]*SecretsFile|ReadAllText\([^)]*SecretsFile/);
  });
});

describe.skipIf(!shell)("showcase-code.ps1", () => {
  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), "showcase-code-"));
  });

  afterAll(() => {
    // Only the test's own temporary folder is removed.
    rmSync(root, { recursive: true, force: true });
  });

  function fresh() {
    outbox = mkdtempSync(path.join(root, "outbox-"));
  }

  it("returns the newest code of the requested account (base64 and plain text)", () => {
    fresh();
    put("a-old.eml", multipart(DEMO, "Twoj kod: 111111"), 60);
    put("b-other.eml", multipart(OTHER, "Twoj kod: 222222"), 20);
    put("c-new.eml", multipart(DEMO, "Twoj kod: 333333 (wazny 10 minut)"), 10);

    expect(run(DEMO)).toEqual({ code: 0, out: "SHOWCASE_CODE=333333" });
    expect(run(OTHER)).toEqual({ code: 0, out: "SHOWCASE_CODE=222222" });

    put(
      "d-plain.eml",
      `From: a@b.c\nTo: Ala <${OTHER}>\nX-App-Tag: sign_in_code\nSubject: x\n\nKod 444444\n`,
      1,
    );
    expect(run(OTHER)).toEqual({ code: 0, out: "SHOWCASE_CODE=444444" });
  });

  it("finds the code in a plain-text message with several blank lines in the body", () => {
    fresh();
    put(
      "a.eml",
      `From: a@b.c\nTo: ${DEMO}\nX-App-Tag: sign_in_code\nSubject: x\n\nCzesc\n\nTwoj kod:\n\n848484\n\nPa\n`,
      1,
    );

    expect(run(DEMO)).toEqual({ code: 0, out: "SHOWCASE_CODE=848484" });
  });

  it("skips messages that are not sign-in codes (a newer digest with a UUID)", () => {
    fresh();
    put("a-code.eml", multipart(DEMO, "Twoj kod: 123456"), 20);
    put(
      "b-digest.eml",
      multipart(DEMO, "Zgloszenia: /raport/3f2a987654b7-4c1d-9e8f-0a1b2c3d4e5f", "report_digest"),
      2,
    );

    expect(run(DEMO)).toEqual({ code: 0, out: "SHOWCASE_CODE=123456" });
  });

  it("ignores messages written before Since (an earlier login's code)", () => {
    fresh();
    put("a.eml", multipart(DEMO, "Kod 135791"), 30);

    const after = new Date(Date.now() - 10_000).toISOString();
    const before = new Date(Date.now() - 60_000).toISOString();

    expect(run(DEMO, ["-Since", after])).toEqual({ code: 1, out: "SHOWCASE_CODE=none" });
    expect(run(DEMO, ["-Since", before])).toEqual({ code: 0, out: "SHOWCASE_CODE=135791" });
  });

  it("by default (Since = start minus 120 s) finds a 60 s old message but not a 200 s old one", () => {
    const runDefault = () => {
      const result = spawnSync(
        shell!,
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script, "-Email", DEMO].concat([
          "-OutboxDir",
          outbox,
          "-WaitSeconds",
          "0",
        ]),
        { encoding: "utf8" },
      );
      return { code: result.status, out: `${result.stdout}`.trim() };
    };

    fresh();
    put("a.eml", multipart(DEMO, "Kod 246802"), 60);
    expect(runDefault()).toEqual({ code: 0, out: "SHOWCASE_CODE=246802" });

    fresh();
    put("a.eml", multipart(DEMO, "Kod 246802"), 200);
    expect(runDefault()).toEqual({ code: 1, out: "SHOWCASE_CODE=none" });
  });

  it("rejects an OutboxDir outside .ai/tmp and the system temp folder", () => {
    const { code, out } = run(DEMO, [], path.resolve("scripts"));

    expect(code).toBe(2);
    expect(out).not.toContain("SHOWCASE_CODE=");
  });

  it("rejects an OutboxDir that escapes the allowed folder with ..", () => {
    fresh();
    // Built as a string: path.join would normalize the ".." away before the script sees it.
    const up = `${path.sep}..`.repeat(12);
    const { code } = run(DEMO, [], `${outbox}${up}${path.sep}Windows`);

    expect(code).toBe(2);
  });

  it("rejects an address outside the demo domain without reading the outbox", () => {
    fresh();
    put("a.eml", multipart("kto@example.com", "Kod 555555"), 1);

    const { code, out } = run("kto@example.com");

    expect(code).not.toBe(0);
    expect(out).not.toContain("555555");
    expect(out).not.toContain("SHOWCASE_CODE=");
  });

  it("prints none and fails when there is no message for the account", () => {
    fresh();
    put("a.eml", multipart(OTHER, "Kod 666666"), 1);

    expect(run(DEMO)).toEqual({ code: 1, out: "SHOWCASE_CODE=none" });
  });

  it("ignores messages older than MaxAgeSeconds", () => {
    fresh();
    put("a.eml", multipart(DEMO, "Kod 777777"), 1000);

    expect(run(DEMO)).toEqual({ code: 1, out: "SHOWCASE_CODE=none" });
    expect(run(DEMO, ["-MaxAgeSeconds", "0"])).toEqual({ code: 0, out: "SHOWCASE_CODE=777777" });
  });
});
