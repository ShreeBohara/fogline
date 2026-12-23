import { describe, expect, it } from "vitest";
import { CalmNames } from "./calmNames";
import type { Measure, Wish } from "./names";

const measure: Measure = (_font, text) => text.length * 6;
const wish = (text: string, x: number, more: Partial<Wish> = {}): Wish => ({
  ...{
    key: text,
    text,
    x,
    y: 100,
    weight: 1,
    font: "10px x",
    size: 10,
    room: 999,
    spare: 999,
    folder: false,
  },
  ...more,
});

/** Shows one frame of 0.05 seconds after another and gives back the names in the last one. */
const setUp = () => {
  const calm = new CalmNames();
  const show = (list: Wish[], frames = 1, moving = true) => {
    let names: string[] = [];
    for (let i = 0; i < frames; i++)
      names = calm.next(list, [], [400, 300], measure, 0.05, moving).map((n) => n.text);
    return names;
  };
  return { calm, show };
};

describe("calm names", () => {
  it("appear only when their place has been free for a moment", () => {
    const { calm, show } = setUp();
    expect(show([wish("new", 200)], 3)).toEqual([]);
    expect(calm.isWaiting()).toBe(true);
    // Its place was gone for one frame, so it begins to wait anew.
    show([]);
    expect(show([wish("new", 200)], 3)).toEqual([]);
    expect(show([wish("new", 200)], 2)).toEqual(["new"]);
    expect(calm.isWaiting()).toBe(false);
  });

  it("are there at once in the first picture and without motion", () => {
    const names = new CalmNames().next([wish("a", 200)], [], [400, 300], measure, Infinity, false);
    expect(names.map((n) => n.text)).toEqual(["a"]);
  });

  it("don't appear while they are about to leave the window", () => {
    const { show } = setUp();
    for (let x = 250; x < 360; x += 10) expect(show([wish("leaving", x)])).toEqual([]);
    // Once the map stands still it may come.
    expect(show([wish("leaving", 360)], 1, false)).toEqual(["leaving"]);
  });

  it("don't appear while their field is about to become too small", () => {
    const { show } = setUp();
    for (let room = 72; room > 32; room -= 3)
      expect(show([wish("small", 200, { room })])).toEqual([]);
    expect(show([wish("small", 200, { room: 33 })], 5, false)).toEqual(["small"]);
  });

  it("only make way for a clearly larger name, and not right after they came", () => {
    const { show } = setUp();
    const old = wish("old", 200);
    show([old], 6);
    expect(show([old, wish("a bit larger", 205, { weight: 1.8 })], 20)).toEqual(["old"]);
    expect(show([old, wish("much larger", 205, { weight: 3 })], 3)).toEqual(["old"]);
    expect(show([old, wish("much larger", 205, { weight: 3 })], 3)).toEqual(["much larger"]);
  });

  it("fade out where they are instead of jumping to another place of their field", () => {
    const { calm, show } = setUp();
    const at = (y: number) => [wish("island", 200, { y, others: [-60, 60] })];
    show(at(200), 6);
    expect(calm.names()[0]?.place).toBe(0);
    // It has come too close to the lower edge, and there is room 60 pixels further up.
    expect(show(at(290))).toEqual([]);
    expect(show(at(290), 3)).toEqual([]);
    expect(show(at(290), 2)).toEqual(["island"]);
    expect(calm.names()[0]?.place).toBe(1);
  });

  it("change their place at once where nothing fades", () => {
    const calm = new CalmNames();
    for (const y of [200, 290]) {
      const list = [wish("island", 200, { y, others: [-60, 60] })];
      expect(calm.next(list, [], [400, 300], measure, Infinity, false)).toHaveLength(1);
    }
    expect(calm.names()[0]?.place).toBe(1);
  });

  it("keep a shortened text until the whole name has room", () => {
    const { show } = setUp();
    const at = (room: number) => [wish("a-very-long-file-name.ts", 200, { room, apart: [0, 0] })];
    const [short] = show(at(60), 20, false);
    expect(short).toMatch(/…$/);
    for (let room = 60; room < 144; room += 4) expect(show(at(room))).toEqual([short]);
    expect(show(at(150))).toEqual(["a-very-long-file-name.ts"]);
  });

  it("leave when they lose their room on the way up, and are cut only once, at rest", () => {
    const { show } = setUp();
    const whole = "a-very-long-file-name.ts";
    const at = (room: number) => [wish(whole, 200, { room, apart: [0, 0] })];
    expect(show(at(150), 10)).toEqual([whole]);
    expect(show(at(140))).toEqual([whole]); // A little over its room is fine for a name that is there.
    for (let room = 130; room > 60; room -= 4) expect(show(at(room), 2)).toEqual([]);
    expect(show(at(60), 10, false)).toEqual(["a-very…"]);
  });
});
