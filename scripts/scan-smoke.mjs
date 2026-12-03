// Shared by the native tarball smoke and the post-publication smoke. Both
// run the installed launcher in a repository made from these fixed bytes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function makeFixture(dir) {
  mkdirSync(dir);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: "1",
    // Git for Windows can read an ordinary config path just like Git on Unix.
    GIT_CONFIG_GLOBAL: resolve(dir, ".git", "fixture.gitconfig"),
    GIT_AUTHOR_DATE: "2026-01-01T12:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-01T12:00:00Z",
  });
  const git = (args) =>
    execFileSync("git", args, { cwd: dir, env, stdio: ["ignore", "ignore", "inherit"] });
  git(["-c", "init.defaultBranch=main", "init", "--quiet", "--template="]);
  writeFileSync(join(dir, "sample.js"), "export const value = 1;\nexport default value;\n");
  git(["add", "--", "sample.js"]);
  git([
    "-c",
    "user.name=Fogline Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "seed the scan fixture",
  ]);
}

export function checkScan(json) {
  const manifest = JSON.parse(json);
  assert.equal(manifest.schema, "fogline.bundle/0");
  const t = manifest.totals;
  assert.deepEqual([t.files, t.lines, t.commits, t.added, t.commits_agent], [1, 2, 1, 2, 0]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "make" && process.argv[3]) makeFixture(process.argv[3]);
  else if (process.argv[2] === "check") checkScan(readFileSync(0, "utf8"));
  else throw Error("Usage: node scripts/scan-smoke.mjs make DIR | check (manifest on stdin)");
}
