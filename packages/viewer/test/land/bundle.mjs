// Makes bundles in memory for the new map: any number of files, any mix of ground.
import { createHash } from "node:crypto";

const BEFORE = 1624924800; // 2021-06-29T00:00:00Z
const HEAD = 1790000000;
// One origin commit per ground: clear (no mark, old), haze (no mark, recent), fog (agent-attributed).
const commits = { at: [BEFORE - 1, BEFORE, HEAD - 86400], class: [0, 0, 2] };
export const [CLEAR, HAZE, FOG] = [0, 1, 2];

/** Lines that look like code from afar: indented blocks with an empty line now and then. */
function shapeOf(lines, seed) {
  const bytes = Buffer.alloc(lines * 2);
  for (let i = 0; i < lines; i++) {
    const wave = Math.abs(Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453) % 1;
    if (wave < 0.12) continue;
    const first = 2 * (Math.floor(i / 3 + seed) % 4);
    bytes[2 * i] = first;
    bytes[2 * i + 1] = Math.min(255, first + 6 + Math.floor(wave * 62));
  }
  return bytes.toString("base64");
}

/**
 * `files` is a list of { path, lines, ground, flags }. `ground` is [clear, haze, fog] in lines, and
 * the rest of the file is haze. `options` go into the manifest, `land: false` leaves land.json out.
 */
export function landBundle(files, { name = "sample", options = {}, shallow = false } = {}) {
  const list = files.map((file) => {
    const [clear = 0, , fog = 0] = file.ground ?? [];
    return { flags: 0, ...file, ground: [clear, file.lines - clear - fog, fog] };
  });
  const column = (value) => list.map(value);
  const columns = {
    n: list.length,
    langs: ["TypeScript"],
    path: column((f) => f.path),
    bytes: column((f) => f.lines * 34),
    lines: column((f) => f.lines),
    lang: column(() => 0),
    flags: column((f) => f.flags),
    commits: column(() => 1),
    commits_agent: column((f) => (f.ground[2] ? 1 : 0)),
    added: column((f) => f.lines),
    added_agent: column((f) => f.ground[2]),
    added_automation: column(() => 0),
    deleted: column(() => 0),
    authors: column(() => 1),
    first_at: column(() => HEAD),
    last_at: column(() => HEAD),
  };
  const sum = (key) => columns[key].reduce((a, b) => a + b, 0);
  const totals = {
    files: list.length,
    binary_files: 0,
    lines: sum("lines"),
    commits: 3,
    commits_agent: 1,
    commits_automation: 0,
    merge_commits: 0,
    added: sum("added"),
    added_agent: sum("added_agent"),
    added_automation: 0,
    deleted: 0,
    by_signature: [],
  };
  const timeline = {
    bucket: "month",
    t: ["2026-09"],
    commits: [3],
    commits_agent: [1],
    added: [totals.added],
    added_agent: [totals.added_agent],
  };
  const land = {
    schema: "kenmap.land/0",
    before: BEFORE,
    commits,
    files: list.map((f, i) =>
      f.lines && !(f.flags & 15)
        ? {
            // The marked lines first: it doesn't matter where in the file they are.
            spans: [FOG, HAZE, CLEAR].flatMap((g) => (f.ground[g] ? [f.ground[g], g] : [])),
            ...(f.lines <= 20000 && { shape: shapeOf(f.lines, i) }),
          }
        : { spans: f.lines ? [f.lines, HAZE] : [] },
    ),
  };
  const surviving = {
    surviving_agent: column((f) => f.ground[2]),
    surviving_automation: column(() => 0),
  };
  const body = { "files.json": JSON.stringify(columns), "timeline.json": JSON.stringify(timeline) };
  const link = (href) => ({
    href,
    sha256: createHash("sha256").update(body[href]).digest("hex"),
  });
  const manifest = {
    schema: "kenmap.bundle/0",
    engine: { name: "kenmap", version: "0.0.1", signatures: "2026.11.1" },
    repo: {
      name,
      object_format: "sha1",
      shallow,
      submodules_skipped: 0,
      head: { ref: "main", sha: "0".repeat(40), committed_at: HEAD },
    },
    options: {
      diff: "myers",
      history: "all",
      renames: "M50",
      live_origins: true,
      land: true,
      ...options,
    },
    caveats: ["head_only"],
    totals,
    files: link("files.json"),
    timeline: link("timeline.json"),
  };
  if (manifest.options.land) body["land.json"] = JSON.stringify(land);
  if (manifest.options.live_origins) body["surviving.json"] = JSON.stringify(surviving);
  body["manifest.json"] = JSON.stringify(manifest);
  return body;
}

/** A repository with `count` files in nested folders, a few of them long. The same on every run. */
export function manyFiles(count) {
  const next = random(count);
  const tops = ["src", "tests", "docs", "tools", "packages", "site", "examples"];
  return Array.from({ length: count }, (_, i) => {
    const top = tops[Math.floor(next() ** 2 * tops.length)];
    const folder = `${top}/area${Math.floor(next() * 14)}/part${Math.floor(next() * 9)}`;
    const lines = Math.max(1, Math.round(Math.exp(1.6 + next() * 4.6)));
    const fog = next() < 0.5 ? Math.round(lines * next()) : 0;
    const clear = next() < 0.4 ? lines - fog : 0;
    const path = `${next() < 0.05 ? top : folder}/file${i}.${top === "docs" ? "md" : "ts"}`;
    return { path, lines, ground: [clear, 0, fog] };
  });
}

/** Random numbers that are the same on every run (mulberry32). */
export function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
