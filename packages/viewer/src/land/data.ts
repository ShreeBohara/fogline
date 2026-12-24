import type { Files } from "../bundle/data";
import { isDrawn } from "./ground";

/**
 * `land.json` once it is read: where every line comes from, and how wide it is. The engine writes it.
 * In the file itself `widths` is called `shape` and is text (base64).
 */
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
  /** One entry per file, in the order of files.json. null: the map doesn't draw this file. */
  files: Array<null | {
    /** Pairs: how many lines, index into commits. */
    spans: number[];
    /** Two bytes per line: first column with text, column after the last one. */
    widths?: Uint8Array;
  }>;
}

const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const count = (x: unknown): x is number => Number.isSafeInteger(x) && (x as number) >= 0;

/**
 * Turns the contents of `land.json` into a Land. It checks everything the drawing relies on and
 * throws if something can't be right, so that a damaged file ends in a message, not in a wrong picture.
 */
export function readLand(x: unknown, files: Files): Land {
  const refuse = (what: string) => Error(`land.json has invalid values: ${what}.`);
  if (!record(x) || x.schema !== "kenmap.land/0" || !Number.isSafeInteger(x.before))
    throw refuse("schema");
  const commits = x.commits;
  if (
    !record(commits) ||
    !Array.isArray(commits.at) ||
    !Array.isArray(commits.class) ||
    commits.class.length !== commits.at.length ||
    !commits.at.every(Number.isSafeInteger) ||
    !commits.class.every((c) => count(c) && c <= 3)
  )
    throw refuse("commits");
  const known = commits.at.length;
  if (!Array.isArray(x.files) || x.files.length !== files.n) throw refuse("files");
  const read = x.files.map((file: unknown, i): Land["files"][number] => {
    if (file === null) {
      if (isDrawn(files, i)) throw refuse("nothing about a file that the map draws");
      return null;
    }
    if (!record(file) || !Array.isArray(file.spans) || file.spans.length % 2) throw refuse("spans");
    let sum = 0;
    for (let k = 0; k < file.spans.length; k += 2) {
      const [size, commit] = [file.spans[k], file.spans[k + 1]];
      if (!count(size) || !count(commit) || commit >= known) throw refuse("spans");
      sum += size;
    }
    if (sum !== Math.max(0, files.lines[i] ?? 0)) throw refuse("number of lines");
    if (file.shape === undefined) return { spans: file.spans };
    if (typeof file.shape !== "string") throw refuse("shape");
    const widths = decode(file.shape);
    if (widths.length !== 2 * sum) throw refuse("shape");
    return { spans: file.spans, widths };
  });
  return { ...(x as unknown as Land), files: read };
}

/** Base64 into bytes. Throws if there is a letter that doesn't belong there. */
function decode(base64: string): Uint8Array {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

/** Whether the manifest announces `land.json`. Older bundles have none. */
export function offersLand(options: object): boolean {
  return "land" in options && options.land === true;
}

export async function loadLand(bundleUrl: URL, files: Files, signal: AbortSignal): Promise<Land> {
  const response = await fetch(new URL("land.json", bundleUrl), { signal, redirect: "error" });
  if (!response.ok) throw Error(`The server answered ${response.status} for land.json.`);
  return readLand(await response.json(), files);
}
