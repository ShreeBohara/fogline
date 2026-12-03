// Compare the embedded site served by a real CLI process with its static
// export. The URL remains in memory. Both invocations scan committed files.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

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
  console.log(
    "Passed explicit and implicit open, fresh URLs, GET, HEAD, headers and export byte parity.",
  );
} finally {
  await rm(scratch, { recursive: true, force: true });
}
