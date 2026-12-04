import { expect, it } from "vitest";
import { type Files, isFiles } from "../bundle/data";
import { divide, groupFiles, mapChildren, rootCell, territoryCount, tree } from "./layout";
import { practicedFunction, practiceIndex } from "./practice";
import { rangeFiles, rangeKey, readRanges } from "./ranges";

const files: Files = {
  n: 4,
  langs: ["Rust"],
  path: ["src/a.rs", "src/b.rs", "src/p.png", "src/gen.rs"],
  bytes: [10, 30, 10, 400],
  lines: [10, 30, -1, 400],
  lang: [0, 0, -1, 0],
  flags: [0, 0, 1, 2],
  commits: [0, 1, 1, 1],
  commits_agent: [0, 1, 0, 1],
  added: [0, 30, 0, 400],
  added_agent: [0, 30, 0, 400],
  added_automation: [0, 0, 0, 0],
  deleted: [0, 0, 0, 0],
  authors: [0, 1, 1, 1],
  first_at: [0, -2, 2, 3],
  last_at: [0, -2, 2, 3],
};
it("keeps positive-area files without history and excludes binary and generated files", () => {
  const root = tree(files);
  expect(root.weight).toBe(40);
  const district = divide(rootCell(root, 900, 500), root.children)[0];
  if (!district) throw Error("Expected a district");
  const cells = [district, ...divide(district, district.node.children)];
  expect(cells.map((c) => c.node.path)).toEqual(["src", "src/b.rs", "src/a.rs"]);
  const leaves = cells.filter((c) => c.node.index !== null);
  const areas = leaves.map((c) => c.w * c.h);
  expect((areas[0] ?? 0) / (areas[1] ?? 1)).toBeCloseTo(3);
  expect(leaves.every((c) => c.y > 0 && c.h > 0 && c.parent?.node.path === "src")).toBe(true);
});
it("validates column lengths, integer values and language indexes, including pre-epoch dates", () => {
  expect(isFiles(files, 4)).toBe(true);
  expect(isFiles({ ...files, lang: [1, 0, -1, 0] }, 4)).toBe(false);
  expect(isFiles({ ...files, commits: [0, 1.5, 0, 0] }, 4)).toBe(false);
  expect(isFiles({ ...files, authors: [1] }, 4)).toBe(false);
});

it("exposes files in a focused 49-file range and restores earlier nested links", () => {
  const check = (count: number) => {
    const path = Array.from(
      { length: count * 10 },
      (_, i) => `test_${String(i).padStart(4, "0")}.py`,
    );
    const root = tree({
      ...files,
      n: path.length,
      path,
      lines: path.map(() => 1),
      flags: path.map(() => 0),
    });
    const range = groupFiles(root)[0];
    if (!range?.range) throw Error("missing range");
    expect(range.children).toHaveLength(count);
    const old = groupFiles(range)[0];
    if (!old?.range) throw Error("missing nested range");
    expect(mapChildren(range, false)).toBe(groupFiles(range));
    expect(readRanges(rangeKey([range, old]), "", new Map([["", root]]))).toEqual([range, old]);
    return { shown: mapChildren(range, true), range };
  };
  const small = check(49);
  expect(small.shown).toBe(small.range.children);
  const large = check(81);
  expect(large.shown).toBe(groupFiles(large.range));
});

it("keeps every flat-directory file in exactly one alphabetic range without changing its real path", () => {
  const n = 50000;
  const paths = Array.from({ length: n }, (_, i) => `file-${String(i).padStart(5, "0")}.ts`);
  const root = tree({
    ...files,
    n,
    path: paths,
    lines: paths.map(() => 2),
    flags: paths.map(() => 0),
  });
  const ids: number[] = [];
  function visit(node: typeof root) {
    if (node.index !== null) {
      ids.push(node.index);
      return;
    }
    const children = groupFiles(node);
    expect(children.length).toBeLessThanOrEqual(48);
    for (const child of children) visit(child);
  }
  visit(root);
  expect(ids).toEqual(Array.from({ length: n }, (_, i) => i));
  expect(root.children.length).toBe(n);
  expect(groupFiles(root)[0]?.range?.first).toBe("file-00000.ts");
});

