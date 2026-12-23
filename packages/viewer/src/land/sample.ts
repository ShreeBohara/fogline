import type { Files } from "../bundle/data";
import type { Land } from "./data";
import { type Parcel, plant } from "./parcels";

/** Small made-up repositories for the unit tests in this folder. */
export function filesOf(
  list: ReadonlyArray<{ path: string; lines: number; flags?: number; agent?: number }>,
): Files {
  const zeros = list.map(() => 0);
  return {
    n: list.length,
    langs: ["TypeScript"],
    path: list.map((f) => f.path),
    bytes: list.map((f) => f.lines * 34),
    lines: list.map((f) => f.lines),
    lang: zeros,
    flags: list.map((f) => f.flags ?? 0),
    commits: zeros,
    commits_agent: zeros,
    added: list.map((f) => f.lines),
    added_agent: list.map((f) => f.lines * (f.agent ?? 0)),
    added_automation: zeros,
    deleted: zeros,
    authors: zeros,
    first_at: zeros,
    last_at: zeros,
  };
}

/** 2021-06-29T00:00:00Z, the day the preview of GitHub Copilot came out. */
export const BEFORE = 1624924800;

/** Commits 0 to 4: old, old bot, recent, agent-attributed, and behind a shallow clone's edge. */
export function landOf(files: Land["files"]): Land {
  return {
    schema: "kenmap.land/0",
    before: BEFORE,
    commits: {
      at: [BEFORE - 1, BEFORE - 1, BEFORE, BEFORE + 9, BEFORE - 1],
      class: [0, 1, 0, 2, 3],
    },
    files,
  };
}

/** Many files of very different lengths in nested folders. The same on every run. */
export function forest(count: number): Files {
  return filesOf(
    Array.from({ length: count }, (_, i) => ({
      path: `${["src", "tests", "docs"][i % 3]}/area${(i * 7) % 11}/file${i}.ts`,
      lines: 1 + ((i * 7919) % 613),
    })),
  );
}

/** Every folder and file below a parcel. */
export function everyParcel(root: Parcel): Parcel[] {
  return [root, ...root.kids.flatMap(everyParcel)];
}
export const plantForest = (count: number) => plant(forest(count));
