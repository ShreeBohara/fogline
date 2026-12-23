import { describe, expect, it } from "vitest";
import { offersLand, readLand } from "./data";
import { CLEAR, FOG, factsFromCounts, factsFromLand, groundOf, HAZE, isDrawn } from "./ground";
import { BEFORE, filesOf, landOf } from "./sample";

describe("the rule for one line", () => {
  it("is fog for a commit with an agent's mark, whatever its date", () => {
    expect(groundOf(2, BEFORE - 1, BEFORE)).toBe(FOG);
    expect(groundOf(2, BEFORE + 1, BEFORE)).toBe(FOG);
  });
  it("is clear only for commits older than Copilot, with no mark or a bot's", () => {
    expect(groundOf(0, BEFORE - 1, BEFORE)).toBe(CLEAR);
    expect(groundOf(1, BEFORE - 1, BEFORE)).toBe(CLEAR);
    expect(groundOf(0, BEFORE, BEFORE)).toBe(HAZE);
    expect(groundOf(1, BEFORE, BEFORE)).toBe(HAZE);
  });
  it("is haze without a readable date, unless an agent left its mark", () => {
    expect(groundOf(0, 0, BEFORE)).toBe(HAZE);
    expect(groundOf(1, 0, BEFORE)).toBe(HAZE);
    expect(groundOf(2, 0, BEFORE)).toBe(FOG);
  });
  it("is haze behind the edge of a shallow clone, because the date there is not the line's", () => {
    expect(groundOf(3, BEFORE - 1, BEFORE)).toBe(HAZE);
  });
});

describe("facts", () => {
  const files = filesOf([
    { path: "a.ts", lines: 10 },
    { path: "made.ts", lines: 50, flags: 2 },
    { path: "b.ts", lines: 5 },
    { path: "empty.ts", lines: 0 },
  ]);
  const land = landOf([
    { spans: [2, 0, 1, 1, 3, 2, 4, 3] },
    { spans: [50, 3] },
    { spans: [5, 4] },
    { spans: [] },
  ]);

  it("count every line of the drawn files once", () => {
    const facts = factsFromLand(files, land);
    expect(facts.files[0]).toEqual([3, 3, 4]);
    // The generated file has facts of its own, but it isn't drawn and doesn't count.
    expect(facts.files[1]).toEqual([0, 0, 50]);
    expect(facts.total).toEqual([3, 8, 4]);
  });
  it("fall back to the counts per file, and never call a line clear without a date", () => {
    const facts = factsFromCounts({ ...files, surviving_agent: [4, 50, 9, 0] });
    expect(facts.source).toBe("counts");
    expect(facts.files[0]).toEqual([0, 6, 4]);
    // A count that is larger than the file can't make more fog than there are lines.
    expect(facts.files[2]).toEqual([0, 0, 5]);
    expect(facts.total).toEqual([0, 6, 9]);
  });
  it("say so when nothing is known", () => {
    expect(factsFromCounts(files).source).toBe("none");
  });
  it("leave out binaries, links, generated, vendored and empty files", () => {
    const flags = [0, 1, 2, 4, 8, 16];
    const all = filesOf(flags.map((flag) => ({ path: `${flag}`, lines: 3, flags: flag })));
    expect(flags.map((_, i) => isDrawn(all, i))).toEqual([true, false, false, false, false, true]);
    expect(isDrawn(files, 3)).toBe(false);
  });
});

describe("land.json", () => {
  const files = filesOf([
    { path: "a.ts", lines: 3 },
    { path: "empty.ts", lines: 0 },
    { path: "made.ts", lines: 2, flags: 2 },
  ]);
  const good = () => ({
    ...landOf([]),
    files: [{ spans: [1, 0, 2, 3], shape: "AAECAwQF" }, { spans: [] }, null] as unknown[],
  });

  it("is accepted when it fits the files", () => {
    const land = readLand(good(), files);
    expect(land.files[0]).toEqual({
      spans: [1, 0, 2, 3],
      widths: Uint8Array.from([0, 1, 2, 3, 4, 5]),
    });
    expect(land.files[2]).toBeNull();
  });
  it("is refused when anything in it can't be right", () => {
    const first = (file: unknown) => ({ ...good(), files: [file, null, null] });
    const broken: unknown[] = [
      null,
      { ...good(), schema: "kenmap.land/9" },
      { ...good(), before: "2021" },
      { ...good(), commits: { at: [1], class: [0, 1] } },
      { ...good(), commits: { at: [1, 2, 3, 4], class: [0, 0, 0, 7] } },
      { ...good(), files: good().files.slice(1) },
      first({ spans: [1, 0] }),
      first({ spans: [3, 9] }),
      first({ spans: [3] }),
      first({ spans: [-1, 0, 4, 0] }),
      first({ spans: [3, 0], shape: "AAEC" }),
      // The right length, but a letter that base64 doesn't have.
      first({ spans: [3, 0], shape: "*AECAwQF" }),
      // Nothing about a file that the map draws.
      first(null),
    ];
    for (const value of broken)
      expect(() => readLand(value, files), JSON.stringify(value)).toThrow();
  });
  it("is only fetched when the manifest announces it", () => {
    expect(offersLand({ land: true })).toBe(true);
    expect(offersLand({ land: false })).toBe(false);
    expect(offersLand({})).toBe(false);
  });
});
