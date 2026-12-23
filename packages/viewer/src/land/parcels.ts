import type { Files } from "../bundle/data";
import { isDrawn } from "./ground";

/** A folder or a file on its way to becoming a piece of land. */
export interface Parcel {
  name: string;
  path: string;
  /** Row in files.json, or null for a folder. */
  file: number | null;
  /** Lines of code in it. */
  lines: number;
  /** The area it gets. The same as `lines`, apart from very short and very long files. */
  weight: number;
  /** The file is drawn smaller than its length asks for. */
  capped: boolean;
  /**
   * A guess at how foggy it will be, 0 to 1: the share of its added lines that came from
   * agent-attributed commits. Only for choosing who lies beside whom. The fog itself is drawn
   * from the facts per line, which arrive later.
   */
  outlook: number;
  /** Its kids stand in the water as islands of their own, so this folder has no ground itself. */
  archipelago: boolean;
  kids: Parcel[];
  parent: Parcel | null;
}

/** A shorter file than this gets the area of this many lines, or nobody could see it. */
export const SMALLEST = 12;

/**
 * The most area one file may take: a tenth of all the others together. With only a few files
 * around it the limit is looser, because then there is little to push aside.
 */
export function largestWeight(weights: number[]): number {
  const n = weights.length;
  if (n < 2) return Number.POSITIVE_INFINITY;
  const share = Math.max(0.1, 6 / (n - 1));
  let limit = weights.reduce((a, b) => Math.max(a, b), 0);
  // Lowering the limit makes "all the others" smaller too, so repeat until it settles.
  for (let i = 0; i < 60; i++) {
    let sum = 0;
    for (const w of weights) sum += Math.min(w, limit);
    const next = Math.min(limit, share * (sum - limit));
    if (limit - next < 0.5) break;
    limit = next;
  }
  return limit;
}

function parcel(name: string, path: string, file: number | null = null): Parcel {
  return {
    name,
    path,
    file,
    lines: 0,
    weight: 0,
    capped: false,
    outlook: 0,
    archipelago: false,
    kids: [],
    parent: null,
  };
}

/** The folder tree of the drawn files, with an area for each. */
export function plant(files: Files): Parcel {
  const root = parcel("", "");
  const drawn: number[] = [];
  for (let i = 0; i < files.n; i++) if (isDrawn(files, i)) drawn.push(i);
  const weightOf = (i: number) => Math.max(files.lines[i] ?? 0, SMALLEST);
  const limit = largestWeight(drawn.map(weightOf));

  const folders = new Map<string, Parcel>([["", root]]);
  const folderAt = (path: string): Parcel => {
    const known = folders.get(path);
    if (known) return known;
    const cut = path.lastIndexOf("/");
    const folder = parcel(path.slice(cut + 1), path);
    folders.set(path, folder);
    folderAt(cut < 0 ? "" : path.slice(0, cut)).kids.push(folder);
    return folder;
  };
  for (const i of drawn) {
    const path = files.path[i] ?? "";
    const cut = path.lastIndexOf("/");
    const field = parcel(path.slice(cut + 1), path, i);
    field.lines = files.lines[i] ?? 0;
    field.weight = Math.min(weightOf(i), limit);
    field.capped = weightOf(i) > limit;
    field.outlook = (files.added_agent[i] ?? 0) / Math.max(1, files.added[i] ?? 0);
    folderAt(cut < 0 ? "" : path.slice(0, cut)).kids.push(field);
  }
  finish(root, true);
  raiseIslands(root, root.weight);
  return root;
}

const average = (kids: Parcel[]) =>
  kids.reduce((sum, k) => sum + k.outlook * k.weight, 0) /
  Math.max(
    1,
    kids.reduce((sum, k) => sum + k.weight, 0),
  );

/** Joins folders that hold nothing but one folder, adds up the sizes, and puts the largest first. */
function finish(node: Parcel, isRoot = false) {
  while (!isRoot && node.kids.length === 1 && node.kids[0]?.file === null) {
    const only = node.kids[0];
    node.name += `/${only.name}`;
    node.path = only.path;
    node.kids = only.kids;
  }
  for (const kid of node.kids) {
    kid.parent = node;
    if (kid.file === null) finish(kid);
    node.lines += kid.lines;
    node.weight += kid.weight;
  }
  node.outlook = average(node.kids);
  node.kids.sort((a, b) => b.weight - a.weight || (a.path < b.path ? -1 : 1));
}

/**
 * Decides which folders stand in the water as islands.
 *
 * Normally that is every folder at the top. But a folder that holds a large part of the
 * repository would be one featureless continent, so it becomes a group of islands instead.
 */
function raiseIslands(node: Parcel, whole: number) {
  node.archipelago = true;
  const loose = node.kids.filter((k) => k.file !== null);
  if (loose.length > 1) {
    // Files that lie beside the folders share one island instead of being one island each.
    const isRoot = node.parent === null;
    const island = parcel(isRoot ? "top-level files" : `${node.name} files`, `${node.path}/*`);
    island.kids = loose;
    for (const k of loose) k.parent = island;
    island.parent = node;
    island.lines = loose.reduce((sum, k) => sum + k.lines, 0);
    island.weight = loose.reduce((sum, k) => sum + k.weight, 0);
    island.outlook = average(loose);
    node.kids = [...node.kids.filter((k) => k.file === null), island];
    node.kids.sort((a, b) => b.weight - a.weight);
  }
  for (const kid of node.kids) {
    const folders = kid.kids.filter((k) => k.file === null);
    const inFolders = folders.reduce((sum, k) => sum + k.weight, 0);
    if (kid.weight > 0.4 * whole && folders.length >= 2 && inFolders > 0.5 * kid.weight)
      raiseIslands(kid, whole);
  }
}
