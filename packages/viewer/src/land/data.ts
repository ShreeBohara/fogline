import type { Files } from "../bundle/data";

/** `land.json`: where every line comes from, and how wide it is. Written by the engine. */
export interface Land {
  schema: "kenmap.land/0";
  /** 2021-06-29T00:00:00Z, the day the preview of GitHub Copilot came out, in seconds since 1970. */
  before: number;
  /**
   * Where lines come from, oldest first. Commits of the same day and class share one entry, so the
   * border between two commits is not in here.
   */
  commits: {
    /** Start of the UTC day of the committer date, in seconds since 1970. 0: git can't read it. */
    at: number[];
    /** 0 no mark, 1 bot, 2 agent-attributed, 3 unknown (behind a shallow clone's edge). */
    class: number[];
  };
  /** One entry per file, in the order of files.json. null: nothing to draw. */
  files: Array<null | {
    /** Pairs: how many lines, index into commits. */
    spans: number[];
    /** Base64, two bytes per line: first column with text, column after the last one. */
    shape?: string;
  }>;
}

const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const count = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;

/** Checks everything the drawing relies on, so that a damaged file ends in a message, not in a wrong picture. */
export function isLand(x: unknown, lines: number[]): x is Land {
  if (!record(x) || x.schema !== "kenmap.land/0" || !Number.isSafeInteger(x.before)) return false;
  const commits = x.commits;
  if (!record(commits) || !Array.isArray(commits.at) || !Array.isArray(commits.class)) return false;
  const known = commits.at.length;
  if (commits.class.length !== known || !commits.at.every(Number.isSafeInteger)) return false;
  if (!commits.class.every((c) => count(c) && c <= 3)) return false;
  if (!Array.isArray(x.files) || x.files.length !== lines.length) return false;
  return x.files.every((file: unknown, i) => {
    if (file === null) return true;
    if (!record(file) || !Array.isArray(file.spans) || file.spans.length % 2) return false;
    let sum = 0;
    for (let k = 0; k < file.spans.length; k += 2) {
      const [size, commit] = [file.spans[k], file.spans[k + 1]];
      if (!count(size) || !count(commit) || commit >= known) return false;
      sum += size;
    }
    if (sum !== Math.max(0, lines[i] ?? 0)) return false;
    // Four characters of base64 hold three bytes.
    return (
      file.shape === undefined ||
      (typeof file.shape === "string" && file.shape.length === 4 * Math.ceil((2 * sum) / 3))
    );
  });
}

/** Whether the manifest announces `land.json`. Older bundles have none. */
export function offersLand(options: object): boolean {
  return "land" in options && options.land === true;
}

export async function loadLand(bundleUrl: URL, files: Files, signal: AbortSignal): Promise<Land> {
  const response = await fetch(new URL("land.json", bundleUrl), { signal, redirect: "error" });
  if (!response.ok) throw Error(`The server answered ${response.status} for land.json.`);
  const body: unknown = await response.json();
  if (!isLand(body, files.lines)) throw Error("land.json has invalid values.");
  return body;
}
