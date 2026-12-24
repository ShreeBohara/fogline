import { describe, expect, it } from "vitest";
import { HIGHEST_LINE, type Layout, LEADING, landWidth, layOut, type Placed } from "./layout";
import { largestWeight, plant } from "./parcels";
import { everyParcel, filesOf, forest, plantForest } from "./sample";

const lay = (root: ReturnType<typeof plant>, aspect = 0.6, pixels = 1300) =>
  layOut(root, aspect, pixels, () => 80);
const overlap = (a: Placed, b: Placed) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1e-9 &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1e-9;
const area = (p: Placed) => p.w * p.h;

describe("the tree of folders", () => {
  it("joins a folder that holds nothing but another folder", () => {
    const root = plant(
      filesOf([
        { path: "a/b/x.ts", lines: 50 },
        { path: "c/y.ts", lines: 40 },
      ]),
    );
    expect(root.kids.map((k) => k.name)).toEqual(["a/b", "c"]);
  });
  it("adds up the lines", () => {
    const root = plantForest(300);
    for (const parcel of everyParcel(root))
      if (parcel.kids.length)
        expect(parcel.lines).toBe(parcel.kids.reduce((sum, k) => sum + k.lines, 0));
  });
  it("puts files that lie beside the folders on one island", () => {
    const root = plant(
      filesOf([
        { path: "src/a.ts", lines: 90 },
        { path: "README.md", lines: 30 },
        { path: "LICENSE", lines: 20 },
      ]),
    );
    expect(root.kids.map((k) => k.name)).toEqual(["src", "top-level files"]);
  });
});

describe("fields without fog", () => {
  const mixed = (agent: (i: number) => number) =>
    filesOf(
      Array.from({ length: 120 }, (_, i) => ({
        path: `src/f${i}.ts`,
        lines: 40 + ((i * 37) % 400),
        agent: agent(i),
      })),
    );
  it("lie next to each other and form one clearing", () => {
    const layout = lay(plant(mixed((i) => (i % 6 ? 1 : 0))));
    const clear = layout.fields.filter((f) => f.parcel.outlook === 0);
    expect(clear).toHaveLength(20);
    const left = Math.min(...clear.map((f) => f.x));
    const top = Math.min(...clear.map((f) => f.y));
    const w = Math.max(...clear.map((f) => f.x + f.w)) - left;
    const h = Math.max(...clear.map((f) => f.y + f.h)) - top;
    // The rectangle around them holds nothing but them and the hedges between them.
    const around = { x: left, y: top, w, h } as Placed;
    const foggy = layout.fields.filter((f) => f.parcel.outlook > 0);
    expect(foggy.some((f) => overlap(f, around))).toBe(false);
  });
  it("don't become thin strips for the sake of a clearing", () => {
    // Long next to short, and only a few lines without fog: a group of its own would be a strip.
    const files = filesOf(
      Array.from({ length: 40 }, (_, i) => ({
        path: `src/f${i}.ts`,
        lines: i % 8 ? 400 : 14,
        agent: i % 8 ? 0.9 * (i % 2) : 0.5,
      })),
    );
    const root = plant(files);
    const longest = (parcel: ReturnType<typeof plant>) =>
      lay(parcel)
        .fields.map((f) => Math.abs(Math.log(f.w / f.h)))
        .reduce((sum, length) => sum + length, 0) / 40;
    const cleared = longest(root);
    for (const parcel of everyParcel(root)) parcel.outlook = 1;
    expect(cleared).toBeLessThan(longest(root) + 0.15);
  });
  it("keep the area they would have anyway", () => {
    const sorted = (agent: (i: number) => number) =>
      lay(plant(mixed(agent)))
        .fields.sort((a, b) => a.file - b.file)
        .map(area);
    const plain = sorted(() => 1);
    sorted((i) => (i % 3) / 2).forEach((a, i) => {
      expect(Math.abs(a / (plain[i] ?? 0) - 1)).toBeLessThan(0.2);
    });
  });
});

describe("very long files", () => {
  it("get a tenth of all the others together, and no more", () => {
    const weights = [...Array(200).fill(100), 1_000_000];
    expect(largestWeight(weights)).toBeCloseTo(2000, -1);
    const files = filesOf(weights.map((lines, i) => ({ path: `d${i % 9}/f${i}`, lines })));
    const long = everyParcel(plant(files)).find((p) => p.lines === 1_000_000 && p.file !== null);
    expect(long?.capped).toBe(true);
    // The details still tell the real length.
    expect(long?.lines).toBe(1_000_000);
  });
  it("stay as they are when nothing is out of proportion, or when there is only one", () => {
    expect(largestWeight(Array(50).fill(7))).toBe(7);
    expect(largestWeight([1_000_000])).toBe(Number.POSITIVE_INFINITY);
    expect(everyParcel(plantForest(400)).some((p) => p.capped)).toBe(false);
  });
});

