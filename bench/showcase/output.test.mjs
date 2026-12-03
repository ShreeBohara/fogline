import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { guardOutput, publish } from "./output.mjs";

test("reject output inside a checkout, symlink or either linked-worktree Git directory before writing", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "fogline-gallery-guard-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const repo = join(temp, "upstream"),
    checkout = join(temp, "linked"),
    alias = join(temp, "alias"),
    cache = join(temp, "cache");
  const git = (...args) => execFileSync("git", args, { stdio: "pipe" });
  git("init", "-q", repo);
  git(
    "-C",
    repo,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "-c",
    "commit.gpgSign=false",
    "-c",
    "core.hooksPath=/dev/null",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "fixture",
  );
  git("-C", repo, "worktree", "add", "-q", "--detach", checkout);
  await symlink(checkout, alias, process.platform === "win32" ? "junction" : "dir");
  const privateDir = git("-C", checkout, "rev-parse", "--git-dir").toString().trim();
  for (const path of [checkout, alias, join(repo, ".git"), privateDir, cache]) {
    const destination = join(path, "new-parent", "gallery");
    await assert.rejects(guardOutput(destination, cache, [checkout]), /outside the input/);
    await assert.rejects(access(join(path, "new-parent")), { code: "ENOENT" });
  }
  await guardOutput(join(temp, "checkout-independent", "gallery"), cache, [checkout]);
});
test("two gallery builds targeting the same new path preserve the winner", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "fogline-gallery-publish-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const out = join(temp, "gallery");
  async function stage(id) {
    const path = join(temp, id);
    await mkdir(join(path, "maps"), { recursive: true });
    await writeFile(join(path, "gallery.css"), id);
    await writeFile(join(path, "index.html"), id);
    return path;
  }
  const stages = await Promise.all([stage("first"), stage("second")]);
  const results = await Promise.allSettled(stages.map((s) => publish(s, out)));
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.find((r) => r.status === "rejected").reason.code, "EEXIST");
  assert.equal(
    await readFile(join(out, "index.html"), "utf8"),
    await readFile(join(out, "gallery.css"), "utf8"),
  );
  const empty = await mkdtemp(join(temp, "already-empty-"));
  await assert.rejects(publish(stages[0], empty), { code: "EEXIST" });
  assert.deepEqual(await readdir(empty), []);
});
