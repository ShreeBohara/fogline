import { describe, expect, it } from "vitest";
import { ENTRIES_WIDE, LEVELS, placeFurrows, plantFurrows } from "./furrows";
import { layOut } from "./layout";
import { plant } from "./parcels";
import { filesOf, landOf } from "./sample";

const shape = (lines: Array<[number, number]>) => btoa(String.fromCharCode(...lines.flat()));

describe("the tables of furrows", () => {
  const files = filesOf([
    { path: "a.ts", lines: 4 },
    { path: "b.ts", lines: 130 },
    { path: "made.ts", lines: 7, flags: 2 },
  ]);
  const land = landOf([
    {
      spans: [2, 3, 1, 2, 1, 0],
      shape: shape([
        [0, 10],
        [4, 30],
        [0, 0],
        [2, 20],
      ]),
    },
    { spans: [130, 3] },
    { spans: [7, 0] },
  ]);
  const { fields } = layOut(plant(files), 0.6, 1300, () => 80);
  const place = placeFurrows(fields, files.n);
  const furrows = plantFurrows(files, land, place, () => 50);
  const entry = (file: number, level: number, i: number) => {
    const at = 4 * ((furrows.starts[level] ?? 0) + (place.first[file] ?? 0) / 2 ** level + i);
    const [start = 0, end = 0, ground = 0] = furrows.bytes.slice(at, at + 3);
    return { start: start / 2, end: end / 2, fog: ground >> 4, haze: ground & 15 };
  };

  it("hold where every line begins and ends, and its ground", () => {
    expect(entry(0, 0, 0)).toEqual({ start: 0, end: 10, fog: 15, haze: 0 });
    expect(entry(0, 0, 1)).toEqual({ start: 4, end: 30, fog: 15, haze: 0 });
    expect(entry(0, 0, 3)).toEqual({ start: 2, end: 20, fog: 0, haze: 0 });
  });
  it("leave an empty line empty", () => {
    expect(entry(0, 0, 2)).toMatchObject({ start: 0, end: 0 });
  });
  it("put two lines into one furrow further up", () => {
    expect(entry(0, 1, 0)).toEqual({ start: 2, end: 20, fog: 15, haze: 0 });
  });
  it("draw even furrows when the length of the lines is not known", () => {
    expect(entry(1, 0, 129)).toEqual({ start: 0, end: 50, fog: 15, haze: 0 });
    expect(entry(1, LEVELS - 1, 0)).toMatchObject({ fog: 15 });
  });
  it("give every drawn file a place of its own, and none to the others", () => {
    expect(place.first[2]).toBe(-1);
    expect(place.first[0]).toBe(0);
    expect(place.first[1]).toBe(128);
  });
  it("leave out the finest table rather than fail when there are too many lines", () => {
    const small = plantFurrows(files, land, place, () => 50, 0.3);
    expect(small.finest).toBeGreaterThan(0);
    expect(small.bytes.length).toBeLessThanOrEqual(4 * ENTRIES_WIDE);
  });
});
