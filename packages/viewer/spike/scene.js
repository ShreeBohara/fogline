// World units equal CSS pixels at the fit camera on the reference viewport.
import { hierarchy, treemap } from "d3-hierarchy";
export const WIDTH = 1600;
export const HEIGHT = 1000;
export const fit = { x: WIDTH / 2, y: HEIGHT / 2, zoom: 0 };

export function layout(f) {
  const root = { name: "", dirs: new Map(), children: [] };
  for (let i = 0; i < f.n; i++) {
    if (f.lines[i] <= 0 || (f.flags[i] & 3) !== 0) continue;
    const parts = f.path[i].split("/");
    let dir = root;
    for (const name of parts.slice(0, -1)) {
      if (!dir.dirs.has(name)) {
        const child = { name, dirs: new Map(), children: [] };
        dir.dirs.set(name, child);
        dir.children.push(child);
      }
      dir = dir.dirs.get(name);
    }
    dir.children.push({ name: parts.at(-1), row: i, lines: f.lines[i] });
  }
  const tree = hierarchy(root)
    .sum((d) => d.lines ?? 0)
    .sort((a, b) => b.value - a.value);
  treemap()
    .size([WIDTH, HEIGHT])
    .paddingInner(0.06)
    .paddingOuter((d) => (d.depth < 2 ? 2 : 0))
    .paddingTop((d) => (d.depth > 0 && d.depth <= 2 ? 18 : 0))(tree);
  const cells = tree.leaves().filter((d) => d.data.row !== undefined && d.x1 > d.x0 && d.y1 > d.y0);
  if (!cells.length) throw new Error("Scene has no drawable files.");
  const labels = [];
  for (const d of tree.descendants()) {
    if (!d.depth || (d.children && d.depth > 2)) continue;
    const name = d.data.name;
    const span = d.x1 - d.x0;
    const height = d.children ? 18 : d.y1 - d.y0;
    if (span <= 0 || height <= 0) continue;
    labels.push({
      name,
      x: (d.x0 + d.x1) / 2,
      y: d.children ? d.y0 + 9 : (d.y0 + d.y1) / 2,
      zoom: Math.max(0, Math.ceil(Math.log2(Math.max((name.length * 8 + 10) / span, 14 / height)))),
      group: Boolean(d.children),
    });
  }
  labels.sort((a, b) => Number(b.group) - Number(a.group));
  const focus = (tree.children ?? [tree]).reduce((a, b) =>
    a.leaves().length / Math.max(1, (a.x1 - a.x0) * (a.y1 - a.y0)) >=
    b.leaves().length / Math.max(1, (b.x1 - b.x0) * (b.y1 - b.y0))
      ? a
      : b,
  );
  return {
    cells,
    labels,
    files: f,
    tree,
    focus: { x: (focus.x0 + focus.x1) / 2, y: (focus.y0 + focus.y1) / 2, zoom: 4 },
  };
}

// Precompute colour snapshots once, outside the timed interaction loop.
export function colors(scene, phase) {
  const result = new Uint8Array(scene.cells.length * 4);
  for (let i = 0; i < scene.cells.length; i++) {
    const row = scene.cells[i].data.row;
    const { added, added_agent, commits } = scene.files;
    let rgb = [114, 120, 120];
    if (added[row] > 0) {
      const share = added_agent[row] / added[row];
      const churn = Math.min(1, Math.log1p(commits[row]) / Math.log(90));
      const value = (share * (23 - phase) + churn * phase) / 23;
      rgb = [42 + 186 * value, 104 + 92 * value, 116 - 20 * value];
    }
    result.set([...rgb, 255], 4 * i);
  }
  return result;
}

export function polygon(d) {
  return [
    [d.x0, d.y0],
    [d.x1, d.y0],
    [d.x1, d.y1],
    [d.x0, d.y1],
  ];
}
export function inside(d, x, y) {
  return x >= d.x0 && x < d.x1 && y >= d.y0 && y < d.y1;
}
