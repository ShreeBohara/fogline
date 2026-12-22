import type { Files } from "../bundle/data";
export interface Node {
  name: string;
  path: string;
  index: number | null;
  weight: number;
  children: Node[];
  /** Number of drawable files in this territory. */
  files: number;
  /** A temporary alphabetic group of siblings with no corresponding Git directory. */
  range?: { first: string; last: string; folders: boolean };
}
type Directory = Node & { dirs: Map<string, Directory> };
function directory(name: string, path: string): Directory {
  return { name, path, index: null, weight: 0, files: 0, children: [], dirs: new Map() };
}
/** Conventional test directories and filenames. This is a visible path filter,
 * independent of the parser, coverage or the evidence score. */
export function testPath(path: string) {
  return (
    /(?:^|\/)(?:tests?|__tests__|spec)(?:\/|$)/iu.test(path) ||
    /(?:^|\/)(?:test_[^/]+\.py|[^/]+(?:\.test\.|\.spec\.|_test\.)[^/]+)$/iu.test(path)
  );
}
export function tree(files: Files, all = false, tempered = false, hideTests = false): Node {
  const root = directory("", "");
  for (let i = 0; i < files.n; i++) {
    const lines = files.lines[i] ?? 0;
    const flags = files.flags[i] ?? 0;
    if (lines <= 0 || (flags & (all ? 9 : 15)) !== 0) continue;
    const weight = tempered ? Math.sqrt(lines) : lines;
    const path = files.path[i] ?? "";
    if (hideTests && testPath(path)) continue;
    const parts = path.split("/");
    const name = parts.pop() ?? path;
    let parent = root;
    parent.weight += weight;
    parent.files++;
    for (const part of parts) {
      let dir = parent.dirs.get(part);
      if (!dir) {
        dir = directory(part, parent.path ? `${parent.path}/${part}` : part);
        parent.dirs.set(part, dir);
        parent.children.push(dir);
      }
      dir.weight += weight;
      dir.files++;
      parent = dir;
    }
    parent.children.push({ name, path, index: i, weight, files: 1, children: [] });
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
const groupedChildren = new WeakMap<Node, Node[]>();
/** Group wide directories into disjoint territories shared by the map, list and guide. */
export function groupFiles(parent: Node): Node[] {
  if (parent.children.length <= 48) return parent.children;
  const cached = groupedChildren.get(parent);
  if (cached) return cached;
  const groups: Node[] = [];
  for (const folders of [true, false]) {
    let siblings = parent.children.filter((n) => (n.index === null) === folders);
    if (siblings.length <= 48) {
      groups.push(...siblings);
      continue;
    }
    if (folders && !parent.range) {
      // Preserve the largest real directories as landmarks at every scope.
      // Only the long tail of equally small siblings needs a range entrance.
      const landmarks = siblings
        .slice()
        .sort((a, b) => b.weight - a.weight)
        .slice(0, 16);
      const known = new Set(landmarks);
      groups.push(...landmarks);
      siblings = siblings.filter((n) => !known.has(n));
    }
    function add(items: Node[], name?: string) {
      if (items.length === 1) {
        groups.push(...items);
        return;
      }
      const first = items[0]?.name ?? "",
        last = items.at(-1)?.name ?? "";
      groups.push({
        name: name ?? rangeName(items, folders),
        path: parent.path,
        index: null,
        files: items.reduce((n, c) => n + c.files, 0),
        weight: items.reduce((n, c) => n + c.weight, 0),
        children: items,
        range: { first, last, folders },
      });
    }
    // Repeated filename stems make better landmarks than arbitrary slices:
    // e.g. cpp-*, rust-* or test_python_*. Ignore the prefix common to every
    // sibling, since a group that contains all its siblings would recurse.
    const stem = (name: string) => name.match(/^[^._-]+[._-]/u)?.[0] ?? "";
    const prefix = stem(siblings[0]?.name ?? "");
    const shared = prefix && siblings.every((n) => n.name.startsWith(prefix)) ? prefix : "";
    const buckets = new Map<string, Node[]>();
    for (const n of siblings) {
      const key = stem(n.name.slice(shared.length));
      const bucket = buckets.get(key);
      if (bucket) bucket.push(n);
      else buckets.set(key, [n]);
    }
    const frequent = [...buckets]
      .filter(
        ([key, n]) =>
          key && n.length < siblings.length && n.length >= Math.max(4, siblings.length / 48),
      )
      .sort((a, b) => b[1].length - a[1].length)
      .slice(0, 12);
    const grouped = new Set<Node>();
    for (const [key, nodes] of frequent) {
      for (const n of nodes) grouped.add(n);
      add(nodes, `${shared}${key}*`);
    }
    const rest = siblings.filter((n) => !grouped.has(n));
    if (rest.length <= 24) {
      groups.push(...rest);
      continue;
    }
    const width = Math.ceil(rest.length / 10);
    for (let i = 0; i < rest.length; i += width) add(rest.slice(i, i + width));
  }
  groupedChildren.set(parent, groups);
  return groups;
}
/** A selected range can use the whole viewport for its real members. The
 * canonical groups remain available to resolve links saved on earlier views. */
export function mapChildren(parent: Node, focused: boolean): Node[] {
  return focused && parent.range && parent.children.length <= 80
    ? parent.children
    : groupFiles(parent);
}
function rangeName(items: Node[], folders: boolean) {
  const first = items[0]?.name ?? "",
    last = items.at(-1)?.name ?? "";
  const [a, b] = rangeEndpoints(first, last);
  return `${a}–${b}${folders ? "/" : ""}`;
}
export function rangeEndpoints(first: string, last: string): [string, string] {
  // Put distinguishing text first in narrow cells. A long shared Python
  // test prefix or numbered group otherwise makes adjacent ranges identical.
  const stem = (name: string) => name.replace(/^test[_-]/iu, "").replace(/\.[^.]+$/u, "");
  const a = stem(first),
    b = stem(last);
  let shared = 0;
  while (shared < a.length && a[shared] === b[shared]) shared++;
  const boundary = a.slice(0, shared).search(/[^_.-]+$/u);
  const skip = boundary > 1 ? boundary : 0;
  const brief = (name: string) => {
    const value = name.slice(skip);
    return value.length > 10 ? `${value.slice(0, 7)}…${value.slice(-2)}` : value;
  };
  return [brief(a), brief(b)];
}
export function territoryCount(node: Node, historical = false) {
  const noun = (n: number, unit: string) =>
    `${n.toLocaleString("en-US")} ${unit}${n === 1 ? "" : "s"}`;
  return (
    (node.range?.folders ? `${noun(node.children.length, "folder")} · ` : "") +
    noun(node.files, historical ? "current file" : "mapped file")
  );
}
export function rootCell(root: Node, w: number, h: number): Cell {
  return { x: 0, y: 0, w, h, node: root, depth: 0, parent: null, header: 0 };
}
/** A directory's rectangles never depend on camera position or colour. Only
 * the visible cut is laid out; zooming into a district populates its children. */
export function divide(parent: Cell, nodes: Node[]): Cell[] {
  if (!nodes.length) return [];
  const result: Cell[] = [];
  const depth = parent.depth + 1;
  const ordered = nodes.slice().sort((a, b) => b.weight - a.weight);
  const sums = [0];
  for (const node of ordered) sums.push((sums.at(-1) ?? 0) + node.weight);
  function split(start: number, end: number, x: number, y: number, w: number, h: number) {
    if (end === start + 1) {
      const node = ordered[start];
      if (!node) return;
      const header =
        node.index === null && !node.range ? Math.min(depth === 1 ? 31 : 25, h * 0.18) : 0;
      result.push({ x, y, w, h, node, depth, parent: parent.depth ? parent : null, header });
      return;
    }
    const base = sums[start] ?? 0,
      total = (sums[end] ?? 0) - base,
      target = base + total / 2;
    let lo = start + 1,
      hi = end - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((sums[mid] ?? 0) < target) lo = mid + 1;
      else hi = mid;
    }
    if (lo > start + 1 && target - (sums[lo - 1] ?? 0) < (sums[lo] ?? 0) - target) lo--;
    const fraction = ((sums[lo] ?? 0) - base) / total;
    if (w >= h) {
      const a = w * fraction;
      split(start, lo, x, y, a, h);
      split(lo, end, x + a, y, w - a, h);
    } else {
      const a = h * fraction;
      split(start, lo, x, y, w, a);
      split(lo, end, x, y + a, w, h - a);
    }
  }
  const pad = parent.depth
    ? Math.min(parent.depth === 1 ? 4 : 2.5, parent.w * 0.035, parent.h * 0.035)
    : 0;
  split(
    0,
    ordered.length,
    parent.x + pad,
    parent.y + pad + parent.header,
    parent.w - 2 * pad,
    parent.h - 2 * pad - parent.header,
  );
  return result;
}
