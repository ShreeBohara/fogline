// Run from the repository root. Both imports are the modules shipped in the viewer.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { evidenceDefaults, priorities } from "../packages/viewer/src/evidence.ts";
import { readStructure } from "../packages/viewer/src/structure.ts";

const binary = resolve(process.argv[2] ?? "target/release/fogline");
const corpus = resolve(process.argv[3] ?? "bench/repos");
const pins = [...readFileSync("bench/corpus.toml", "utf8").matchAll(/^(\w+) = "([a-f0-9]{40})"/gm)];
assert.equal(pins.length, 4);
const repos = pins.map(([, name, sha]) => ({ name, sha, repo: join(corpus, name) }));
if (process.argv[4]) {
  const repo = resolve(process.argv[4]);
  const sha = execFileSync("git", ["-C", repo, "rev-parse", "HEAD"], { encoding: "ascii" }).trim();
  repos.push({ name: "fogline", repo, sha });
}
const trials = [
  ["human", 0.35],
  ["human", 0.75],
  ["review", 0.15],
  ["review", 0.55],
  ["halfLifeDays", 180],
  ["halfLifeDays", 730],
];

function loadExport(dir, repo, sha, history) {
  execFileSync(binary, ["export", repo, "--history", history, "--out", dir], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  const read = (name) => readFileSync(join(dir, "bundle", name));
  const manifest = JSON.parse(read("manifest.json"));
  assert.equal(manifest.repo.head.sha, sha);
  assert.equal(manifest.repo.shallow, false);
  assert.equal(manifest.options.history, history);
  function linked(link) {
    const bytes = read(link.href);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), link.sha256);
    return JSON.parse(bytes);
  }
  const files = linked(manifest.files);
  const timeline = linked(manifest.timeline);
  const { counts } = readStructure(JSON.parse(read("structure.json")), sha, files.lines);
  return { data: { files, manifest, timeline }, counts };
}

// Exact equal scores share the mean of the positions they occupy. IDs are
// private, local array indices and disappear after computing each statistic.
function midranks(order, risk) {
  const ranks = new Map();
  for (let start = 0; start < order.length; ) {
    let end = start + 1;
    while (end < order.length && risk[order[start]] === risk[order[end]]) end++;
    for (let i = start; i < end; i++) ranks.set(order[i], (start + end - 1) / 2);
    start = end;
  }
  return ranks;
}

function rankCorrelation(a, b) {
  assert.equal(a.size, b.size);
  const mean = (a.size - 1) / 2;
  let cross = 0,
    aa = 0,
    bb = 0;
  for (const [id, rank] of a) {
    assert(b.has(id));
    const x = rank - mean;
    const y = b.get(id) - mean;
    cross += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa && bb ? cross / Math.sqrt(aa * bb) : null;
}

const order = [0, 1, 2, 3];
const tied = midranks(order, [3, 2, 2, 1]);
assert.deepEqual([...tied.values()], [0, 1.5, 1.5, 3]);
assert(Math.abs(rankCorrelation(tied, midranks(order, [3, 2, 1, 1])) - 5 / 6) < 1e-12);
assert.equal(rankCorrelation(tied, midranks(order, [1, 1, 1, 1])), null);

function overlap(first, second, k) {
  const ids = new Set(first.slice(0, k));
  return second.slice(0, k).filter((i) => ids.has(i)).length;
}

const repositories = [];
const dir = mkdtempSync(join(tmpdir(), "fogline-evidence-"));
try {
  for (const { name, sha, repo } of repos) {
    const { data, counts } = loadExport(join(dir, name), repo, sha, "all");
    const { files, timeline } = data;
    assert(files.surviving_agent && files.surviving_automation, "requires final surviving counts");
    assert.equal(timeline.regions?.length, files.n);
    const baseline = priorities(data, files, counts);
    const without = loadExport(join(dir, `${name}-none`), repo, sha, "none");
    assert.deepEqual(files.path, without.data.files.path);
    const off = priorities(without.data, without.data.files, without.counts);
    assert(off.fog.every((score) => score === null));
    assert.equal(off.order.length, 0);
    const rows = timeline.regions;
    const legacy = {
      ...data,
      timeline: {
        ...timeline,
        evidence_model: undefined,
        regions: rows.map(({ score, ...row }) => row),
      },
    };
    const old = priorities(legacy, files, counts);
    for (let i = 0; i < files.n; i++) {
      const [a, b] = [old.fog[i], baseline.fog[i]];
      assert(
        a === b || (a !== null && b !== null && Math.abs(a - b) < 1e-12),
        "Rust and legacy viewer disagree",
      );
      if (!rows[i].human_lines && !rows[i].review_at)
        assert(!a, "unsigned edits received evidence credit");
    }
    const observed = baseline.fog
      .map((score, i) => (score === null ? null : i))
      .filter((i) => i !== null);
    const positive = baseline.fog.filter((s) => s !== null && s > 0).sort((a, b) => a - b);
    const middle = Math.floor(positive.length / 2);
    const median =
      positive.length % 2 ? positive[middle] : (positive[middle - 1] + positive[middle]) / 2;
    for (const i of observed) {
      assert(baseline.fog[i] >= 0 && baseline.fog[i] <= 1);
      assert(Number.isFinite(baseline.risk[i]) && baseline.risk[i] >= 0);
    }
    const ranks = midranks(baseline.order, baseline.risk);
    const sensitivity = trials.map(([parameter, value]) => {
      const variant = priorities(data, files, counts, undefined, {
        ...evidenceDefaults,
        [parameter]: value,
      });
      const rho = rankCorrelation(ranks, midranks(variant.order, variant.risk));
      return {
        parameter,
        value,
        rho: rho === null ? null : Number(rho.toFixed(6)),
        top4: overlap(baseline.order, variant.order, 4),
        top10: overlap(baseline.order, variant.order, 10),
      };
    });
    repositories.push({
      name,
      sha,
      files: files.n,
      signed_commits: data.manifest.totals.commits_agent,
      agent_attributed_surviving_lines: files.surviving_agent.reduce((sum, n) => sum + n, 0),
      scored: observed.length,
      median_positive: positive.length ? Number(median.toFixed(6)) : null,
      max_positive: positive.length ? Number(positive.at(-1).toFixed(6)) : null,
      zero: observed.filter((i) => baseline.fog[i] === 0).length,
      positive_without_human_record: observed.filter(
        (i) => baseline.fog[i] > 0 && rows[i].human_lines === 0,
      ).length,
      recorded_human_lines: rows.reduce((sum, row) => sum + row.human_lines, 0),
      recorded_agent_lines: rows.reduce((sum, row) => sum + (row.agent_lines ?? 0), 0),
      with_edit_date: observed.filter((i) => rows[i].edit_at !== null).length,
      dated_edits_without_unsigned_survivors: observed.filter(
        (i) =>
          rows[i].edit_at !== null &&
          files.surviving_agent[i] + files.surviving_automation[i] === files.lines[i],
      ).length,
      with_review_date: observed.filter((i) => rows[i].review_at !== null).length,
      ranked: baseline.order.length,
      distinct_priorities: new Set(baseline.order.map((i) => baseline.risk[i])).size,
      unavailable_with_history_off: off.fog.length,
      sensitivity,
    });
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify({ defaults: evidenceDefaults, repositories }, null, 2));
