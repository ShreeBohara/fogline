import { describe, expect, it } from "vitest";
import { Pace, QUALITIES } from "./quality";

const feed = (pace: Pace, ms: number, frames: number) => {
  let changes = 0;
  for (let i = 0; i < frames; i++) if (pace.add(ms)) changes++;
  return changes;
};

describe("the quality of the drawing", () => {
  it("stays at its best when frames are fast", () => {
    const pace = new Pace();
    expect(feed(pace, 16.7, 500)).toBe(0);
    expect(pace.level).toBe(0);
  });
  it("goes down step by step while that helps", () => {
    const pace = new Pace();
    feed(pace, 60, 40);
    expect(pace.level).toBe(1);
    feed(pace, 35, 30);
    expect(pace.level).toBe(2);
    feed(pace, 25, 40);
    expect(pace.level).toBe(QUALITIES.length - 1);
  });
  it("takes a step back that didn't help, and leaves it there", () => {
    const pace = new Pace();
    feed(pace, 50, 30);
    expect(pace.level).toBe(1);
    feed(pace, 50, 300);
    expect(pace.level).toBe(0);
  });
  it("doesn't mind a pause or a single hiccup", () => {
    const pace = new Pace();
    for (let i = 0; i < 20; i++) {
      feed(pace, 16.7, 30);
      pace.add(5000);
      pace.add(120);
    }
    expect(pace.level).toBe(0);
  });
  it("notices a computer that needs a second for every frame", () => {
    const pace = new Pace();
    feed(pace, 1000, 6);
    expect(pace.level).toBe(QUALITIES.length - 1);
  });
});
