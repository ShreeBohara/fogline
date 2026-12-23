import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NamePainter } from "./namePainter";
import type { Name } from "./names";

const LETTER = 7;

/** A canvas that draws nothing, but remembers which text was written on it. */
class FakeCanvas {
  width = 0;
  height = 0;
  text = "";
  /** What was painted onto it since it was last cleared: the pictures of names. */
  painted: { text: string; width: number; y: number; alpha: number }[] = [];
  getContext() {
    const context = {
      globalAlpha: 1,
      measureText: (text: string) => ({ width: text.length * LETTER }),
      createRadialGradient: () => ({ addColorStop() {} }),
      fillText: (text: string) => {
        this.text = text;
      },
      clearRect: () => {
        this.painted = [];
      },
      drawImage: ({ text, width, height }: FakeCanvas, _x: number, y: number) =>
        this.painted.push({ text, width, y: y + height / 2, alpha: context.globalAlpha }),
      ...{ setTransform() {}, save() {}, restore() {}, scale() {}, fillRect() {} },
    };
    return context;
  }
}

const nameOf = (text: string, more: Partial<Name> = {}): Name => ({
  ...{ key: "a", wish: "a", text, x: 200, y: 100, aside: 0, w: text.length * LETTER },
  ...{ font: "10px x", size: 10, weight: 1, room: 999, folder: false },
  ...more,
});

describe("the painter of names", () => {
  beforeEach(() => vi.stubGlobal("document", { createElement: () => new FakeCanvas() }));
  afterEach(() => vi.unstubAllGlobals());

  const setUp = () => {
    const canvas = new FakeCanvas();
    const painter = new NamePainter(canvas as unknown as HTMLCanvasElement);
    /** Paints one frame of 20 ms. */
    const paint = (names: Name[], place = { x: 200, y: 100 }) => {
      painter.paint(names, (wish) => (wish === "a" ? place : undefined), 0.02, 1, true);
      return canvas.painted;
    };
    return paint;
  };

  it("never uses a picture that is narrower than the text", () => {
    const paint = setUp();
    const short = nameOf("child-process…");
    const whole = nameOf("child-process-windows-hide.test.ts");
    // It fades out while there is already room for all of it, and then it comes back whole.
    const { w: _, ...wish } = whole; // Only a chosen name has been measured.
    const frames = [paint([short]), paint([], wish), paint([], wish), paint([whole])];
    for (const [name] of frames)
      expect(name?.width).toBeGreaterThanOrEqual((name?.text.length ?? 0) * LETTER);
    expect(frames.map(([name]) => name?.text)).toEqual([
      ...[short.text, short.text, short.text],
      whole.text,
    ]);
  });

  it("lets a name that moved aside fade out where it is, and move with the land", () => {
    const paint = setUp();
    const [before] = paint([nameOf("island", { key: "a 1", y: 60, aside: -40 })]);
    const [after] = paint([], { x: 200, y: 110 });
    expect(before?.y).toBe(60);
    expect(after?.y).toBe(70);
    expect(after?.alpha).toBeLessThan(before?.alpha ?? 0);
  });
});