describe("the layout", () => {
  const all = (layout: Layout) => [...layout.groups, ...layout.folders, ...layout.fields];

  it("draws every file once, inside the land", () => {
    const files = forest(500);
    const layout = lay(plant(files));
    expect(new Set(layout.fields.map((f) => f.file)).size).toBe(files.n);
    for (const p of all(layout)) {
      expect(p.w).toBeGreaterThan(0);
      expect(p.h).toBeGreaterThan(0);
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.x + p.w).toBeLessThanOrEqual(1 + 1e-9);
      expect(p.y + p.h).toBeLessThanOrEqual(0.6 + 1e-9);
    }
  });
  it("never lets two fields overlap", () => {
    const { fields } = lay(plantForest(400));
    fields.forEach((a, i) => {
      for (const b of fields.slice(i + 1))
        expect(overlap(a, b), `${a.parcel.path} ${b.parcel.path}`).toBe(false);
    });
  });
  it("keeps every file on the ground of its folder", () => {
    const { folders, fields } = lay(plantForest(300));
    const ground = new Map(folders.map((f) => [f.parcel, f]));
    for (const f of fields) {
      const home = f.parcel.parent && ground.get(f.parcel.parent);
      if (!home) continue;
      expect(f.x).toBeGreaterThanOrEqual(home.x);
      expect(f.x + f.w).toBeLessThanOrEqual(home.x + home.w);
      expect(f.y).toBeGreaterThanOrEqual(home.y);
      expect(f.y + f.h).toBeLessThanOrEqual(home.y + home.h);
    }
  });
  it("gives longer files more land", () => {
    const list = [100, 200, 400, 800].map((lines, i) => ({ path: `src/${i}.ts`, lines }));
    const sizes = lay(plant(filesOf(list)))
      .fields.sort((a, b) => a.file - b.file)
      .map(area);
    for (let i = 1; i < sizes.length; i++) {
      const ratio = (sizes[i] ?? 0) / (sizes[i - 1] ?? 1);
      // Gaps take a little from each field, so it is not exactly twice as much.
      expect(ratio).toBeGreaterThan(1.8);
      expect(ratio).toBeLessThan(2.3);
    }
  });
  it("sets every line inside its field, at a size one camera can show", () => {
    const layout = lay(plantForest(300));
    for (const f of layout.fields) {
      expect(f.cols * f.rows).toBeGreaterThanOrEqual(f.parcel.lines);
      expect(f.tx).toBeGreaterThanOrEqual(f.x);
      expect(f.tx + f.tw).toBeLessThanOrEqual(f.x + f.w + 1e-9);
      expect(f.ty + f.th).toBeLessThanOrEqual(f.y + f.h + 1e-9);
      expect(f.cw).toBeLessThanOrEqual(1.5 * layout.typical + 1e-12);
      expect(f.cw * LEADING * 1300).toBeLessThanOrEqual(HIGHEST_LINE + 1e-9);
    }
  });
  it("is the same for the same files", () => {
    expect(lay(plantForest(200))).toEqual(lay(plantForest(200)));
  });
  it("copes with one file, one folder and nothing at all", () => {
    expect(lay(plant(filesOf([{ path: "a.ts", lines: 1 }]))).fields).toHaveLength(1);
    const one = lay(
      plant(
        filesOf([
          { path: "a/b/c.ts", lines: 9 },
          { path: "a/b/d.ts", lines: 9 },
        ]),
      ),
    );
    expect(one.fields).toHaveLength(2);
    const none = lay(plant(filesOf([])));
    expect([none.fields, none.folders]).toEqual([[], []]);
  });
  it("lays out 50,000 files", () => {
    expect(lay(plantForest(50_000)).fields).toHaveLength(50_000);
  });
  it("makes a tiny repository a small island", () => {
    const tiny = landWidth(plant(filesOf([{ path: "a", lines: 20 }])), 1300, 0.6);
    expect(tiny).toBeLessThan(500);
    expect(landWidth(plantForest(500), 1300, 0.6)).toBe(1300);
  });
});
