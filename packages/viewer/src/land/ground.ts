import type { Files } from "../bundle/data";
import type { Land } from "./data";

/**
 * What the ground shows. Every line of code has exactly one of the first three.
 * Sun lies on top of them: a passed exercise that covers the line (not drawn yet).
 */
export const CLEAR = 0;
export const HAZE = 1;
export const FOG = 2;
export type Ground = typeof CLEAR | typeof HAZE | typeof FOG;

/** The rule for one line, from the class and the date of the commit it comes from. */
export function groundOf(commitClass: number, at: number, before: number): Ground {
  if (commitClass === 2) return FOG;
  // 0 means that git couldn't read the date. It isn't a day in 1970.
  if (commitClass <= 1 && at !== 0 && at < before) return CLEAR;
  // Changed since then, an unreadable date, or a commit behind a shallow clone's edge.
  return HAZE;
}

/** Lines per ground, for one file or for the whole repository. */
export type Tally = [clear: number, haze: number, fog: number];

export interface GroundFacts {
  /**
   * lines: `land.json` gave the origin of every line.
   * counts: only the older totals per file are there, without dates.
   * none: nothing is known about origins.
   */
  source: "lines" | "counts" | "none";
  /** The bundle should know the dates of the lines, but `land.json` could not be read. */
  datesLost?: boolean;
  /** One per file, in the order of files.json. */
  files: Tally[];
  /** Over the files the map draws. */
  total: Tally;
}

/** The files the map draws: text, without generated (2) and vendored (4) files, binaries (1) and links (8). */
export function isDrawn(files: Files, i: number): boolean {
  return (files.lines[i] ?? 0) > 0 && ((files.flags[i] ?? 0) & 15) === 0;
}

/** Facts from `land.json`. */
export function factsFromLand(files: Files, land: Land): GroundFacts {
  const { at, class: classes } = land.commits;
  const ofCommit = at.map((time, i) => groundOf(classes[i] ?? 3, time, land.before));
  const tallies = land.files.map((file): Tally => {
    const tally: Tally = [0, 0, 0];
    const spans = file?.spans ?? [];
    for (let k = 0; k < spans.length; k += 2) {
      tally[ofCommit[spans[k + 1] ?? 0] ?? HAZE] += spans[k] ?? 0;
    }
    return tally;
  });
  return { source: "lines", files: tallies, total: sum(files, tallies) };
}

/** Facts for bundles without `land.json`: agent-attributed lines are fog, the rest is haze. */
export function factsFromCounts(files: Files): GroundFacts {
  const agent = files.surviving_agent;
  const tallies = files.lines.map((lines, i): Tally => {
    const all = Math.max(0, lines);
    const fog = Math.min(all, agent?.[i] ?? 0);
    return [0, all - fog, fog];
  });
  return { source: agent ? "counts" : "none", files: tallies, total: sum(files, tallies) };
}

function sum(files: Files, tallies: Tally[]): Tally {
  const total: Tally = [0, 0, 0];
  tallies.forEach((tally, i) => {
    if (!isDrawn(files, i)) return;
    for (const ground of [CLEAR, HAZE, FOG] as const) total[ground] += tally[ground];
  });
  return total;
}
