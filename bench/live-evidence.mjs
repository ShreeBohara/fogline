// Compare a visitor's live map, opened file and CLI report at the same commit.
// The loopback capability and source bytes stay in memory.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import { evidenceModel, fileEvidence } from "../packages/viewer/src/evidence.ts";

const [executable, corpusDir, foglineDir] = process.argv.slice(2);
if (!executable || !corpusDir || !foglineDir)
  throw Error("Usage: node bench/live-evidence.mjs BINARY CORPUS_DIRECTORY FOGLINE_REPOSITORY");
const binary = resolve(executable);
const pins = readFileSync("bench/corpus.toml", "utf8");
const cases = [
  ["fogline", "packages/viewer/src/App.tsx"],
  ["codegraph", "src/search/query-parser.ts"],
  ["django", "django/db/models/query.py"],
  ["graphify", "graphify/analyze.py"],
  ["codebaseqa", "apps/api/src/api/graphql/schema.py"],
];
const results = [];
for (const [name, path] of cases) {
  const repo = name === "fogline" ? resolve(foglineDir) : resolve(join(corpusDir, name));
  const sha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  if (name !== "fogline") assert(pins.includes(`${name} = "${sha}"`));
  const server = spawn(binary, ["open", repo, "--no-browser", "--json"], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  const closed = once(server, "close");
  const deadline = setTimeout(() => server.kill(), 180000);
  try {
    const next = await createInterface({ input: server.stdout })[Symbol.asyncIterator]().next();
    assert(!next.done, "server stopped before returning a local URL");
    const { url } = JSON.parse(next.value);
    assert.equal(new URL(url).hostname, "127.0.0.1");
    async function bundle(file) {
      const res = await fetch(new URL(`bundle/${file}.json`, url));
      assert.equal(res.status, 200);
      return res.json();
    }
    const [manifest, files, timeline] = await Promise.all(
      ["manifest", "files", "timeline"].map(bundle),
    );
    assert.equal(manifest.repo.head.sha, sha);
    assert.equal(timeline.evidence_model, evidenceModel);
    const id = files.path.indexOf(path);
    assert(id >= 0 && files.lines[id] > 0);
    const reader = await bundle(`source/${id}`);
    assert.equal(reader.head, sha);
    const start = performance.now();
    const who = JSON.parse(
      execFileSync(binary, ["who", path, "--repo", repo], { encoding: "utf8" }),
    );
    const seconds = (performance.now() - start) / 1000;
    assert.equal(who.head, sha);
    assert.equal(who.evidence_model, evidenceModel);
    const score = fileEvidence({ manifest, files, timeline }, files, id);
    assert.equal(who.baseline_score, score);
    if (!who.verified_lines) assert.equal(who.evidence_score, score);
    assert.deepEqual(
      reader.ranges.map((r) => [r.first, r.last, r.class, r.commit]),
      who.ranges.map((r) => [r.first_line, r.last_line, r.attribution.class, r.origin_commit]),
    );
    const linesByOrigin = {};
    for (const r of who.ranges)
      linesByOrigin[r.origin_class] =
        (linesByOrigin[r.origin_class] ?? 0) + r.last_line - r.first_line + 1;
    results.push({
      name,
      sha,
      path,
      lines: who.lines,
      lines_by_origin: linesByOrigin,
      score,
      who_seconds: Number(seconds.toFixed(3)),
    });
  } finally {
    clearTimeout(deadline);
    server.kill();
    await closed;
  }
}
console.log(JSON.stringify(results, null, 2));
