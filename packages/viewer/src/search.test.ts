import { expect, test } from "vitest";
import { type Destination, matches } from "./Search";

test("a path suffix prefers the shallow file, even after forty deeper matches and their symbols", () => {
  const file = (path: string): Destination => ({
    path,
    folder: false,
    name: "__init__.py",
    kind: "File",
  });
  const deeper = Array.from({ length: 48 }, (_, i) =>
    file(`django/contrib/app${i}/db/__init__.py`),
  );
  const direct = file("django/db/__init__.py");
  const symbol = { ...direct, name: "reset_queries", line: 47, kind: "function" };
  const items = [...deeper, symbol, direct];
  expect(matches(items, "db/__init__.py")[0]).toBe(direct);
  expect(matches(items, "django/db/__init__.py")[0]).toBe(direct);
  expect(matches(items, "django/contrib/app0/db/__init__.py")[0]).toBe(deeper[0]);
  expect(matches(items, "reset_queries")[0]).toBe(symbol);
  expect(matches(items, "db/__init__.py")).toHaveLength(40);
});