it("preserves major real folders while indexing wide directories by name", () => {
  const paths = Array.from({ length: 90 }, (_, i) => `part-${String(i).padStart(2, "0")}/entry.ts`);
  const weights = paths.map((_, i) => (i === 89 ? 180 : 2));
  const root = tree({
    ...files,
    n: paths.length,
    path: paths,
    lines: weights,
    flags: paths.map(() => 0),
  });
  const visible = groupFiles(root);
  expect(visible.some((n) => n.path === "part-89" && !n.range)).toBe(true);
  const group = visible.find((n) => n.range?.folders);
  if (!group) throw Error("Expected a folder range");
  expect(territoryCount(group)).toBe(
    `${group.children.length} folders · ${group.files} mapped files`,
  );
  const names = visible.flatMap((n) => (n.range ? n.children.map((c) => c.path) : [n.path]));
  expect(names.sort()).toEqual(root.children.map((n) => n.path).sort());
});

it("restores nested range membership, excluding promoted landmarks inside the name bounds", () => {
  const paths = Array.from(
    { length: 1200 },
    (_, i) => `pkg/${String(i).padStart(4, "0")}#&你/sub/main.ts`,
  );
  const dataset = {
    ...files,
    n: paths.length,
    path: paths,
    lines: paths.map((_, i) => (i % 75 === 42 ? 1000 : 1)),
    flags: paths.map(() => 0),
  };
  function directories() {
    const root = tree(dataset);
    const dir = root.children[0];
    if (!dir) throw Error("missing test directory");
    return {
      directory: dir,
      byPath: new Map([
        ["", root],
        [dir.path, dir],
      ]),
    };
  }
  const { directory } = directories();
  const top = groupFiles(directory).find((n) => n.range);
  if (!top) throw Error("missing test range");
  const nested = groupFiles(top).find((n) => n.range);
  if (!nested) throw Error("missing nested test range");
  const address = rangeKey([top, nested]);
  const restored = readRanges(address, directory.path, directories().byPath).at(-1);
  if (!restored) throw Error("failed to resolve nested range against a fresh tree");
  expect(restored).not.toBe(nested);
  expect([...rangeFiles(restored)]).toEqual([...rangeFiles(nested)]);
  expect(rangeFiles(top).has(42)).toBe(false);
  expect(top.range?.first).toBe("0000#&你");
  expect(top.range?.last.localeCompare("0042#&你")).toBeGreaterThan(0);
  expect(readRanges(rangeKey([top]), "pkg/0042#&你/sub", directories().byPath)).toEqual([]);
  expect(readRanges(address, "pkg/0000#&你/sub", directories().byPath)).toHaveLength(2);
  expect(readRanges("bogus", "pkg", directories().byPath)).toEqual([]);
});

it("marks only visible ancestors and the exact virtual range of a practiced file", () => {
  const path = Array.from({ length: 85 }, (_, i) => `src/module-${String(i).padStart(3, "0")}.rs`);
  path.push("docs/intro.md");
  const input = {
    ...files,
    n: path.length,
    path,
    lines: path.map(() => 10),
    flags: path.map(() => 0),
  };
  const root = tree(input);
  const [src, docs] = root.children;
  if (!src || !docs) throw Error("missing fixture directories");
  const has = practiceIndex(path, new Map([[26, 3]]));
  expect(has(root)).toBe(true);
  expect(has(src)).toBe(true);
  expect(has(docs)).toBe(false);
  const marked = groupFiles(src).filter(has);
  expect(marked).toHaveLength(1);
  expect(marked[0]?.children.filter(has).map((f) => f.index)).toEqual([26]);
  input.flags[26] = 2;
  expect(has(tree(input))).toBe(false);
  expect(practiceIndex(path, new Map())(root)).toBe(false);
});

it("retains an unpracticed method inside an enclosing practiced function", () => {
  const ranges = [{ first: 1, last: 12, symbol: "build" }];
  expect(practicedFunction(ranges, { start: 1, end: 12, name: "build", kind: "function" })).toBe(
    true,
  );
  expect(practicedFunction(ranges, { start: 3, end: 8, name: "render", kind: "method" })).toBe(
    false,
  );
});
