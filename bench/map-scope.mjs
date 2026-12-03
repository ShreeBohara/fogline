// Compare the area allocated by the production layout with a raw line-count treemap.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { tree } from "../packages/viewer/src/map/layout.ts";

const binary = resolve(process.argv[2] ?? "target/release/fogline");
const corpus = resolve(process.argv[3] ?? "bench/repos");
const pins = readFileSync(new URL("./corpus.toml", import.meta.url), "utf8");
const tmp = mkdtempSync(join(tmpdir(), "fogline-map-scope-"));
try {
  for (const [, name, head] of pins.matchAll(/^(\w+) = "([a-f0-9]{40})"/gm)) {
    const out = join(tmp, name);
    execFileSync(
      binary,
      ["scan", join(corpus, name), "--history", "none", "--out", out, "--json"],
      { stdio: "pipe" },
    );
    const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8"));
    assert.equal(manifest.repo.head.sha, head);
    const files = JSON.parse(readFileSync(join(out, "files.json"), "utf8"));
    const initial = tree(files, false, true);
    const included = tree(files, true, true);
    const raw = tree(files, true, false);
    const parsers = files.path.flatMap((path, i) =>
      (path.endsWith("/parser.c") || path === "parser.c") && files.flags[i] & 2 ? [i] : [],
    );
    const largestFour = parsers
      .map((i) => files.lines[i])
      .sort((a, b) => b - a)
      .slice(0, 4);
    const fourLines = largestFour.reduce((sum, n) => sum + n, 0);
    const lines = parsers.reduce((n, i) => n + files.lines[i], 0);
    const weight = parsers.reduce((n, i) => n + Math.sqrt(files.lines[i]), 0);
    console.log(
      JSON.stringify({
        name,
        head,
        tracked: files.n,
        mapped: initial.files,
        allText: included.files,
        generatedParsers: parsers.length,
        parserLines: lines,
        largestFourRawPercent: +((100 * fourLines) / raw.weight).toFixed(2),
        rawLinePercent: +((100 * lines) / raw.weight).toFixed(2),
        includedAreaPercent: +((100 * weight) / included.weight).toFixed(2),
      }),
    );
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
