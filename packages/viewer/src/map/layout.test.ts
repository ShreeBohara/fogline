import { expect, it } from "vitest";
import { type Files, isFiles } from "../bundle/data";
import { layout, tree } from "./layout";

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
  const cells = layout(root, 900, 500);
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
