// Check an actual generated comparison and its links to the two pinned atlases.
import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, resolve, sep } from "node:path";

const { chromium, firefox, webkit } = createRequire(
  new URL("../../packages/viewer/package.json", import.meta.url),
)("playwright");
if (!process.argv[2]) throw Error("Pass a generated comparison directory");
const directory = resolve(process.argv[2]);
const pictures = process.argv[3] && resolve(process.argv[3]);
if (pictures) await mkdir(pictures, { recursive: true });
const comparison = JSON.parse(await readFile(join(directory, "comparison.json")));
const changed = comparison.changes.find(
  (row) => row.base?.lines && row.head?.lines && !((row.base.flags | row.head.flags) & 6),
);
assert(changed, "the browser journey needs a changed text file present in both revisions");
const server = createServer(async (req, res) => {
  try {
    let pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    if (pathname.endsWith("/")) pathname += "index.html";
    const file = resolve(directory, `.${pathname}`);
    if (!file.startsWith(directory + sep)) throw Error("outside output");
    const data = await readFile(file);
    const types = {
      ".js": "text/javascript",
      ".html": "text/html",
      ".css": "text/css",
      ".json": "application/json",
    };
    res
      .writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" })
      .end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const url = `http://127.0.0.1:${server.address().port}/`;
try {
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch();
    try {
      for (const [label, width, height, colorScheme] of [
        ["desktop", 1280, 800, "light"],
        ["phone", 320, 650, "dark"],
      ]) {
        const page = await browser.newPage({
          viewport: { width, height },
          colorScheme,
          reducedMotion: "reduce",
        });
        const requests = [];
        page.on("request", (req) => requests.push(req.url()));
        await page.goto(url);
        await page.getByRole("heading", { name: comparison.name, exact: true }).waitFor();
        const within = () =>
          page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        assert(await within(), `${engine.name()} overview fits width`);
        if (pictures && engine === chromium)
          await page.screenshot({ path: join(pictures, `revision-${label}.png`) });
        await page.getByRole("searchbox", { name: "Find a path" }).fill(changed.after);
        const row = page
          .locator(".summary")
          .filter({ has: page.getByText(changed.after, { exact: true }) })
          .first();
        await row.press("Enter");
        const base = page.getByRole("link", { name: "Open in base atlas" });
        const head = page.getByRole("link", { name: "Open in head atlas" });
        await head.waitFor();
        const here = page.url();
        assert.equal(new URLSearchParams(new URL(here).hash.slice(1)).get("file"), changed.after);
        await page.reload();
        await base.waitFor();
        assert(await within(), `${engine.name()} expanded file fits width`);
        if (pictures && engine === chromium)
          await page.screenshot({ path: join(pictures, `revision-file-${label}.png`) });
        for (const [which, endpoint, path] of [
          ["base", base, changed.before],
          ["head", head, changed.after],
        ]) {
          await endpoint.click();
          await page.waitForFunction(() => window.__fogline?.ready);
          assert.equal(new URL(page.url()).pathname, `/${which}/`);
          assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("file"), path);
          await page
            .getByRole("heading", { name: path.split("/").at(-1), exact: true })
            .first()
            .waitFor();
          await page.goBack();
          await head.waitFor();
        }
        await page
          .getByRole("searchbox", { name: "Find a path" })
          .fill("absent-but-readable-fixture-9527");
        await page.getByText("No paths match these filters.").waitFor();
        assert(!requests.some((entry) => new URL(entry).pathname.includes("/source/")));
        await page.close();
        console.log(engine.name(), label, "passed");
      }
    } finally {
      await browser.close();
    }
  }
} finally {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
}
