import type { SymbolSpan } from "../structure";
import type { PracticeRange } from "../useProofs";
import type { Node } from "./layout";

/** An exact-revision practice receipt can mark a file and its visible ancestors.
 * Range membership comes from the actual filtered tree, including noncontiguous
 * filename groups. Unrelated directories need no traversal. */
export function practiceIndex(paths: string[], verified: ReadonlyMap<number, number>) {
  if (!verified.size) return () => false;
  const parents = new Set<string>([""]);
  for (const id of verified.keys()) {
    let path = paths[id] ?? "";
    for (let slash = path.lastIndexOf("/"); slash >= 0; slash = path.lastIndexOf("/")) {
      path = path.slice(0, slash);
      if (parents.has(path)) break;
      parents.add(path);
    }
  }
  const membership = new WeakMap<Node, boolean>();
  function contains(node: Node): boolean {
    if (node.index !== null) return verified.has(node.index);
    if (!parents.has(node.path)) return false;
    const known = membership.get(node);
    if (known !== undefined) return known;
    const found = node.children.some(contains);
    membership.set(node, found);
    return found;
  }
  return contains;
}

export function practicedFunction(
  ranges: readonly PracticeRange[] | undefined,
  span: SymbolSpan | undefined,
) {
  return (
    !!span &&
    !!ranges?.some(
      (r) => r.first === span.start && r.last === span.end && (!r.symbol || r.symbol === span.name),
    )
  );
}
