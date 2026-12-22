import {
  type FileColumns as Files,
  type Manifest,
  SUPPORTED_SCHEMA,
  type Timeline,
} from "./generated";

export type { FileColumns as Files, Manifest, Timeline } from "./generated";

const numberColumns = [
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
] as const;
export interface SurvivingColumns {
  surviving_agent: number[];
  surviving_automation: number[];
}

export interface Bundle {
  manifest: Manifest;
  files: Files;
  timeline: Timeline;
}
const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const strings = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((s) => typeof s === "string");
const integer = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x);
const count = (x: unknown) => integer(x) && x >= 0;
function link(x: unknown, filename: string) {
  return (
    record(x) &&
    x.href === filename &&
    typeof x.sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(x.sha256)
  );
}

export function isManifest(x: unknown): x is Manifest {
  return (
    record(x) &&
    x.schema === SUPPORTED_SCHEMA &&
    record(x.engine) &&
    typeof x.engine.name === "string" &&
    typeof x.engine.version === "string" &&
    typeof x.engine.signatures === "string" &&
    record(x.repo) &&
    typeof x.repo.object_format === "string" &&
    typeof x.repo.shallow === "boolean" &&
    count(x.repo.submodules_skipped) &&
    typeof x.repo.name === "string" &&
    record(x.repo.head) &&
    typeof x.repo.head.sha === "string" &&
    integer(x.repo.head.committed_at) &&
    (x.repo.head.ref === null || typeof x.repo.head.ref === "string") &&
    record(x.options) &&
    typeof x.options.diff === "string" &&
    typeof x.options.renames === "string" &&
    (x.options.history === "all" || x.options.history === "none") &&
    (x.options.live_origins === undefined || typeof x.options.live_origins === "boolean") &&
    (x.options.source === undefined || typeof x.options.source === "boolean") &&
    (x.options.structure === undefined || typeof x.options.structure === "boolean") &&
    record(x.totals) &&
    [
      "added",
      "added_agent",
      "added_automation",
      "binary_files",
      "commits_automation",
      "deleted",
      "merge_commits",
    ].every((k) => count((x.totals as Record<string, unknown>)[k])) &&
    Array.isArray(x.totals.by_signature) &&
    x.totals.by_signature.every(
      (s) => record(s) && typeof s.id === "string" && count(s.commits) && count(s.added),
    ) &&
    count(x.totals.files) &&
    count(x.totals.lines) &&
    count(x.totals.commits) &&
    count(x.totals.commits_agent) &&
    strings(x.caveats) &&
    link(x.files, "files.json") &&
    link(x.timeline, "timeline.json")
  );
}
export function isFiles(x: unknown, n: number): x is Files {
  if (!record(x) || x.n !== n || !strings(x.langs) || !strings(x.path) || x.path.length !== n)
    return false;
  for (const key of numberColumns) {
    const col = x[key];
    if (!Array.isArray(col) || col.length !== n || !col.every(integer)) return false;
    if (key === "first_at" || key === "last_at") continue;
    const min = key === "lines" || key === "lang" ? -1 : 0;
    if (col.some((v) => v < min)) return false;
    if (key === "lang" && col.some((v) => v >= (x.langs as string[]).length)) return false;
  }
  return (
    (x.surviving_agent === undefined && x.surviving_automation === undefined) ||
    isSurvivingColumns(x, x.lines as number[])
  );
}

export function isSurvivingColumns(x: unknown, lines: number[]): x is SurvivingColumns {
  if (!record(x)) return false;
  const agent = x.surviving_agent;
  const automation = x.surviving_automation;
  const n = lines.length;
  if (
    !Array.isArray(agent) ||
    !Array.isArray(automation) ||
    agent.length !== n ||
    automation.length !== n
  )
    return false;
  for (let i = 0; i < n; i++) {
    const a = agent[i];
    const b = automation[i];
    if (!count(a) || !count(b) || a + b > Math.max(0, lines[i] ?? 0)) return false;
  }
  return true;
}
export function isTimeline(x: unknown, files?: Files): x is Timeline {
  if (!record(x) || x.bucket !== "month" || !strings(x.t)) return false;
  for (const key of ["commits", "commits_agent", "added", "added_agent"]) {
    const col = x[key];
    if (!Array.isArray(col) || col.length !== x.t.length || !col.every(count)) return false;
  }
  if (x.evidence_model !== undefined && typeof x.evidence_model !== "string") return false;
  if (x.regions !== undefined) {
    if (!files || !Array.isArray(x.regions) || x.regions.length !== files.n) return false;
    const months = x.t.length;
    for (const [i, r] of x.regions.entries()) {
      if (
        !record(r) ||
        (r.score !== undefined &&
          (typeof r.score !== "number" ||
            !Number.isFinite(r.score) ||
            r.score < 0 ||
            r.score > 1)) ||
        !count(r.human_lines) ||
        (r.agent_lines !== undefined && !count(r.agent_lines)) ||
        Number(r.human_lines) + Number(r.agent_lines ?? 0) > Math.max(0, files.lines[i] ?? 0) ||
        !count(r.top_commits) ||
        Number(r.top_commits) > (files.commits[i] ?? 0) ||
        !(r.edit_at === null || integer(r.edit_at)) ||
        !(r.review_at === null || integer(r.review_at)) ||
        !Array.isArray(r.months) ||
        r.months.length % 3
      )
        return false;
      let previous = -1;
      for (let j = 0; j < r.months.length; j += 3) {
        const [m, added, agent] = [r.months[j], r.months[j + 1], r.months[j + 2]];
        if (
          !count(m) ||
          m <= previous ||
          m >= months ||
          !count(added) ||
          !count(agent) ||
          agent > added
        )
          return false;
        previous = m;
      }
    }
  }
  return true;
}
