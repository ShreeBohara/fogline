import { type Cell, groupFiles, type Node } from "./layout";

function below(path: string, directory: string) {
  return !directory || path.startsWith(`${directory}/`);
}

// A range uses the actual names of its boundaries, never the abbreviated label
// painted on the map. Replaying groupFiles also preserves gaps left by promoted
// directories and by common-stem groups inside an alphabetical interval.
export function rangeKey(ranges: Node[]) {
  return ranges.length
    ? JSON.stringify(ranges.map((n) => [n.path, n.range?.first, n.range?.last]))
    : "";
}

export function readRanges(raw: string, folder: string, directories: Map<string, Node>): Node[] {
  if (!raw) return [];
  let steps: unknown;
  try {
    steps = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(steps)) return [];
  const ranges: Node[] = [];
  let previous: Node | undefined;
  for (const step of steps) {
    if (!Array.isArray(step) || step.length !== 3) return [];
    const [dir, first, last] = step;
    if (typeof first !== "string" || typeof last !== "string") return [];
    if (typeof dir !== "string" || (dir !== folder && !below(folder, dir))) return [];
    if (previous && previous.path !== dir && !inRange(previous, dir)) return [];
    const parent: Node | undefined = previous?.path === dir ? previous : directories.get(dir);
    if (!parent) return [];
    const found = groupFiles(parent).find(
      (n) => n.range?.first === first && n.range?.last === last,
    );
    if (!found) return [];
    previous = found;
    ranges.push(found);
  }
  if (previous && previous.path !== folder && !inRange(previous, folder)) return [];
  return ranges;
}

function inRange(range: Node, folder: string) {
  return range.children.some(
    (n) => n.index === null && (n.path === folder || below(folder, n.path)),
  );
}

// Carry any virtual ancestors between the current map root and the clicked
// territory. An expanded directory can expose a range several levels below it.
export function enteredRanges(cell: Cell): Node[] {
  const ranges: Node[] = [];
  for (let p: Cell | null = cell; p; p = p.parent) if (p.node.range) ranges.push(p.node);
  return ranges.reverse();
}

export function rangeFiles(range: Node): Set<number> {
  const ids = new Set<number>();
  const visit = (node: Node) => {
    if (node.index !== null) ids.add(node.index);
    else for (const child of node.children) visit(child);
  };
  visit(range);
  return ids;
}
