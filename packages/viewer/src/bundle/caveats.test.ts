import { expect, it } from "vitest";
import source from "../../../../crates/fogline-core/src/caveats.rs?raw";
import caveats from "./caveats.json";

it("uses every caveat id and sentence defined by the engine", () => {
  const rust = source.replace(/\\\n\s*/g, "").replaceAll('\\"', '"');
  const ids = [...rust.matchAll(/Caveat::\w+ => "([a-z_]+)"/g)].map((match) => match[1]);
  expect(Object.keys(caveats)).toEqual(ids);
  for (const sentence of Object.values(caveats)) expect(rust).toContain(sentence);
});
