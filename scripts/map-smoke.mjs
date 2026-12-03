// Compare the embedded site served by a real CLI process with its static
// export. The URL remains in memory. Both invocations scan committed files.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import { makeFixture } from "./scan-smoke.mjs";

const [executable, source = "."] = process.argv.slice(2);
if (!executable) throw Error("Usage: node scripts/map-smoke.mjs <fogline binary> [repository]");
const binary = resolve(executable);
const scratch = await mkdtemp(join(tmpdir(), "fogline-map-smoke-"));
const out = join(scratch, "site");
const repo = resolve(source);
try {
  execFileSync(binary, ["export", repo, "--history", "none", "--out", out], {
    stdio: ["ignore", "pipe", "pipe"],
  });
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
        ...["files", "manifest", "timeline", "run"].map((name) => `bundle/${name}.json`),
      ];
      for (const path of paths) {
        const dest = new URL(path, url);
        const response = await fetch(dest);
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("cache-control"), "no-store");
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert(response.headers.get("content-security-policy")?.includes("default-src 'none'"));
        assert(!response.headers.has("access-control-allow-origin"));
        const body = Buffer.from(await response.arrayBuffer());
        const head = await fetch(dest, { method: "HEAD" });
        assert.equal(head.status, 200);
        assert.equal(head.headers.get("content-length"), String(body.length));
        assert.equal((await head.arrayBuffer()).byteLength, 0);
        if (path === "bundle/run.json") assert.equal(JSON.parse(body).processes, 0);
        else assert(body.equals(await readFile(join(out, path || "index.html"))), path);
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
  const exported = join(scratch, "complete");
  execFileSync(binary, ["export", fixture, "--out", exported]);
  const saved = JSON.parse(await readFile(join(exported, "bundle", "files.json")));
  assert.deepEqual(saved.surviving_agent, [0]);
  assert.deepEqual(saved.surviving_automation, [0]);
  const child = spawn(binary, ["open", fixture, "--json", "--no-browser"], {
    stdio: ["ignore", "pipe", "ignore"],
  });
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
    assert.equal((await fetch(dest, { method: "POST" })).status, 405);
    const results = await Promise.all([fetch(dest), fetch(dest)]);
    for (const response of results) {
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        surviving_agent: saved.surviving_agent,
        surviving_automation: saved.surviving_automation,
      });
    }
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
