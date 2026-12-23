import { describe, expect, it } from "vitest";
import { frame, lensAt, stageFor, toScreen } from "./camera";
import { layOut } from "./layout";
import { type Box, boxOf, choose, type Measure, shorten, type Wish, wishes } from "./names";
import { plantForest } from "./sample";

// About as wide as real letters. The browser tests measure the real ones.
const measure: Measure = (font, text) => {
  const size = Number(/([\d.]+)px/.exec(font)?.[1]);
  return text.length * size * 0.55;
};
const touch = (a: Box, b: Box) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const wish = (text: string, x: number, y: number, weight: number, more = {}): Wish => ({
  ...{
    key: text,
    text,
    x,
    y,
    weight,
    font: "10px x",
    size: 10,
    room: 999,
    spare: 999,
    folder: true,
  },
  ...more,
});
const texts = (list: Wish[], taken: Box[] = []) =>
  choose(list, taken, [400, 300], measure).map((n) => n.text);

describe("names", () => {
  it("let the larger one stay when two would touch", () => {
    expect(texts([wish("small", 100, 100, 1), wish("large", 110, 104, 5)])).toEqual(["large"]);
    expect(texts([wish("left", 60, 100, 1), wish("right", 300, 100, 5)])).toEqual([
      "right",
      "left",
    ]);
  });
  it("stay away from the edge and from words of the page instead of being cut off", () => {
    expect(texts([wish("at the edge", 10, 100, 1)])).toEqual([]);
    expect(texts([wish("under words", 200, 20, 1)], [[100, 0, 300, 30]])).toEqual([]);
  });
  it("stay away when there is not enough room for the whole name", () => {
    expect(texts([wish("too long for its field", 200, 100, 1, { room: 40 })])).toEqual([]);
  });
  it("are shortened if they may be, at the end of a word where that costs little", () => {
    const to = (letters: number) => (text: string) => text.length <= letters;
    expect(shorten("short.ts", to(12))).toBe("short.ts");
    expect(shorten("method-call-owner-class.test.ts", to(14))).toBe("method-call…");
    expect(shorten("explore-diagnostics.test.ts", to(13))).toBe("explore-diag…");
    expect(shorten("internationalization.py", to(12))).toBe("internation…");
    // The word "test" alone would say too little.
    expect(shorten("test_multitablemodels.py", to(12))).toBe("test_multit…");
    expect(shorten("anything-at-all.ts", to(5))).toBe(null);
    // Never through the middle of an emoji or between a letter and its accent.
    expect(shorten("🚀".repeat(9), to(15))).toBe(`${"🚀".repeat(7)}…`);
    expect(shorten("e\u0301".repeat(9), to(14))).toBe(`${"e\u0301".repeat(6)}…`);
  });
  it("leave the fields next to a shortened name without one, but not a whole name", () => {
    const long = (key: string, x: number, weight: number) =>
      wish(`${key}-is-far-too-long.ts`, x, 100, weight, { room: 60, apart: [50, 50] });
    const row = [long("first", 80, 3), long("second", 170, 2), long("third", 300, 1)];
    expect(texts(row)).toEqual(["first-is…", "third-is…"]);
    // A whole name chooses first, however small its field is.
    expect(texts([...row, wish("a.ts", 80, 100, 0)])).toEqual(["a.ts", "third-is…"]);
  });
  it("move aside for a larger name if they can", () => {
    const list = [wish("group", 200, 100, 9), wish("island", 200, 100, 1, { others: [-40, 40] })];
    const names = choose(list, [], [400, 300], measure);
    expect(names.map((n) => [n.text, n.y])).toEqual([
      ["group", 100],
      ["island", 60],
    ]);
  });
  it("of a group take the width of the line over its islands, so nothing crosses it", () => {
    const list = [wish("group", 200, 100, 9, { span: 300 }), wish("island", 80, 104, 1)];
    expect(texts(list)).toEqual(["group"]);
    expect(texts([...list, wish("below", 80, 150, 1)])).toEqual(["group", "below"]);
  });
  it("don't depend on the order they come in", () => {
    const list = [wish("a", 100, 100, 1), wish("b", 104, 100, 1), wish("c", 200, 200, 1)];
    expect(texts([...list].reverse())).toEqual(texts([...list]));
  });

  it.each([
    [1440, 900],
    [390, 844],
  ])("never touch each other on the way down at %i x %i", (w, h) => {
    const root = plantForest(900);
    const { aspect, pixels } = frame(w, h);
    const layout = layOut(root, aspect, pixels, () => 80);
    const stage = stageFor(w, h, pixels, layout);
    let shown = 0;
    for (let z = stage.home.z; z < stage.flat + 1; z += 0.25) {
      const camera = z === stage.home.z ? stage.home : { x: 0.4, y: 0.4 * aspect, z };
      const lens = lensAt(z, stage);
      const list = wishes(
        layout,
        stage,
        lens,
        (x, y) => toScreen(x, y, camera, lens, stage),
        { x: w / 2, y: h / 2, here: true, moving: false },
        measure,
      );
      const boxes = choose(list, [], [w, h], measure).map((n) => boxOf(n));
      shown += boxes.length;
      boxes.forEach((a, i) => {
        expect(a[0]).toBeGreaterThanOrEqual(0);
        expect(a[1]).toBeGreaterThanOrEqual(0);
        expect(a[2]).toBeLessThanOrEqual(w);
        expect(a[3]).toBeLessThanOrEqual(h);
        for (const b of boxes.slice(i + 1)) expect(touch(a, b)).toBe(false);
      });
    }
    expect(shown).toBeGreaterThan(20);
  });
});
