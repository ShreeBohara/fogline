import { describe, expect, it } from "vitest";
import {
  type Camera,
  DEEPEST_LINE,
  deepest,
  FLAT_LINE,
  frame,
  holding,
  lensAt,
  route,
  stageFor,
  toLand,
  toScreen,
} from "./camera";
import { LEADING, layOut } from "./layout";
import { plantForest } from "./sample";

const root = plantForest(400);
const viewOf = (w: number, h: number) => {
  const { aspect, pixels } = frame(w, h);
  const layout = layOut(root, aspect, pixels, () => 80);
  return { layout, stage: stageFor(w, h, pixels, layout) };
};
const sizes: Array<[number, number]> = [
  [1440, 900],
  [390, 844],
  [1024, 700],
  [320, 640],
];

describe.each(sizes)("the camera at %i x %i", (w, h) => {
  const { layout, stage } = viewOf(w, h);

  it("shows the whole land at home, between the sentence and the legend", () => {
    const lens = lensAt(stage.home.z, stage);
    for (const [x, y] of [
      [0, 0],
      [1, 0],
      [0, layout.aspect],
      [1, layout.aspect],
      [0.5, 0],
      [0.5, layout.aspect],
    ] as const) {
      const [px, py] = toScreen(x, y, stage.home, lens, stage);
      expect(px).toBeGreaterThan(0);
      expect(px).toBeLessThan(w);
      expect(py).toBeGreaterThan(0.14 * h);
      expect(py).toBeLessThan(0.91 * h);
    }
  });
  it("finds the place under a point, and the point of a place", () => {
    for (const z of [stage.home.z, stage.home.z + 1, stage.flat, stage.flat + 1]) {
      const camera: Camera = { x: 0.4, y: 0.5 * layout.aspect, z };
      const lens = lensAt(z, stage);
      for (const [px, py] of [
        [w / 2, h / 2],
        [0.1 * w, 0.8 * h],
        [0.9 * w, 0.3 * h],
      ] as const) {
        const [x, y] = toLand(px, py, camera, lens, stage);
        const [qx, qy] = toScreen(x, y, camera, lens, stage);
        expect(Math.hypot(qx - px, qy - py)).toBeLessThan(0.05);
      }
    }
  });
  it("keeps the place under the pointer while it zooms", () => {
    for (let z = stage.home.z; z < stage.flat + 1; z += 0.3) {
      const camera = holding(0.3, 0.2, 200, 300, z, stage);
      const [px, py] = toScreen(0.3, 0.2, camera, lensAt(z, stage), stage);
      expect(Math.hypot(px - 200, py - 300)).toBeLessThan(0.05);
    }
  });
  it("is flat, without tilt and bend, before any line is 8 px high", () => {
    const flat = lensAt(stage.flat, stage);
    expect([flat.tilt, flat.bend]).toEqual([0, 0]);
    const highest = Math.max(...layout.fields.map((f) => f.cw)) * LEADING;
    expect(highest * 2 ** stage.flat).toBeCloseTo(FLAT_LINE, 5);
    expect(FLAT_LINE).toBeLessThan(8);
    // From there on one place is one pixel position times a number, which real text needs.
    const at = (x: number, y: number) =>
      toScreen(x, y, { x: 0.5, y: 0.3, z: stage.flat }, flat, stage);
    expect(at(0.6, 0.4)[2]).toBe(1);
    expect(at(0.6, 0.4)[0] - at(0.5, 0.4)[0]).toBeCloseTo(0.1 * 2 ** stage.flat, 6);
  });
  it("goes down until a line is about 8 px high", () => {
    for (const f of layout.fields)
      expect(f.cw * LEADING * 2 ** deepest(f.cw, stage)).toBeCloseTo(DEEPEST_LINE, 5);
  });
});

describe("a flight", () => {
  const from = { x: 0.5, y: 0.3, z: 10 };
  it("begins and ends where it should", () => {
    for (const to of [
      { x: 0.8, y: 0.1, z: 14 },
      { x: 0.5, y: 0.3, z: 13 },
      { x: 0.1, y: 0.5, z: 10 },
    ]) {
      const path = route(from, to, 1440);
      for (const [t, end] of [
        [0, from],
        [1, to],
      ] as const) {
        const camera = path.at(t);
        expect(camera.x).toBeCloseTo(end.x, 6);
        expect(camera.y).toBeCloseTo(end.y, 6);
        expect(camera.z).toBeCloseTo(end.z, 6);
      }
      expect(path.length).toBeGreaterThan(0);
    }
  });
  it("rises on the way between two places that are far apart", () => {
    const path = route({ x: 0.1, y: 0.3, z: 14 }, { x: 0.9, y: 0.3, z: 14 }, 1440);
    expect(path.at(0.5).z).toBeLessThan(12.5);
  });
});
