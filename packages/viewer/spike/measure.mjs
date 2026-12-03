// Build and serve the spike as static production assets. Only the selected
// bundle's file columns are exposed; corpora can live outside this project.

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { cpus, tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { chromium, firefox, webkit } from "playwright";
import { build } from "vite";

const { values } = parseArgs({
  options: {
    bundle: { type: "string" },
    out: { type: "string" },
    candidate: { type: "string", default: "C" },
    cpu: { type: "string", default: "1" },
    browser: { type: "string", default: "chrome" },
    headed: { type: "boolean" },
    manual: { type: "boolean" },
    smoke: { type: "boolean" },
  },
});
const browserTypes = { chrome: chromium, chromium, firefox, webkit };
const browserType = browserTypes[values.browser],
  rate = Number(values.cpu);
if (
  !values.bundle ||
  (!values.manual && !values.out) ||
  !browserType ||
  ![1, 4].includes(rate) ||
  !["A", "B", "C"].includes(values.candidate) ||
  (rate !== 1 && browserType !== chromium)
)
  throw Error(
    "Use --bundle <folder> --out <new folder> --candidate A|B|C [--cpu 1|4] [--browser chrome|chromium|firefox|webkit] [--headed] [--smoke] [--manual]",
  );
const root = fileURLToPath(new URL(".", import.meta.url));
const files = await readFile(join(values.bundle, "files.json"));
const manifest = JSON.parse(await readFile(join(values.bundle, "manifest.json"), "utf8"));
const { createHash } = await import("node:crypto");
if (manifest.files.sha256 !== createHash("sha256").update(files).digest("hex"))
  throw Error("File checksum differs from manifest");
const out = values.out ? resolve(values.out) : undefined;
if (out) await mkdir(out);
const dist = await mkdtemp(join(tmpdir(), "fogline-renderer-"));
let browser, server;
try {
  await build({
    root,
    configFile: false,
    logLevel: "error",
    build: { outDir: dist, target: "es2022" },
  });
  const resources = new Map([["/bundle/files.json", ["application/json", files]]]);
  // Only serve files emitted by this build.
  const { readdir } = await import("node:fs/promises");
  for (const entry of await readdir(dist, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const full = join(entry.parentPath, entry.name);
    const type = {
      ".html": "text/html",
      ".js": "text/javascript",
      ".css": "text/css",
      ".map": "application/json",
    }[extname(full)];
    if (type)
      resources.set(full.slice(dist.length).replaceAll("\\", "/"), [type, await readFile(full)]);
  }
  server = createServer((req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const resource = resources.get(pathname === "/" ? "/index.html" : pathname);
    if (!resource) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": resource[0] }).end(resource[1]);
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  const serverOrigin = `http://127.0.0.1:${server.address().port}`;
  if (values.manual) {
    console.log(
      `Open ${serverOrigin}/?candidate=${values.candidate}. Press + to inspect the district and 0 for the overview. Ctrl-C stops serving.`,
    );
    await new Promise((resolve) => {
      process.once("SIGINT", resolve);
      process.once("SIGTERM", resolve);
    });
  } else {
    await checkBrowser(serverOrigin, resources);
  }
} finally {
  await browser?.close();
  if (server?.listening) await new Promise((resolve) => server.close(resolve));
  await rm(dist, { recursive: true, force: true });
}

async function checkBrowser(serverOrigin, resources) {
  browser = await browserType.launch({
    channel: values.browser === "chrome" ? "chrome" : undefined,
    headless: !values.headed,
  });
  const page = await browser.newPage({
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 2,
  });
  const origin = serverOrigin;
  const errors = [];
  const loadedJs = new Set();
  server.on("request", (req) => {
    const path = new URL(req.url, origin).pathname;
    if (resources.get(path)?.[0] === "text/javascript") loadedJs.add(path);
  });
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  await page.route("**/*", (route) =>
    route
      .request()
      .url()
      .startsWith(origin + "/")
      ? route.continue()
      : route.abort(),
  );
  if (rate !== 1) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate });
  }
  await page.goto(origin + "/?candidate=" + values.candidate);
  await page.waitForFunction(() => window.spike || window.spikeError, null, { timeout: 120000 });
  const error = await page.evaluate(() => window.spikeError);
  if (error) throw Error(error);
  const metrics = await page.evaluate(
    (smoke) =>
      smoke
        ? { firstFrameMs: window.spike.firstFrameMs, files: window.spike.files }
        : window.spike.measure(),
    values.smoke,
  );
  await page.screenshot({ path: join(out, "overview.png") });
  await page.evaluate(() => window.spike.focus());
  await page.screenshot({ path: join(out, "detail.png") });
  const gpu = await page.evaluate(() => {
    const gl = document.querySelector("canvas")?.getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null;
  });
  const result = {
    ...metrics,
    scriptGzipBytes: Array.from(loadedJs).reduce(
      (sum, path) => sum + gzipSync(resources.get(path)[1]).length,
      0,
    ),
    options: {
      candidate: values.candidate,
      cpu: rate,
      browser: values.browser,
      headed: Boolean(values.headed),
      smoke: Boolean(values.smoke),
    },
    sha256: manifest.files.sha256,
    cpu: cpus()[0]?.model,
    browser: browser.version(),
    gpu,
    date: new Date().toISOString(),
    errors,
  };
  await writeFile(join(out, "result.json"), JSON.stringify(result, null, 2) + "\n");
  const { frameMs, scrubMs, recolorMs, ...summary } = result;
  console.log(JSON.stringify(summary));
  if (errors.length || metrics.hits === 0) process.exitCode = 1;
}
