import { describe, expect, it } from "vitest";
import { factsFromCounts, factsFromLand, type GroundFacts, type Tally } from "./ground";
import { filesOf, landOf } from "./sample";
import { details, percent, sentence, spoken } from "./words";

const usual = { reading: false, failed: false, withoutHistory: false };
const say = (facts: GroundFacts, when = usual) => spoken(sentence(facts, when));
/** A repository of one file with this many clear, hazy and foggy lines. */
const of = ([clear, haze, fog]: Tally): GroundFacts =>
  factsFromLand(
    filesOf([{ path: "a", lines: clear + haze + fog }]),
    landOf([{ spans: [clear, 0, haze, 2, fog, 3] }]),
  );

describe("the sentence at the top", () => {
  it("works its number out from the lines in the bundle", () => {
    // 41 of the 50 drawn lines come from commit 3, which is agent-attributed. The 900 lines of
    // the generated file don't count, because the map doesn't draw it.
    const files = filesOf([
      { path: "a.ts", lines: 30 },
      { path: "b.ts", lines: 20 },
      { path: "made.ts", lines: 900, flags: 2 },
    ]);
    const land = landOf([{ spans: [9, 2, 21, 3] }, { spans: [20, 3] }, { spans: [900, 0] }]);
    expect(say(factsFromLand(files, land))).toBe(
      "82% of this code came from commits marked by an AI agent. None of it is cleared yet.",
    );
  });
  it("says what most of the picture shows", () => {
    expect(say(of([75, 25, 0]))).toBe(
      "75% of this code was last changed before GitHub Copilot came out. For the rest, nobody can tell.",
    );
    expect(say(of([22, 78, 0]))).toBe(
      "For 78% of this code, nobody can tell whether an AI agent helped.",
    );
    expect(say(of([80, 15, 5]))).toBe(
      "80% of this code was last changed before GitHub Copilot came out. An AI agent marked the commits behind 5%.",
    );
    expect(say(of([10, 80, 10]))).toBe(
      "For 80% of this code, nobody can tell whether an AI agent helped. An AI agent marked the commits behind 10%.",
    );
  });
  it("speaks of all and none only when that is exactly true", () => {
    expect(say(of([0, 0, 9]))).toMatch(/^All of this code came from commits marked/);
    expect(say(of([9, 0, 0]))).toBe(
      "All of this code was last changed before GitHub Copilot came out.",
    );
    expect(say(of([0, 9, 0]))).toBe(
      "Nobody can tell whether an AI agent helped with any of this code.",
    );
    expect(say(of([0, 1, 999]))).toMatch(/^>99% of this code/);
  });
  it("doesn't speak of dates when the bundle has none", () => {
    const files = filesOf([{ path: "a", lines: 10 }]);
    expect(say(factsFromCounts({ ...files, surviving_agent: [4] }))).toBe(
      "40% of this code came from commits marked by an AI agent. The rest carries no mark.",
    );
    expect(say(factsFromCounts({ ...files, surviving_agent: [0] }))).toBe(
      "No line of this code comes from a commit marked by an AI agent.",
    );
    // The bundle should have them, but its land.json is damaged.
    const lost = { ...factsFromCounts({ ...files, surviving_agent: [4] }), datesLost: true };
    expect(say(lost)).toBe(
      "40% of this code came from commits marked by an AI agent. The rest carries no mark. The dates of the lines could not be read.",
    );
  });
  it("says what is missing instead of a number", () => {
    const facts = of([0, 10, 0]);
    expect(say(facts, { ...usual, reading: true })).toMatch(/^Still reading the history/);
    expect(say(facts, { ...usual, failed: true })).toMatch(/could not be read/);
    const stopped = { ...usual, failed: true, stopped: true };
    expect(say(facts, stopped)).toMatch(/^Kenmap stopped .* Start it again/);
    expect(say(facts, { ...usual, withoutHistory: true })).toMatch(/without the history/);
    expect(say(factsFromCounts(filesOf([{ path: "a", lines: 1 }])))).toMatch(/doesn’t hold/);
    expect(say(factsFromCounts(filesOf([])))).toMatch(/no text/);
  });
  it("never says who wrote the code", () => {
    for (const tally of [
      [9, 0, 0],
      [5, 5, 0],
      [1, 1, 8],
      [0, 9, 1],
    ] as Tally[])
      expect(say(of(tally))).not.toMatch(/wrote|written|person|human/i);
  });
});

describe("numbers", () => {
  it("round to whole percent without hiding a remainder", () => {
    expect([percent(0, 9), percent(1, 9), percent(9, 9)]).toEqual(["0%", "11%", "100%"]);
    expect([percent(1, 1000), percent(999, 1000)]).toEqual(["<1%", ">99%"]);
  });
  it("name the ground of a file", () => {
    expect(details(9225, [0, 2675, 6550])).toBe("9,225 lines · 71% fog · 29% haze");
    expect(details(1, null)).toBe("1 line");
    expect(details(10, [0, 6, 4], true)).toBe("10 lines · 40% fog · 60% without a mark");
  });
});
