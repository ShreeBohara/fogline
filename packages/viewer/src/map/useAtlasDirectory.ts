import { useMemo } from "react";
import type { Bundle, Files } from "../bundle/data";
import { type Node, testPath, tree } from "./layout";
import { rangeFiles, rangeKey, readRanges } from "./ranges";
import type { Route } from "./route";

/** Resolve a shared address into one set of territories for the map, guide
 * and file table, including the virtual ranges in very broad directories. */
export function useAtlasDirectory(data: Bundle, files: Files, route: Route) {
  const m = data.manifest;
  const root = useMemo(
    () => tree(data.files, route.generated, true, route.hideTests),
    [data.files, route.generated, route.hideTests],
  );
  const folders = useMemo(() => {
    const dirs = new Map<string, Node>();
    function add(n: Node) {
      if (n.index !== null) return;
      dirs.set(n.path, n);
      for (const c of n.children) add(c);
    }
    add(root);
    return dirs;
  }, [root]);
  const folder = useMemo(() => {
    const drawn = folders.get(route.folder);
    if (drawn) return drawn;
    // Search includes folders whose children are all empty, binary or hidden by the map scope.
    if (data.files.path.some((p) => p.startsWith(`${route.folder}/`)))
      return {
        name: route.folder.split("/").at(-1) ?? "",
        path: route.folder,
        index: null,
        weight: 0,
        files: 0,
        children: [],
      } satisfies Node;
    return root;
  }, [root, folders, route.folder, data.files.path]);
  const ranges = useMemo(
    () => readRanges(route.range, folder.path, folders),
    [route.range, folder.path, folders],
  );
  const lastRange = ranges.at(-1);
  const range = lastRange?.path === folder.path ? lastRange : undefined;
  const members = useMemo(() => (range ? rangeFiles(range) : null), [range]);
  const trail = useMemo(() => {
    const crumbs: { label: string; folder: string; range: string }[] = [];
    const parts = folder.path.split("/").filter(Boolean);
    const parents: Node[] = [];
    for (let i = 0; i <= parts.length; i++) {
      const dir = parts.slice(0, i).join("/");
      crumbs.push({ label: parts[i - 1] ?? m.repo.name, folder: dir, range: rangeKey(parents) });
      for (const n of ranges.filter((r) => r.path === dir)) {
        parents.push(n);
        crumbs.push({ label: `Range · ${n.name}`, folder: dir, range: rangeKey(parents) });
      }
    }
    return crumbs;
  }, [folder.path, ranges, m.repo.name]);
  const scope = useMemo(() => {
    const prefix = folder.path ? `${folder.path}/` : "";
    let total = 0,
      hidden = 0,
      tests = 0;
    const ids: number[] = [];
    for (const [i, p] of files.path.entries()) {
      if (members ? !members.has(i) : !p.startsWith(prefix)) continue;
      total++;
      if ((files.flags[i] ?? 0) & 6) {
        hidden++;
        if (!route.generated) continue;
      }
      if (testPath(p)) {
        tests++;
        if (route.hideTests) continue;
      }
      ids.push(i);
    }
    return {
      ids,
      hidden,
      tests,
      hideTests: route.hideTests,
      total,
      members,
      mapped: range?.files ?? folder.files,
      generated: route.generated,
      folder: folder.path,
    };
  }, [
    files.path,
    files.flags,
    folder.path,
    folder.files,
    route.generated,
    route.hideTests,
    members,
    range,
  ]);
  return { root, folders, folder, range, ranges, trail, scope };
}
