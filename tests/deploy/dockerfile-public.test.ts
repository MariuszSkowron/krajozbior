import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

// Poz. 61: `/.well-known/security.txt` answered 404 on the server because the image of the
// application did not hold `public/` (the file is served by `next start` from there). The
// Dockerfile is checked as a file; nothing here builds an image.

const root = process.cwd();
const dockerfile = readFileSync(join(root, "Dockerfile"), "utf8");

// The lines of one stage: from its `FROM ... AS <name>` to the next `FROM`.
function stageLines(name: string): string[] {
  const lines = dockerfile.split(/\r?\n/);
  const start = lines.findIndex((line) => new RegExp(`^FROM\\s.+\\sAS\\s${name}\\s*$`).test(line));

  if (start === -1) {
    throw new Error(`No stage ${name} in the Dockerfile`);
  }

  const next = lines.findIndex((line, index) => index > start && /^FROM\s/.test(line));

  return lines.slice(start + 1, next === -1 ? undefined : next);
}

describe("the image of the application and the public folder (poz. 61)", () => {
  it("has security.txt in the repository", () => {
    expect(existsSync(join(root, "public", ".well-known", "security.txt"))).toBe(true);
  });

  it("copies public/ into the runtime stage for the user without root rights", () => {
    const copy = stageLines("runtime").find((line) =>
      /^COPY\s+(--chown=node:node\s+)?public\s+\.\/public\s*$/.test(line.trim()),
    );

    expect(copy, "COPY public ./public in the runtime stage").toBeDefined();
    expect(copy).toContain("--chown=node:node");
  });

  it("does not keep the stale remark that the public/ folder does not exist", () => {
    expect(dockerfile).not.toMatch(/public\/.*nie ma/);
  });

  it("lets public/ into the build context (the allow-list of .dockerignore)", () => {
    const ignore = readFileSync(join(root, ".dockerignore"), "utf8").split(/\r?\n/);

    expect(ignore).toContain("!public/");
  });
});
