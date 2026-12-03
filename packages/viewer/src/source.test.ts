import { expect, it } from "vitest";
import { originAt, readSource } from "./source";

const commit = "c".repeat(40);
it("preserves blank lines, CRLF, and the unterminated final line", () => {
  const r = [
    { first: 1, last: 2, class: "unsigned", author: 1, commit },
    { first: 3, last: 3, class: "human", author: 2, commit },
  ];
  const identity = { head: commit, id: 2 };
  const v = readSource(
    { ...identity, text: "a\r\n\nb", ranges: r },
    { ...identity, count: 3, history: true },
  );
  expect("lines" in v && v.lines).toEqual(["a\r", "", "b"]);
  expect(originAt(r as Parameters<typeof originAt>[0], 3)?.class).toBe("human");
  expect(() =>
    readSource(
      { ...identity, text: "a\n\n", ranges: [] },
      { ...identity, count: 2, history: true },
    ),
  ).toThrow("every line");
});

it("rejects a swapped same-length file and a stale refusal before showing their contents", () => {
  const expected = { head: commit, id: 2, count: 1, history: false };
  const sample = { head: commit, id: 2, text: "content", ranges: [] };
  expect(() => readSource({ ...sample, id: 3 }, expected)).toThrow("different file or revision");
  expect(() => readSource({ ...sample, head: "a".repeat(40) }, expected)).toThrow(
    "different file or revision",
  );
  expect(() => readSource({ head: commit, id: 3, reason: "unavailable" }, expected)).toThrow(
    "different file or revision",
  );
  expect(() => readSource({ id: 2, reason: "unavailable" }, expected)).toThrow(
    "different file or revision",
  );
});

it("rejects source exported with history beside a no-history manifest", () => {
  const pinned = { head: commit, id: 1 };
  const body = {
    ...pinned,
    text: "code",
    ranges: [{ first: 1, last: 1, class: "unsigned", author: 1, commit }],
  };
  expect(() => readSource(body, { ...pinned, count: 1, history: false })).toThrow(
    "without history",
  );
});
