// Exercise the same CLI that xtask launches, then check the published bytes.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./synth.mjs", import.meta.url));
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

for (const size of [5000, 50000, 200000]) {
  test(`${size} files have reproducible bytes and consistent history`, (t) => {
    const root = mkdtempSync(join(tmpdir(), "fogline-synth-test-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    function generate(dir, seed) {
      execFileSync(process.execPath, [
        script,
        "--files",
        String(size),
        "--seed",
        seed,
        "--out",
        join(root, dir),
      ]);
      return (file) => readFileSync(join(root, dir, file));
    }
    const first = generate("first", "42");
    const second = generate("repeat", "42");
    const varied = generate("alternate", "43");
    for (const file of ["files", "timeline", "manifest", "run"]) {
      assert(first(`${file}.json`).equals(second(`${file}.json`)));
    }
    assert(!first("files.json").equals(varied("files.json")));
    const manifest = JSON.parse(first("manifest.json"));
    for (const link of [manifest.files, manifest.timeline]) {
      assert.equal(createHash("sha256").update(first(link.href)).digest("hex"), link.sha256);
    }
    const files = JSON.parse(first(manifest.files.href));
    const timeline = JSON.parse(first(manifest.timeline.href));
    assert.equal(files.n, size);
    assert.equal(manifest.totals.files, size);
    for (const [key, col] of Object.entries(files)) {
      if (key !== "n" && key !== "langs") assert.equal(col.length, size, key);
    }
    let prev = Buffer.alloc(0);
    let lines = 0;
    let binary = 0;
    let noData = 0;
    for (let i = 0; i < size; i++) {
      const path = Buffer.from(files.path[i]);
      assert(Buffer.compare(prev, path) < 0);
      prev = path;
      assert(files.lang[i] >= -1 && files.lang[i] < files.langs.length);
      assert.equal(files.lines[i] === -1, Boolean(files.flags[i] & 1));
      if (files.lines[i] === -1) binary++;
      else lines += files.lines[i];
      assert(files.added_agent[i] + files.added_automation[i] <= files.added[i]);
      assert(files.commits_agent[i] <= files.commits[i]);
      assert(files.authors[i] <= files.commits[i]);
      if (files.commits[i] === 0) {
        assert.equal(files.added[i] + files.deleted[i] + files.first_at[i] + files.last_at[i], 0);
        if (files.lines[i] > 0 && !(files.flags[i] & 2)) noData++;
      } else {
        assert.equal(files.added[i] - files.deleted[i], Math.max(files.lines[i], 0));
        assert(files.first_at[i] > 0 && files.first_at[i] <= files.last_at[i]);
        assert(files.last_at[i] <= manifest.repo.head.committed_at);
      }
    }
    assert(noData > 0);
    assert.equal(binary, manifest.totals.binary_files);
    assert.equal(lines, manifest.totals.lines);
    assert.equal(sum(files.commits) + manifest.totals.merge_commits, manifest.totals.commits);
    for (const key of ["commits_agent", "added", "added_agent", "added_automation", "deleted"]) {
      assert.equal(sum(files[key]), manifest.totals[key], key);
    }
    for (const key of ["commits", "commits_agent", "added", "added_agent"]) {
      assert.equal(timeline[key].length, timeline.t.length);
      assert.equal(sum(timeline[key]), manifest.totals[key], key);
    }
  });
}
