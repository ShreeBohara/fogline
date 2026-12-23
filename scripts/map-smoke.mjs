// Compare the embedded site served by a real CLI process with its static
// export. The URL remains in memory. Both invocations scan committed files.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import { makeFixture } from "./scan-smoke.mjs";

const [executable, source = "."] = process.argv.slice(2);
if (!executable) throw Error("Usage: node scripts/map-smoke.mjs <kenmap binary> [repository]");
const binary = resolve(executable);
const scratch = await mkdtemp(join(tmpdir(), "kenmap-map-smoke-"));
const out = join(scratch, "site");
const repo = resolve(source);
try {
  execFileSync(binary, ["export", repo, "--history", "none", "--out", out], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert(!(await readdir(join(out, "bundle"))).includes("land.json"), "no history, no land");
  const assets = await readdir(join(out, "assets"));
  assert(assets.some((name) => name.endsWith(".js")));
  assert(assets.some((name) => name.endsWith(".css")));
  let previous = "";
  for (const args of [["open", repo], [repo]]) {
    const child = spawn(binary, [...args, "--json", "--history", "none", "--no-browser"], {
      stdio: ["ignore", "pipe", "ignore"],
    });
    const closed = once(child, "close");
    const timeout = setTimeout(() => child.kill(), 15000);
    try {
      const reader = createInterface({ input: child.stdout });
      const next = await reader[Symbol.asyncIterator]().next();
      assert(!next.done, "the CLI stopped before announcing the map");
      const { url } = JSON.parse(next.value);
      const location = new URL(url);
      assert.equal(location.hostname, "127.0.0.1");
      assert(/^\/[0-9a-f]{32}\/$/.test(location.pathname));
      assert(location.pathname !== previous);
      previous = location.pathname;
      const paths = [
        "",
        ...assets.map((name) => `assets/${name}`),
        ...["files", "manifest", "timeline", "run", "structure"].map(
          (name) => `bundle/${name}.json`,
        ),
      ];
      for (const path of paths) {
        const dest = new URL(path, url);
        const response = await fetch(dest, { headers: { "Accept-Encoding": "gzip, deflate" } });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert(response.headers.get("content-security-policy")?.includes("default-src 'none'"));
        assert(!response.headers.has("access-control-allow-origin"));
        const body = Buffer.from(await response.arrayBuffer());
        const head = await fetch(dest, {
          method: "HEAD",
          headers: { "Accept-Encoding": "gzip, deflate" },
        });
        assert.equal(head.status, 200);
        assert.equal(head.headers.get("content-length"), response.headers.get("content-length"));
        assert.equal(
          head.headers.get("content-encoding"),
          response.headers.get("content-encoding"),
        );
        if (response.headers.has("content-encoding")) {
          const raw = await fetch(dest, { headers: { "Accept-Encoding": "identity" } });
          assert.equal(raw.headers.get("content-length"), String(body.length));
          assert(!raw.headers.has("content-encoding"));
          assert(Buffer.from(await raw.arrayBuffer()).equals(body));
        } else assert.equal(head.headers.get("content-length"), String(body.length));
        assert.equal((await head.arrayBuffer()).byteLength, 0);
        if (path === "bundle/run.json") assert.equal(JSON.parse(body).processes, 0);
        else if (path === "bundle/manifest.json") {
          const live = JSON.parse(body);
          assert.equal(live.options.source, true);
          delete live.options.source;
          assert.deepEqual(live, JSON.parse(await readFile(join(out, path))));
        } else assert(body.equals(await readFile(join(out, path || "index.html"))), path);
      }
    } finally {
      clearTimeout(timeout);
      child.kill();
      await closed;
    }
  }
  // The live endpoint is bound to this snapshot, even if HEAD moves before
  // the browser asks. Two clients can request the same calculation at once.
  const fixture = join(scratch, "fixture");
  makeFixture(fixture);
  const sampleOrigin = execFileSync("git", ["-C", fixture, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const nestedLine = "export const privateNestedFlag = 813947;";
  await mkdir(join(fixture, "zz", "nested"), { recursive: true });
  await writeFile(join(fixture, "zz", "nested", "private.js"), `${nestedLine}\n`);
  execFileSync("git", ["-C", fixture, "add", "--", "zz/nested/private.js"]);
  execFileSync("git", [
    "-C",
    fixture,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=private@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "--quiet",
    "-m",
    "add nested text",
  ]);
  const headId = execFileSync("git", ["-C", fixture, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const attribution = join(scratch, "trace.json");
  const traceSecret = "private-trace-metadata-must-stay-local";
  const trace = {
    version: "0.1.0",
    id: "fixture-trace",
    timestamp: "2026-01-01T00:00:00Z",
    vcs: { type: "git", revision: headId },
    metadata: { private: traceSecret },
    files: [
      {
        path: "sample.js",
        conversations: [
          {
            contributor: { type: "human" },
            ranges: [
              { start_line: 1, end_line: 1 },
              { start_line: 2, end_line: 2, contributor: { type: "unknown" } },
            ],
          },
        ],
      },
      {
        path: "zz/nested/private.js",
        conversations: [
          { contributor: { type: "human" }, ranges: [{ start_line: 1, end_line: 1 }] },
        ],
      },
    ],
  };
  const invalidSite = join(scratch, "invalid-site");
  const traceExport = ["export", fixture, "--agent-trace", attribution, "--out", invalidSite];
  function rejectsTrace(args, status, reason) {
    const result = spawnSync(binary, args, { encoding: "utf8" });
    assert.equal(result.status, status);
    assert.match(result.stderr, reason);
    assert(!result.stderr.includes(traceSecret));
  }
  const unpinned = { ...trace, vcs: { type: "git", revision: "f".repeat(40) } };
  await writeFile(attribution, JSON.stringify(unpinned));
  rejectsTrace(traceExport, 2, /reachable ancestor/);
  const badRange = structuredClone(trace);
  badRange.files[0].conversations[0].ranges[0].end_line = 100;
  await writeFile(attribution, JSON.stringify(badRange));
  rejectsTrace(traceExport, 1, /range is outside the pinned file/);
  await writeFile(attribution, JSON.stringify(trace));
  rejectsTrace([...traceExport, "--history", "none"], 2, /requires history/);
  assert(!(await readdir(scratch)).includes("invalid-site"));
  const note =
    "sample.js\n  0123456 1-2\nzz/nested/private.js\n  h_0123456789abcd 1\n---\n" +
    JSON.stringify({
      schema_version: "authorship/3.0.0",
      base_commit_sha: headId,
      prompts: { "0123456": {} },
      humans: { h_0123456789abcd: {} },
    });
  const addNote = [
    "-C",
    fixture,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "notes",
    "--ref=refs/notes/ai",
    "add",
    "-f",
    "-m",
  ];
  execFileSync("git", [...addNote, note.replace("authorship/3.0.0", "authorship/99.0.0"), headId]);
  const skipped = join(scratch, "skipped-note");
  const fallback = spawnSync(
    binary,
    ["export", fixture, "--agent-trace", attribution, "--include-source", "--out", skipped],
    { encoding: "utf8" },
  );
  assert.equal(fallback.status, 0, fallback.stderr);
  assert.equal(fallback.stderr.match(/skipped Git AI note/g)?.length, 1);
  assert(fallback.stderr.includes(headId));
  const skippedTimeline = JSON.parse(await readFile(join(skipped, "bundle", "timeline.json")));
  assert.equal(skippedTimeline.regions[0].human_lines, 1);
  assert.equal(skippedTimeline.regions[0].agent_lines, undefined);
  const skippedSource = JSON.parse(await readFile(join(skipped, "bundle", "source", "0.json")));
  assert.equal(skippedSource.ranges[0].evidence, "agent-trace");
  execFileSync("git", [...addNote, note, headId], { stdio: "pipe" });
  const exported = join(scratch, "complete");
  execFileSync(binary, ["export", fixture, "--agent-trace", attribution, "--out", exported]);
  const saved = JSON.parse(await readFile(join(exported, "bundle", "files.json")));
  assert.deepEqual(saved.surviving_agent, [0, 0]);
  assert.deepEqual(saved.surviving_automation, [0, 0]);
  assert(
    !(await readdir(join(exported, "bundle"))).includes("source"),
    "default export omits source",
  );
  // An export without source has no outlines of the source either.
  const plainLand = JSON.parse(await readFile(join(exported, "bundle", "land.json")));
  assert.equal(plainLand.schema, "kenmap.land/0");
  assert.deepEqual(plainLand.commits.class, [0, 0]);
  assert(plainLand.files.every((file) => file.spans.length === 2 && !("shape" in file)));
  assert.equal(
    JSON.parse(await readFile(join(exported, "bundle", "manifest.json"))).options.land,
    true,
  );
  const sourceLines = (await readFile(join(fixture, "sample.js"), "utf8")).trimEnd().split("\n");
  sourceLines.push(nestedLine, traceSecret);
  // No published file names a person or repeats a message. The first commit
  // is in none of them; the manifest names HEAD.
  sourceLines.push("private@example.invalid", "fixture@example.invalid", "add nested text");
  sourceLines.push("seed the scan fixture", sampleOrigin);
  const timeline = JSON.parse(await readFile(join(exported, "bundle", "timeline.json")));
  assert.equal(timeline.regions[0].agent_lines, 1);
  assert.equal(timeline.regions[0].human_lines, 0);
  assert.equal(timeline.regions[1].human_lines, 1);
  // Inspect every published file, including nested directories and assets.
  async function audit(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await audit(path);
        continue;
      }
      const contents = await readFile(path);
      for (const line of sourceLines) assert(!contents.includes(line), `source leaked in ${path}`);
    }
  }
  await audit(exported);
  const included = join(scratch, "with-source");
  execFileSync(
    binary,
    ["export", fixture, "--agent-trace", attribution, "--include-source", "--out", included],
    {
      stdio: "pipe",
    },
  );
  const landFile = await readFile(join(included, "bundle", "land.json"));
  assert(JSON.parse(landFile).files.every((file) => typeof file.shape === "string"));
  const sourceFile = await readFile(join(included, "bundle", "source", "0.json"));
  const child = spawn(
    binary,
    ["open", fixture, "--agent-trace", attribution, "--json", "--no-browser"],
    {
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  const closed = once(child, "close");
  const timeout = setTimeout(() => child.kill(), 15000);
  try {
    const reader = createInterface({ input: child.stdout });
    const line = await reader[Symbol.asyncIterator]().next();
    assert(!line.done);
    const { url } = JSON.parse(line.value);
    const dest = new URL("bundle/surviving.json", url);
    const manifest = await (await fetch(new URL("bundle/manifest.json", url))).json();
    assert.equal(manifest.options.live_origins, true);
    await writeFile(attribution, "replaced after opening");
    execFileSync("git", ["-C", fixture, "rm", "--quiet", "sample.js"]);
    execFileSync("git", [
      "-C",
      fixture,
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "-m",
      "remove file",
    ]);
    const startExercise = new URL("drill/start", url);
    assert.equal((await fetch(startExercise)).status, 405);
    assert.equal((await fetch(startExercise, { method: "OPTIONS" })).status, 405);
    const headers = { "Content-Type": "application/json", "X-Kenmap-Drill": "1" };
    for (const origin of [null, "https://example.invalid", "null"]) {
      const res = await fetch(startExercise, {
        method: "POST",
        headers: origin ? { ...headers, Origin: origin } : headers,
        body: "{}",
      });
      assert.equal(res.status, 403);
      assert.equal(res.headers.get("access-control-allow-origin"), null);
    }
    assert.equal(
      (
        await fetch(startExercise, {
          method: "POST",
          headers: { ...headers, Origin: startExercise.origin },
          body: "{}",
        })
      ).status,
      400,
    );
    assert.equal(
      (await fetch(new URL("/drill/start", url), { method: "POST", headers, body: "{}" })).status,
      404,
    );
    const sourceUrl = new URL("bundle/source/0.json", url);
    assert.equal((await fetch(sourceUrl, { method: "POST" })).status, 405);
    for (const name of ["2.json", "-1.json", "00.json", "sample.js", "%2e%2e%2fconfig"]) {
      assert.equal((await fetch(new URL(`bundle/source/${name}`, url))).status, 404);
    }
    assert.equal((await fetch(new URL("/bundle/source/0.json", url))).status, 404);
    const sourceResponse = await fetch(sourceUrl);
    assert.equal(sourceResponse.status, 200);
    assert.deepEqual(Buffer.from(await sourceResponse.arrayBuffer()), sourceFile);
    const first = JSON.parse(sourceFile);
    assert.equal(first.head, manifest.repo.head.sha);
    assert.equal(first.id, 0);
    assert.equal(first.ranges[0].commit, sampleOrigin);
    assert.deepEqual(
      first.ranges.map(({ class: kind, evidence }) => [kind, evidence]),
      [
        ["unknown", "conflicting-records"],
        ["agent-attributed", "git-ai"],
      ],
    );
    const nested = await (await fetch(new URL("bundle/source/1.json", url))).json();
    assert.equal(nested.head, manifest.repo.head.sha);
    assert.equal(nested.id, 1);
    assert.equal(nested.ranges[0].evidence, "both-records");
    assert.equal(nested.ranges[0].class, "human");
    assert.equal(nested.text, `${nestedLine}\n`);
    assert.deepEqual(
      nested,
      JSON.parse(await readFile(join(included, "bundle", "source", "1.json"))),
    );

    assert.equal((await fetch(dest, { method: "POST" })).status, 405);
    const results = await Promise.all([fetch(dest), fetch(dest)]);
    for (const response of results) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        surviving_agent: saved.surviving_agent,
        surviving_automation: saved.surviving_automation,
      });
    }
    // The live land has the shapes, and is the file an export with source has.
    assert.equal(manifest.options.land, true);
    const land = await fetch(new URL("bundle/land.json", url));
    assert.equal(land.status, 200);
    assert.deepEqual(Buffer.from(await land.arrayBuffer()), landFile);
    const head = await fetch(dest, { method: "HEAD" });
    assert.equal(head.headers.get("content-length"), results[0].headers.get("content-length"));
    assert.equal((await head.arrayBuffer()).byteLength, 0);
  } finally {
    clearTimeout(timeout);
    child.kill();
    await closed;
  }
  console.log(
    "Passed explicit and implicit open, fresh URLs, GET, HEAD, headers and export byte parity.",
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
