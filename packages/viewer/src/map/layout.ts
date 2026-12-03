import type { Files } from "../bundle/data";
export interface Node {
  name: string;
  path: string;
  index: number | null;
  weight: number;
  children: Node[];
}
type Directory = Node & { dirs: Map<string, Directory> };
function directory(name: string, path: string): Directory {
  return { name, path, index: null, weight: 0, children: [], dirs: new Map() };
}
export function tree(files: Files): Node {
  const root = directory("", "");
  for (let i = 0; i < files.n; i++) {
    const weight = files.lines[i] ?? 0;
    if (weight <= 0 || ((files.flags[i] ?? 0) & 3) !== 0) continue;
    const path = files.path[i] ?? "";
    const parts = path.split("/");
    const name = parts.pop() ?? path;
    let parent = root;
    parent.weight += weight;
    for (const part of parts) {
      let dir = parent.dirs.get(part);
      if (!dir) {
        dir = directory(part, parent.path ? `${parent.path}/${part}` : part);
        parent.dirs.set(part, dir);
        parent.children.push(dir);
      }
      dir.weight += weight;
      parent = dir;
    }
    parent.children.push({ name, path, index: i, weight, children: [] });
  }
  return root;
}
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Cell extends Rect {
  node: Node;
  depth: number;
  parent: Cell | null;
  header: number;
}
export function layout(root: Node, w: number, h: number): Cell[] {
  const result: Cell[] = [];
  function visit(node: Node, box: Rect, depth: number, parent: Cell | null) {
    const header =
      node.index === null && depth < 3 && box.w > 52 && box.h > 32 ? Math.min(23, box.h * 0.16) : 0;
    const cell = { ...box, node, depth, parent, header };
    if (depth) result.push(cell);
    if (!node.children.length) return;
    const pad = depth ? Math.min(2, box.w * 0.015, box.h * 0.015) : 0;
    const children = node.children.slice().sort((a, b) => b.weight - a.weight);
    const sums = [0];
    for (const child of children) sums.push((sums.at(-1) ?? 0) + child.weight);
    // Bisect at the nearest half-weight boundary, cutting the longer axis.
    function split(start: number, end: number, r: Rect) {
      if (end === start + 1) {
        const child = children[start];
        if (child) visit(child, r, depth + 1, depth ? cell : null);
        return;
      }
      const base = sums[start] ?? 0;
      const total = (sums[end] ?? 0) - base;
      const target = base + total / 2;
      let lo = start + 1,
        hi = end - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if ((sums[mid] ?? 0) < target) lo = mid + 1;
        else hi = mid;
      }
      if (lo > start + 1 && target - (sums[lo - 1] ?? 0) < (sums[lo] ?? 0) - target) lo--;
      const fraction = ((sums[lo] ?? 0) - base) / total;
      if (r.w >= r.h) {
        const a = r.w * fraction;
        split(start, lo, { ...r, w: a });
        split(lo, end, { ...r, x: r.x + a, w: r.w - a });
      } else {
        const a = r.h * fraction;
        split(start, lo, { ...r, h: a });
        split(lo, end, { ...r, y: r.y + a, h: r.h - a });
      }
    }
    split(0, children.length, {
      x: box.x + pad,
      y: box.y + pad + (depth ? header : 0),
      w: box.w - 2 * pad,
      h: box.h - 2 * pad - (depth ? header : 0),
    });
  }
  visit(root, { x: 0, y: 0, w, h }, 0, null);
  return result;
}
