import { describe, expect, it } from "vitest";
import files from "../../../tests/contract/f1/files.json";
import manifest from "../../../tests/contract/f1/manifest.json";
import timeline from "../../../tests/contract/f1/timeline.json";
import modelCases from "../../../tests/evidence-v2.json";
import { type Bundle, isTimeline } from "./bundle/data";
import { calendarMonths } from "./calendar";
import {
  atMonth,
  evidence,
  evidenceModel,
  fileEvidence,
  playback,
  priorities,
  verifiedLineCount,
} from "./evidence";

const now = 1_800_000_000;
const base = { human_lines: 0, edit_at: null, review_at: null, months: [], top_commits: 0 };
describe("evidence at the scanned revision", () => {
  it("matches the Rust model for current records, legacy unsigned edits and verified spans", () => {
    expect(evidenceModel).toBe(modelCases.model);
    for (const c of modelCases.cases) {
      const value = evidence(
        { ...base, human_lines: c.human, edit_at: now, review_at: c.review },
        c.lines,
        modelCases.head,
        c.passed,
      );
      if (c.expected === null) expect(value, c.name).toBeNull();
      else expect(value, c.name).toBeCloseTo(c.expected, 12);
    }
  });
  it("counts the union of valid inclusive exercise ranges once", () => {
    const spans: [number, number][] = [
      [2, 3],
      [3, 4],
      [9, 9],
      [2, 3],
      [0, 2],
      [9, 12],
      [6, 5],
    ];
    expect(
      verifiedLineCount(
        spans.map(([first, last]) => ({ first, last })),
        10,
      ),
    ).toBe(4);
  });
  it("accepts earlier maps and rejects overlapping or invalid explicit line counts", () => {
    const current = { ...files, n: 1, lines: [4], commits: [1] };
    const valid = (region: unknown) => isTimeline({ ...timeline, regions: [region] }, current);
    expect(valid(base)).toBe(true);
    expect(valid({ ...base, human_lines: 2, agent_lines: 2 })).toBe(true);
    for (const bad of [3, -1, null, "1", 0.5]) {
      expect(valid({ ...base, human_lines: 2, agent_lines: bad })).toBe(false);
    }
  });
  it("distinguishes a known history with no qualifying signal from an unavailable score", () => {
    const current = {
      ...files,
      n: 1,
      path: ["a"],
      flags: [0],
      commits: [1],
      lines: [4],
      added: [4],
      added_agent: [0],
      added_automation: [0],
    };
    const data: Bundle = {
      files: current,
      manifest: { ...manifest, schema: "fogline.bundle/0" },
      timeline: { ...timeline, regions: [base] },
    };
    expect(fileEvidence(data, current, 0)).toBe(0);
    expect(fileEvidence(data, { ...current, commits: [0] }, 0)).toBeNull();
    expect(fileEvidence(data, { ...current, lines: [0] }, 0)).toBeNull();
    expect(fileEvidence(data, { ...current, lines: [-1] }, 0)).toBeNull();
    expect(fileEvidence({ ...data, timeline }, current, 0)).toBeNull();
    const disabled = { ...data.manifest, options: { ...data.manifest.options, history: "none" } };
    expect(fileEvidence({ ...data, manifest: disabled }, current, 0)).toBeNull();
    expect(priorities(data, { ...current, commits: [0] }, new Uint32Array(1)).order).toEqual([]);
  });
  it("shows empty calendar months with the previous cumulative evidence", () => {
    const c = calendarMonths({ t: ["2026-01", "2026-02", "2026-08"], commits: [4, 2, 1] });
    expect(c.dates).toHaveLength(8);
    expect(c.dates[6]).toBe("2026-07");
    expect(c.commits).toEqual([4, 2, 0, 0, 0, 0, 0, 1]);
    expect(c.buckets).toEqual([0, 1, 1, 1, 1, 1, 1, 2]);
    expect(calendarMonths({ t: ["1900-01", "2026-01"], commits: [1, 1] }).sparse).toBe(true);
  });
  it("seeks either direction over observed file changes without leaking later months", () => {
    const sums = playback([{ ...base, months: [1, 10, 0, 3, 5, 5] }])?.[0];
    expect(atMonth(sums, 3)).toBeCloseTo(1 / 3);
    expect(atMonth(sums, 2)).toBe(0);
    expect(atMonth(sums, 0)).toBeNull();
  });
});
