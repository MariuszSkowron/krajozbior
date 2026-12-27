import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, expect, it, vi } from "vitest";

import {
  createScratchDatabase,
  withClient,
  type ScratchDatabase,
} from "../support/database-harness";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

// `kz_restore_check` of scripts/ops/server/lib.sh decides every Sunday, and in `-OdtworzKopie`,
// whether a backup can be restored. Here it runs for real: a dump of a migrated database, Docker, a
// throw-away PostgreSQL. Tests with a stubbed Docker did not notice that it could never succeed
// (27 December 2026). Only the encryption is left out: `age` just prints the file.
const root = process.cwd().replaceAll("\\", "/");
const IMAGE = "postgres:17";
const EMAIL = "jan.kowalski@example.com";
const bash =
  ["C:\\Program Files\\Git\\bin\\bash.exe", "/bin/bash", "/usr/bin/bash"].find((path) =>
    existsSync(path),
  ) ?? "bash";

const box = mkdtempSync(join(tmpdir(), "krajozbior-restore-check-"));

let db: ScratchDatabase;

const admin = (sql: string, params: unknown[] = []) =>
  withClient(db.adminUrl, async (client) => (await client.query(sql, params)).rows);

function takeDump(name: string): string {
  const url = new URL(db.adminUrl);
  const file = join(box, name);

  writeFileSync(
    file,
    execFileSync(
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
    ),
  );

  return file;
}

// The docker of the script, with a look at the container it has just started; at the end what is
// left of it. Prints everything the server would print.
function restoreCheck(file: string, age = 'cat "${@: -1}"') {
  const script = [
    "set -euo pipefail",
    `. "${root}/scripts/ops/server/lib.sh"`,
    `KZ_SRC="${root}"`,
    `age() { ${age}; }`,
    'name="krajozbior-restore-check-$$"',
    "docker() {",
    "  local status=0",
    '  command docker "$@" || status=$?',
    '  if [ "$1" = run ]; then command docker inspect -f "mounts={{json .Mounts}} log={{.HostConfig.LogConfig.Type}}" "$name" >&2; fi',
    '  return "$status"',
    "}",
    // Without the caller's pipefail: the function must not depend on it.
    "set +o pipefail",
    `if kz_restore_check "${file.replaceAll("\\", "/")}" unused; then echo RESTORED; else echo REFUSED; fi`,
    'echo "left=[$(command docker ps -aq --filter "name=$name")]"',
  ].join("\n");
  const result = spawnSync(bash, ["-c", script], { encoding: "utf8" });

  return `${result.stdout}${result.stderr}`;
}

let dumpFile: string;

beforeAll(async () => {
  db = await createScratchDatabase("krajozbior_integration_ops_restore_check");
  await db.migrate();
  await admin(`insert into auth.users (id, name, email) values ($1, 'Jan', $2)`, [
    randomUUID(),
    EMAIL,
  ]);
  dumpFile = takeDump("backup.dump");
});

afterAll(async () => {
  rmSync(box, { recursive: true, force: true });
  await db?.drop();
});

it("restores a dump of the real schema, in memory only, and leaves nothing behind", async () => {
  const [{ migrations }] = await admin(
    "select count(*)::int as migrations from mikro_orm_migrations",
  );
  const output = restoreCheck(dumpFile);

  expect(output).toContain("RESTORED");
  expect(output).toContain(`migracje=${migrations}`);
  expect(output).toContain("konta=1");
  // No volume: `docker rm` would leave the decrypted database on the disk of the server.
  expect(output).toContain("mounts=[] log=none");
  expect(output).toContain("left=[]");
});

it("refuses a damaged dump and names the step", () => {
  const damaged = join(box, "damaged.dump");

  writeFileSync(damaged, "not a dump");

  const output = restoreCheck(damaged);

  expect(output).toContain("REFUSED");
  expect(output).toContain("odszyfrowanie i wczytanie kopii");
  expect(output).toContain("left=[]");
});

it("refuses a dump whose decryption fails at the very end", () => {
  const output = restoreCheck(dumpFile, 'cat "${@: -1}"; return 1');

  expect(output).toContain("REFUSED");
  expect(output).not.toContain("RESTORED");
});

it("never quotes a row that the database refuses", async () => {
  // Correct in this database, refused in the restored one, which has another name.
  await admin(
    `create table restore_probe (value text check (current_database() like 'krajozbior_integration%'))`,
  );
  await admin("alter table restore_probe owner to krajozbior_owner");
  await admin(`insert into restore_probe values ($1)`, [EMAIL]);
  try {
    const output = restoreCheck(takeDump("refused-row.dump"));

    expect(output).toContain("REFUSED");
    // The database refused the row itself, so there was something to quote.
    expect(output).toContain('relation "restore_probe" violates check constraint');
    expect(output).not.toContain("kowalski");
  } finally {
    await admin("drop table restore_probe");
  }
});

it("refuses a backup without accounts", async () => {
  await admin("delete from auth.users");

  const output = restoreCheck(takeDump("empty.dump"));

  expect(output).toContain("konta=0");
  expect(output).toContain("REFUSED");
  expect(output).toContain("kopia nie ma migracji albo kont");
});
