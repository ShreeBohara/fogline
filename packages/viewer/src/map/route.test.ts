import { expect, it } from "vitest";
import { readRoute, routeHash } from "./route";

it("reopens an exact file and line with URL metacharacters and Unicode", () => {
  const r = {
    ...readRoute(""),
    folder: "x#y/",
    range: JSON.stringify([["x#y/", "?a&你.ts", "z#.ts"]]),
    file: "x#y/?a&b你.ts",
    line: 35,
    kind: "parsons" as const,
    month: "2022-04",
    generated: true,
    wrap: true,
    colour: "author" as const,
  };
  expect(readRoute(routeHash(r))).toEqual(r);
  expect(readRoute("#layer=__proto__&line=-2").layer).toBe("fog");
  expect(readRoute("#file=source.py&kind=unknown").kind).toBe("");
  expect(readRoute("#kind=refix").kind).toBe("");
});

it("links both dependency endpoints while keeping the reader’s scope and camera", () => {
  const route = {
    ...readRoute(""),
    file: "lib/main.py",
    panel: "structure" as const,
    outline: "imports" as const,
    folder: "lib",
    camera: "2,-0.2,-0.3",
    outlineFilter: "types/é&A",
    outlinePage: 3,
    outlineRow: 17,
    connection: "api/units.py",
    connectionCamera: "4,-1.2,-0.8",
  };
  expect(readRoute(routeHash(route))).toEqual(route);
  const back = { ...route, connection: "" };
  expect(readRoute(routeHash(back))).toEqual({ ...back, connectionCamera: "" });
});
