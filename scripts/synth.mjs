// Renderer fixtures for spec §9. Each non-merge commit touches one file, so
// the per-file history, monthly buckets and manifest can all be reconciled.
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const usage = "cargo xtask synth --files 5000|50000|200000 --seed <uint32> --out <new directory>";
const sizes = [5000, 50000, 200000];
const districts = ["engine", "services", "client", "tools", "packages", "検証", "café", "البيانات"];
const topics = ["query", "index", "storage", "geometry", "network", "search", "events"];
const names = [
  "adapter",
  "registry",
  "decoder",
  "index",
  "組み立て",
  "مسار",
  "compatibility-for-previous-protocol-versions",
];
const langs = ["Python", "Rust", "TypeScript"];
const extensions = ["py", "rs", "ts"];
const columns = [
  "path",
  "bytes",
  "lines",
  "lang",
  "flags",
  "commits",
  "commits_agent",
  "added",
  "added_agent",
  "added_automation",
  "deleted",
  "authors",
  "first_at",
  "last_at",
];

// Numerical Recipes' 32-bit LCG. Math.imul fixes the width on all platforms.
function seeded(seed) {
  let state = seed;
  return (limit) => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * limit);
  };
}

function bundle(n, seed) {
  const draw = seeded(seed);
  const files = { n, langs };
  for (const key of columns) files[key] = [];
  const months = Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(2024, i, 1)));
  const timeline = { bucket: "month", t: months.map((date) => date.toISOString().slice(0, 7)) };
  for (const key of ["commits", "commits_agent", "added", "added_agent"])
    timeline[key] = months.map(() => 0);

  // One unmarked merge introduces the imported tree, which has positive
  // area but no attribution denominator. Merges carry no file statistics.
  const totals = {
    files: n,
    binary_files: 0,
    lines: 0,
    commits: 1,
    merge_commits: 1,
    commits_agent: 0,
    commits_automation: 0,
    added: 0,
    added_agent: 0,
    added_automation: 0,
    deleted: 0,
    by_signature: [],
  };
  timeline.commits[23]++;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const imported = i % 31 === 0;
    const binary = i % 113 === 1;
    const generated = i % 71 === 2;
    const district = districts[Math.min(draw(districts.length), draw(districts.length))];
    const topic = topics[draw(topics.length)];
    const group = draw(Math.ceil(n / 700));
    const lang = binary ? -1 : draw(langs.length);
    const name = names[draw(names.length)];
    const path = `${imported ? "imports" : district}/${topic}/module-${group}/${generated ? "generated/" : ""}${name}-${i}.${binary ? "png" : extensions[lang]}`;
    // Most files are small, with a few large cells that can carry labels.
    const lines = binary ? -1 : 1 + Math.floor(30000 / (1 + draw(100)) ** 2) + draw(60);
    const row = {
      path,
      bytes: binary ? 2048 + draw(100000) : lines * (8 + draw(90)),
      lines,
      lang,
      flags: Number(binary) | (Number(generated) << 1),
      commits: 0,
      commits_agent: 0,
      added: 0,
      added_agent: 0,
      added_automation: 0,
      deleted: 0,
      authors: 0,
      first_at: 0,
      last_at: 0,
    };
    rows.push(row);
    totals.binary_files += Number(binary);
    totals.lines += Math.max(0, lines);
    if (imported) continue;
    // The first commit introduces the file. Later edits replace some lines.
    const edits = 1 + Math.floor(80 / (1 + draw(24)) ** 2);
    let month = draw(24);
    for (let edit = 0; edit < edits; edit++) {
      if (edit > 0) month = Math.min(23, month + draw(3));
      const at = months[month].getTime() / 1000 + edit;
      if (edit === 0) row.first_at = at;
      row.last_at = at;
      const added = binary ? 0 : edit === 0 ? lines : 1 + draw(Math.min(100, lines));
      const deleted = edit === 0 ? 0 : added;
      const mark = draw(100);
      const agent = mark < 15 + (group % 7) * 9;
      const bot = mark >= 96;
      row.commits++;
      totals.commits++;
      timeline.commits[month]++;
      row.added += added;
      totals.added += added;
      timeline.added[month] += added;
      row.deleted += deleted;
      totals.deleted += deleted;
      if (agent) {
        row.commits_agent++;
        totals.commits_agent++;
        timeline.commits_agent[month]++;
        row.added_agent += added;
        totals.added_agent += added;
        timeline.added_agent[month] += added;
      } else if (bot) {
        totals.commits_automation++;
        row.added_automation += added;
        totals.added_automation += added;
      }
    }
    row.authors = 1 + draw(Math.min(8, edits));
  }
  totals.by_signature = [
    { id: "codex", commits: totals.commits_agent, added: totals.added_agent },
    { id: "bot", commits: totals.commits_automation, added: totals.added_automation },
  ];
  // All names here are in the Unicode BMP, where UTF-16 and UTF-8 sort
  // identically. Avoid localeCompare: locale data varies between hosts.
  rows.sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
  for (const row of rows) for (const key of columns) files[key].push(row[key]);
  const filesJson = json(files);
  const timelineJson = json(timeline);
  const name = `synthetic-${n}-seed-${seed}`;
  const manifest = {
    schema: "fogline.bundle/0",
    engine: { name: "fogline-synth", version: "1", signatures: "2026.11.1" },
    repo: {
      name,
      head: {
        sha: digest("sha1", filesJson),
        ref: "main",
        committed_at: Date.UTC(2025, 11, 31) / 1000,
      },
      object_format: "sha1",
      shallow: false,
      submodules_skipped: 0,
    },
    options: { history: "all", diff: "myers", renames: "M50" },
    totals,
    caveats: [
      "head_only",
      "commit_level_attribution",
      "signatures_undercount",
      "added_not_surviving",
      "merges_have_no_stats",
      "renames_by_similarity",
    ],
    files: { href: "files.json", sha256: digest("sha256", filesJson) },
    timeline: { href: "timeline.json", sha256: digest("sha256", timelineJson) },
  };
  // A generated scene has no scan host, git processes or measured timings.
  const run = {
    started_at: 0,
    host: { os: "synthetic", arch: "synthetic", cores: 0 },
    git: "synthetic",
    jobs: 0,
    processes: 0,
    timings_ms: { discover: 0, files: 0, history: 0, bundle: 0, total: 0 },
  };
  return {
    "files.json": filesJson,
    "timeline.json": timelineJson,
    "run.json": json(run),
    "manifest.json": json(manifest),
  };
}

function digest(algorithm, bytes) {
  return createHash(algorithm).update(bytes).digest("hex");
}

function json(value) {
  return `${JSON.stringify(value)}\n`;
}

try {
  const { values } = parseArgs({
    options: { files: { type: "string" }, seed: { type: "string" }, out: { type: "string" } },
  });
  const count = Number(values.files);
  const seed = Number(values.seed);
  if (
    !sizes.includes(count) ||
    !/^\d+$/.test(values.seed) ||
    !Number.isInteger(seed) ||
    seed > 0xffffffff ||
    !values.out
  )
    throw new Error(usage);
  const out = resolve(values.out);
  const result = bundle(count, seed);
  mkdirSync(dirname(out), { recursive: true });
  mkdirSync(out);
  for (const [filename, bytes] of Object.entries(result))
    writeFileSync(join(out, filename), bytes, { flag: "wx" });
  console.log(`Generated ${count} files (seed ${seed}) in ${out}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
