import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, expect, it } from "vitest";

import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

// `kz_restore_check` of scripts/ops/server/lib.sh decides every Sunday, and in `-OdtworzKopie`,
// whether a backup can be restored. Here it runs for real: a dump of a migrated database, Docker, a
// throw-away PostgreSQL. Tests with a stubbed Docker did not notice that it could never succeed
// (27 December 2026). Only the encryption is left out: `age` just prints the file.
const root = process.cwd().replaceAll("\\", "/");
const IMAGE = "postgres:17";
const bash =
  ["C:\\Program Files\\Git\\bin\\bash.exe", "/bin/bash", "/usr/bin/bash"].find((path) =>
    existsSync(path),
  ) ?? "bash";

const box = mkdtempSync(join(tmpdir(), "krajozbior-restore-check-"));
const dumpFile = join(box, "backup.dump");

let db: ScratchDatabase;

function restoreCheck(file: string) {
  const script = [
    "set -euo pipefail",
    `. "${root}/scripts/ops/server/lib.sh"`,
    `KZ_SRC="${root}"`,
    'age() { cat "${@: -1}"; }',
    `if kz_restore_check "${file.replaceAll("\\", "/")}" unused; then echo RESTORED; else echo REFUSED; fi`,
  ].join("\n");
  const result = spawnSync(bash, ["-c", script], { encoding: "utf8" });

  return `${result.stdout}${result.stderr}`;
}

beforeAll(async () => {
  db = await createScratchDatabase("krajozbior_integration_ops_restore_check");
  await db.migrate();
  await withClient(db.adminUrl, (client) =>
    client.query(`insert into auth.users (id, name, email) values ($1, 'a', 'a@example.com')`, [
      randomUUID(),
    ]),
  );

  const url = new URL(db.adminUrl);
  const dump = execFileSync(
    "docker",
    [
      ...["run", "--rm", "--add-host=host.docker.internal:host-gateway"],
      ...["-e", "PGPASSWORD", IMAGE, "pg_dump", "-Fc"],
      ...["-h", "host.docker.internal", "-p", url.port || "5432"],
      ...["-U", decodeURIComponent(url.username), "-d", url.pathname.slice(1)],
    ],
    {
      env: { ...process.env, PGPASSWORD: decodeURIComponent(url.password) },
      maxBuffer: 256 * 1024 * 1024,
    },
  );

  writeFileSync(dumpFile, dump);
}, 180_000);

afterAll(async () => {
  await db?.drop();
});

it(
  "restores a dump of the real schema and counts what is in it",
  { timeout: 180_000 },
  async () => {
    const [{ migrations }] = await withClient(
      db.adminUrl,
      async (client) =>
        (await client.query("select count(*)::int as migrations from mikro_orm_migrations")).rows,
    );
    const output = restoreCheck(dumpFile);

    expect(output).toContain("RESTORED");
    expect(output).toContain(`migracje=${migrations}`);
    expect(output).toContain("konta=1");
  },
);

it("refuses a damaged dump and names the step", { timeout: 180_000 }, () => {
  const damaged = join(box, "damaged.dump");

  writeFileSync(damaged, "not a dump");

  const output = restoreCheck(damaged);

  expect(output).toContain("REFUSED");
  expect(output).toContain("odszyfrowanie i wczytanie kopii");
});
