// Run after vite build. All requests pass through the same token-scoped routes
// as a static export or a loopback map. No listening port or external site.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";
import { checkAuthorColours, manyAuthorsScenario } from "./author-colours.mjs";
import { checkConnectionEndpoints, endpointScenario } from "./connection-endpoints.mjs";
import { checkConnectionPaths, longImporter } from "./connection-paths.mjs";
import { checkDenseAtlas, denseScenario, recordPaintedLabels } from "./dense.mjs";
import { checkLivingFog } from "./living-fog.mjs";
import { checkStructureSearch, manyImportsScenario } from "./structure-search.mjs";
import { checkTouchTargets } from "./touch-targets.mjs";

const fixture = process.argv[2];
const images = process.argv[3];
if (!fixture) throw Error("Usage: node test/browser.mjs <bundle-directory> [screenshot-directory]");
const dist = process.env.FOGLINE_VIEWER_DIST || fileURLToPath(new URL("../dist/", import.meta.url));
// For an intentional redesign, rerun with FOGLINE_UPDATE_SCREENSHOTS=1,
// review the Chromium reference images, then rerun without the flag.
// Pass --dense-only after the output directory to check just the crowded maps.
const snapshots = fileURLToPath(new URL("./snapshots/", import.meta.url));
const base = "http://localhost/token/";
const desktop = { width: 1280, height: 800 };
const phone = { width: 320, height: 680 };
const contentTypes = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
};
async function bundle(dir) {
  return Promise.all(
    ["manifest", "files", "timeline"].map(async (k) =>
      JSON.parse(await readFile(join(dir, `${k}.json`))),
    ),
  );
}
const legacy = await bundle(fixture);
const canonical = await bundle(
  fileURLToPath(new URL("../../../tests/contract/f2/", import.meta.url)),
);
const months = ["2026-01", "2026-02", "2026-03"];
const sources = [
  {
    path: "src/label.ts",
    text: 'import { unit } from "./units";\nexport function formatSize(n: number) {\n  return n + unit;\n}\n',
  },
  { path: "src/units.ts", text: 'export const unit = " bytes";\n' },
];
const longMonths = Array.from({ length: 257 }, (_, i) =>
  new Date(Date.UTC(2005, 6 + i, 1)).toISOString().slice(0, 7),
);
const longPrefix = "test_incremental_indexing_revisits_a_previously_unresolved_module_with_";
const longNames = ["existing_paths", "renamed_paths", "removed_paths"].map(
  (suffix) => longPrefix + suffix,
);
const longSource = Array.from({ length: 1203 }, (_, i) =>
  longNames[i]
    ? `export function ${longNames[i]}() { return true; }`
    : i === 1080
      ? `const description = "A source line whose full description needs several visual rows on a narrow phone display, including ${"anUnbrokenIdentifier".repeat(5)}";`
      : `const value${i + 1} = ${i + 1};`,
).join("\n");
const commit = canonical[0].repo.head.sha;
const ranges = [
  [
    { first: 1, last: 1, class: "unsigned", author: 1, commit },
    { first: 2, last: 3, class: "agent-attributed", author: 2, commit },
    { first: 4, last: 4, class: "bot", author: 1, commit },
  ],
  [{ first: 1, last: 1, class: "unsigned", author: 1, commit }],
];
const structure = {
  head: commit,
  files: [
    {
      id: 0,
      partial: false,
      symbols: [{ name: "formatSize", kind: "function", start: 2, end: 4 }],
      imports: [{ line: 1, targets: [1] }],
    },
    {
      id: 1,
      partial: false,
      symbols: [{ name: "unit", kind: "constant", start: 1, end: 1 }],
      imports: [],
    },
  ],
};
// Enrich the small golden scan with two navigable source blobs and three
// distinct history buckets. Keep the older bundle untouched for compatibility.
function scenario(name) {
  if (name === "many-authors") return manyAuthorsScenario(scenario("long"));
  if (name === "endpoint-connection") return endpointScenario(scenario("atlas"));
  if (name === "many-imports") return manyImportsScenario(denseScenario(canonical[0]));
  if (name === "dense" || name === "narrow-range")
    return denseScenario(canonical[0], name === "narrow-range");
  const modern = [
    "atlas",
    "fog-journey",
    "evidence-list",
    "live-guide",
    "long-connection",
    "sparse",
    "long",
    "omitted",
    "source-error",
    "source-stale",
    "structure-error",
  ].includes(name);
  const [manifest, files, timeline] = structuredClone(modern ? canonical : legacy);
  const origins = {
    surviving_agent: files.lines.map((n) => Number(n >= 3)),
    surviving_automation: files.lines.map((n) => Number(n >= 3)),
  };
  delete files.surviving_agent;
  delete files.surviving_automation;
  delete timeline.regions;
  delete manifest.options.live_origins;
  delete manifest.options.structure;
  delete manifest.options.source;
  const sourceFiles =
    name === "long"
      ? [...sources, { path: "src/report.ts", text: longSource }]
      : name === "long-connection"
        ? [{ ...sources[0], path: longImporter }, sources[1]]
        : sources;
  const sourceRanges =
    name === "long"
      ? [
          ...ranges,
          [
            { first: 1, last: 1080, class: "unsigned", author: 1, commit },
            { first: 1081, last: 1203, class: "agent-attributed", author: 2, commit },
          ],
        ]
      : ranges;
  if (modern) {
    const dates =
      name === "long" ? longMonths : name === "sparse" ? ["2026-01", "2026-02", "2026-08"] : months;
    manifest.repo.name = "sample";
    manifest.options.structure = true;
    manifest.options.source = name !== "omitted";
    files.langs.push("TypeScript");
    for (const [id, source] of sourceFiles.entries()) {
      files.path[id] = source.path;
      files.lang[id] = files.langs.length - 1;
      files.lines[id] = source.text.trimEnd().split("\n").length;
      files.bytes[id] = Buffer.byteLength(source.text);
    }
    files.flags[files.n - 1] = 2;
    files.surviving_agent = [...files.added_agent];
    files.surviving_automation = [...files.added_automation];
    Object.assign(files.surviving_agent, { 0: 2, 1: 0 });
    Object.assign(files.surviving_automation, { 0: 1, 1: 0 });
    const regions = files.path.map((_, i) => ({
      edit_at: i % 3 === 0 ? null : manifest.repo.head.committed_at,
      review_at: i % 3 === 1 ? manifest.repo.head.committed_at : null,
      human_lines: i % 5 === 0 && i > 1 ? files.lines[i] : 0,
      top_commits: 1,
      months: [i % 3, files.added[i], files.added_agent[i]],
    }));
    Object.assign(timeline, { t: dates, regions });
    for (const key of ["commits", "commits_agent", "added", "added_agent"]) {
      timeline[key] = dates.map((_, m) =>
        files[key].reduce((sum, n, i) => sum + (i % 3 === m ? n : 0), 0),
      );
    }
    manifest.totals.lines = files.lines.reduce((a, b) => a + b, 0);
  }
  if (name === "evidence-list") {
    files.path[2] = "notes/example.test.ts";
    for (const region of timeline.regions) region.review_at = manifest.repo.head.committed_at;
  }
  if (name === "fog-journey") {
    for (const region of timeline.regions) {
      region.review_at = null;
      region.edit_at = null;
      region.human_lines = 0;
    }
    files.flags.fill(2, 2);
    files.flags[0] = 0;
    files.flags[1] = 0;
  }
  if (name.startsWith("live")) {
    manifest.options.history = "all";
    manifest.options.live_origins = true;
  }
  if (name === "live-guide") {
    // A high-churn text fixture has no function. Exact origin counts do not affect which functions have evidence.
    manifest.options.source = false;
    delete files.surviving_agent;
    delete files.surviving_automation;
    files.flags.fill(2);
    for (const i of [0, 2]) {
      files.flags[i] = 0;
      timeline.regions[i].edit_at = manifest.repo.head.committed_at;
      timeline.regions[i].review_at = null;
    }
    origins.surviving_agent.fill(0);
    origins.surviving_automation.fill(0);
    origins.surviving_agent[2] = files.lines[2];
  }
  if (name === "no-history") {
    manifest.options.history = "none";
    for (const key of [
      "commits",
      "commits_agent",
      "added",
      "added_agent",
      "added_automation",
      "deleted",
      "authors",
      "first_at",
      "last_at",
    ])
      files[key].fill(0);
    for (const key of [
      "commits",
      "commits_agent",
      "commits_automation",
      "added",
      "added_agent",
      "added_automation",
      "deleted",
      "merge_commits",
    ])
      manifest.totals[key] = 0;
    manifest.totals.by_signature = [];
    for (const key of ["t", "commits", "commits_agent", "added", "added_agent"]) timeline[key] = [];
  }
  if (name === "exported") Object.assign(files, origins);
  if (name === "empty") {
    for (const key of Object.keys(files)) files[key] = key === "n" ? 0 : [];
    Object.assign(manifest.totals, { files: 0, binary_files: 0, lines: 0 });
  }
  const body = { "files.json": JSON.stringify(files), "timeline.json": JSON.stringify(timeline) };
  for (const k of ["files", "timeline"])
    manifest[k].sha256 = createHash("sha256").update(body[`${k}.json`]).digest("hex");
  if (name === "unsupported") manifest.schema = "fogline.bundle/99";
  if (name === "bad-link") manifest.files.href = "https://example.invalid/outside";
  if (name === "checksum") manifest.files.sha256 = "0".repeat(64);
  body["manifest.json"] = JSON.stringify(manifest);
  if (manifest.options.structure)
    body["structure.json"] = JSON.stringify(
      name === "long"
        ? {
            ...structure,
            files: [
              ...structure.files,
              {
                id: 2,
                partial: false,
                imports: [],
                symbols: longNames.map((symbol, i) => ({
                  name: symbol,
                  kind: "function",
                  start: i + 1,
                  end: i + 1,
                })),
              },
            ],
          }
        : name === "structure-error"
          ? { ...structure, head: "old-snapshot" }
          : structure,
    );
  if (manifest.options.source) {
    for (const [i, path] of files.path.entries()) {
      // The contract fixture writes every notes/<name>.txt as "<name> <n>\n".
      const text =
        sourceFiles[i]?.text ??
        Array.from(
          { length: files.lines[i] },
          (_, line) => `${basename(path, ".txt")} ${line + 1}\n`,
        ).join("");
      const origin = files.surviving_agent[i]
        ? "agent-attributed"
        : files.surviving_automation[i]
          ? "bot"
          : "unsigned";
      body[`source/${i}.json`] = JSON.stringify(
        name === "source-error"
          ? { head: commit, id: i, text: "wrong length", ranges: [] }
          : {
              head: name === "source-stale" ? "f".repeat(40) : commit,
              id: i,
              text,
              ranges: sourceRanges[i] ?? [
                { first: 1, last: files.lines[i], class: origin, author: 1, commit },
              ],
            },
      );
    }
  }
  return { body, origins };
}

async function frame(page) {
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}
async function visibleFocus(locator) {
  // Dialog teardown and restoration may complete in the following frame.
  await frame(locator.page());
  const focus = await locator.evaluate((el) => {
    const b = el.getBoundingClientRect();
    return {
      active: document.activeElement === el,
      tag: document.activeElement?.tagName,
      x: b.x,
      y: b.y,
      right: b.right,
      bottom: b.bottom,
      width: innerWidth,
      height: innerHeight,
    };
  });
  assert(
    focus.active &&
      focus.right > focus.x &&
      focus.x >= -1 &&
      focus.right <= focus.width + 1 &&
      focus.y >= -1 &&
      focus.bottom <= focus.height + 1,
    `keyboard focus should be visible: ${locator} ${JSON.stringify(focus)}`,
  );
}
async function fitsViewport(page) {
  const { width, height, x, y } = await page.evaluate(() => ({
    width: document.documentElement.scrollWidth - innerWidth,
    height: document.documentElement.scrollHeight - innerHeight,
    x: scrollX,
    y: scrollY,
  }));
  assert(
    width <= 1 && height <= 1 && x === 0 && y === 0,
    `page overflow or scroll: ${width}x${height} @ ${x},${y}`,
  );
}

// Compare the rendered page, including both stacked map canvases. Average
// 20px blocks so OS font rasterization and GL/2D antialiasing do not require
// separate OS goldens. Full-resolution actual images are kept for CI review.
async function thumbnail(page, png, width, height) {
  return page.evaluate(
    async ({ data, width, height }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${data}`;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const src = ctx.getImageData(0, 0, img.width, img.height).data;
      canvas.width = width;
      canvas.height = height;
      const dest = ctx.createImageData(width, height);
      for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) {
          let r = 0,
            g = 0,
            b = 0,
            n = 0;
          for (
            let j = Math.floor((y * img.height) / height);
            j < Math.floor(((y + 1) * img.height) / height);
            j++
          )
            for (
              let i = Math.floor((x * img.width) / width);
              i < Math.floor(((x + 1) * img.width) / width);
              i++
            ) {
              const off = (j * img.width + i) * 4;
              r += src[off];
              g += src[off + 1];
              b += src[off + 2];
              n++;
            }
          const off = (y * width + x) * 4;
          dest.data.set([r / n, g / n, b / n, 255], off);
        }
      return Array.from(dest.data);
    },
    { data: png.toString("base64"), width, height },
  );
}
async function snapshot(page, browserName, name) {
  await frame(page);
  await page.evaluate(() => document.fonts.ready.then(() => true));
  const png = await page.screenshot({ animations: "disabled", scale: "css" });
  if (images) {
    await mkdir(images, { recursive: true });
    await writeFile(join(images, `${browserName}-${name}.png`), png);
  }
  const size = page.viewportSize();
  const width = Math.ceil(size.width / 20),
    height = Math.ceil(size.height / 20);
  const actual = await thumbnail(page, png, width, height);
  const path = join(snapshots, `${name}.png`);
  if (process.env.FOGLINE_UPDATE_SCREENSHOTS === "1" && browserName === "chromium") {
    await mkdir(snapshots, { recursive: true });
    await writeFile(path, png);
  }
  const expected = await thumbnail(page, await readFile(path), width, height);
  let sum = 0,
    bad = 0;
  for (let i = 0; i < actual.length; i += 4) {
    const delta = Math.max(...[0, 1, 2].map((ch) => Math.abs(actual[i + ch] - expected[i + ch])));
    sum += delta;
    if (delta > 30) bad++;
  }
  const n = width * height;
  assert(
    sum / n < 8 && bad / n < 0.08,
    `${browserName} ${name} differs from its screenshot: mean ${(sum / n).toFixed(2)}, ${((100 * bad) / n).toFixed(1)}% blocks differ by >30`,
  );
}
async function run(engine) {
  const browserName = engine.name();
  const browser = await engine.launch(
    browserName === "chromium" && process.env.FOGLINE_CHROME
      ? { executablePath: process.env.FOGLINE_CHROME }
      : {},
  );
  try {
    const ctx = await browser.newContext({
      viewport: desktop,
      hasTouch: true,
      colorScheme: "light",
      reducedMotion: "reduce",
      permissions: browserName === "chromium" ? ["clipboard-read", "clipboard-write"] : [],
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(6000);
    const pageErrors = [],
      unexpected = [],
      requests = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));
    await page.addInitScript(() => {
      window.readyEvents = 0;
      window.addEventListener("fogline:ready", () => window.readyEvents++);
    });
    let mode = "atlas",
      data = scenario(mode),
      release;
    await page.route("**/*", async (route) => {
      const url = route.request().url();
      const path = url.startsWith(base) ? new URL(url).pathname.slice("/token/".length) : null;
      requests.push(path);
      if (path === "" || /^assets\/[\w.-]+$/.test(path)) {
        const asset = path || "index.html";
        return route.fulfill({
          status: 200,
          body: await readFile(join(dist, asset)),
          contentType: contentTypes[extname(asset)],
        });
      }
      if (path === "bundle/surviving.json" && mode.startsWith("live")) {
        await release.promise;
        return route.fulfill({
          status: mode === "live-error" ? 500 : 200,
          json: mode === "live-invalid" ? { ...data.origins, surviving_agent: [] } : data.origins,
        });
      }
      const key = path?.startsWith("bundle/") ? path.slice(7) : "";
      if (Object.hasOwn(data.body, key))
        return route.fulfill({
          status: 200,
          body: data.body[key],
          contentType: "application/json",
        });
      unexpected.push(url);
      await route.abort();
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const layer = page.getByRole("combobox", { name: "Map layer" });
    const canvas = page.locator(".map-interaction");
    const hash = () => new URLSearchParams(new URL(page.url()).hash.slice(1));
    const reader = page.getByRole("complementary", { name: "File details" });
    const search = page.getByRole("combobox", { name: "Search paths and symbols" });
    async function open(name, fragment = "", ready = true) {
      await page.goto("about:blank");
      mode = name;
      data = scenario(name);
      requests.length = 0;
      if (mode.startsWith("live")) {
        release = Promise.withResolvers();
      }
      await page.goto(base + fragment);
      if (ready)
        await page.waitForFunction(() => window.__fogline?.ready && window.readyEvents === 1);
    }
    async function find(query) {
      await page.keyboard.press("/");
      await search.fill(query);
      await search.press("Enter");
      await search.waitFor({ state: "hidden" });
    }
    async function verifyLayer(value) {
      assert.equal(await layer.inputValue(), value);
    }
    if (process.argv.includes("--fog-only")) {
      await page.addInitScript(recordPaintedLabels);
      await checkLivingFog({ page, open, frame, desktop, phone });
      assert.deepEqual(pageErrors, []);
      assert.deepEqual(unexpected, []);
      console.log(`${browserName}: fog motion, playback geometry and wheel-to-source passed.`);
      return;
    }
    await checkDenseAtlas({
      page,
      open,
      frame,
      fitsViewport,
      desktop,
      phone,
      snapshot: (name) => snapshot(page, browserName, name),
    });
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(unexpected, []);
    if (process.argv.includes("--dense-only")) {
      console.log(
        `${browserName}: dense atlas labels, range navigation and four screenshots passed.`,
      );
      return;
    }
    await checkLivingFog({ page, open, frame, desktop, phone });
    await checkAuthorColours(page, open);
    await checkStructureSearch({ page, open, desktop, fitsViewport });
    await checkTouchTargets({ page, open, desktop, fitsViewport });
    await checkConnectionPaths({ page, open, desktop, fitsViewport });
    await checkConnectionEndpoints({ page, open, desktop, fitsViewport });
    await open("atlas");
    assert((await page.evaluate(() => window.__fogline.cells)) > 0);
    await verifyLayer("fog");
    const scope = page.getByRole("checkbox", { name: /Include generated/ });
    const before = await page.evaluate(() => window.__fogline.cells);
    await scope.check();
    await page.waitForFunction((n) => window.__fogline.cells > n, before);
    await scope.uncheck();
    await page.waitForFunction((n) => window.__fogline.cells === n, before);
    assert(await button("Guide").isVisible(), "the desktop guide has its visible name");
    const recommendation = page.locator(".guide li button").first();
    const recommendedName = await recommendation.locator("b").textContent();
    await recommendation.press("Enter");
    await reader.getByRole("heading", { name: recommendedName, exact: true }).waitFor();
    await button("Close file details").press("Enter");
    await frame(page);
    await visibleFocus(recommendation);
    await fitsViewport(page);
    assert(await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches));
    // Bring the pointer off the map, so the tooltip is absent from goldens.
    for (const theme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: theme });
      await snapshot(page, browserName, `${theme}-overview`);
      await button("Zoom in").press("Enter");
      await page.waitForFunction(() => new URLSearchParams(location.hash.slice(1)).has("camera"));
      await snapshot(page, browserName, `${theme}-zoom`);
      const previousCamera = hash().get("camera");
      await button("Zoom in").press("ArrowRight");
      await page.waitForFunction(
        (previous) => new URLSearchParams(location.hash.slice(1)).get("camera") !== previous,
        previousCamera,
      );
      const panned = page.url();
      await page.reload();
      await page.waitForFunction(() => window.__fogline?.ready);
      assert.equal(page.url(), panned);
      assert.match(await page.getByLabel("Zoom level").textContent(), /1.5/);
      await page.keyboard.press("0");
      await frame(page);
      assert.equal(hash().get("camera"), null, "fit resets the camera");
    }
    await page.emulateMedia({ colorScheme: "light" });
    for (const [key, value] of [
      ["1", "share"],
      ["2", "churn"],
      ["3", "surviving"],
      ["4", "fog"],
      ["5", "risk"],
      ["6", "ownership"],
    ]) {
      await page.keyboard.press(key);
      await verifyLayer(value);
    }
    await page.keyboard.press("4");
    const box = await canvas.boundingBox();
    assert(box.height > desktop.height * 0.65, "map uses most of the available height");
    const tip = page.getByRole("tooltip");
    let pointer;
    for (let x = 0.2; x < 0.9 && !(await tip.isVisible()); x += 0.2) {
      pointer = { x: box.x + box.width * x, y: box.y + box.height * 0.6 };
      await page.mouse.move(pointer.x, pointer.y);
    }
    await tip.waitFor();
    const target = await tip.locator("strong").textContent();
    await page.mouse.click(pointer.x, pointer.y);
    assert.equal(
      target.endsWith("/") ? `${hash().get("folder")}/` : hash().get("file"),
      target,
      "the clicked target matches its tooltip",
    );
    await open("atlas");
    await page.mouse.move(1, 1);
    await button("Search repository").press("Enter");
    await visibleFocus(search);
    await search.fill("impossible-no-such-path");
    assert.equal(
      await page
        .getByRole("listbox", { name: "Matching paths and symbols" })
        .getByRole("option")
        .count(),
      0,
    );
    await search.press("Escape");
    await search.waitFor({ state: "hidden" });
    await visibleFocus(button("Search repository"));
    await page.keyboard.press("/");
    await search.fill("notes");
    await search.press("Tab");
    // WebKit on macOS can skip buttons in its native Tab order.
    const closeSearch = button("Close search");
    if (await closeSearch.evaluate((element) => element === document.activeElement)) {
      await visibleFocus(closeSearch);
      await page.keyboard.press("Tab");
    }
    const resultList = page.getByRole("listbox", { name: "Matching paths and symbols" });
    await visibleFocus(resultList);
    await page.keyboard.press("ArrowDown");
    const chosen = await resultList.locator('[aria-selected="true"] small').textContent();
    await page.keyboard.press("Enter");
    await resultList.waitFor({ state: "hidden" });
    assert.equal(hash().get("file") ?? hash().get("folder"), chosen);
    await open("atlas");
    await find("src");
    assert.equal(hash().get("folder"), "src");
    await find("formatSize");
    await reader.getByRole("heading", { name: "label.ts" }).waitFor();
    const lines = reader.getByRole("region", { name: "Source lines" });
    await lines.waitFor();
    for (const [i, line] of sources[0].text.trimEnd().split("\n").entries()) {
      assert.equal(await lines.locator("code").nth(i).textContent(), line);
      const cls = ranges[0].find((r) => r.first <= i + 1 && r.last >= i + 1).class;
      assert(
        (await lines.locator(".code-row").nth(i).getAttribute("class")).includes(`origin-${cls}`),
      );
    }
    const originColors = await lines
      .locator(".code-row")
      .evaluateAll((rows) => rows.map((row) => getComputedStyle(row).borderLeftColor));
    assert.equal(new Set(originColors).size, 3, "each origin class has a visible line marker");
    const colourSource = reader.getByRole("combobox", { name: "Colour source lines by" });
    await colourSource.selectOption("author");
    await lines.getByRole("button", { name: "Line 2, Author 2", exact: true }).waitFor();
    const authorColors = await lines
      .locator(".code-row")
      .evaluateAll((rows) => rows.map((row) => getComputedStyle(row).borderLeftColor));
    assert.equal(new Set(authorColors).size, 2);
    assert.equal(authorColors[0], authorColors[3]);
    assert.equal(hash().get("line"), "2");
    await lines.press("ArrowDown");
    assert.equal(hash().get("line"), "3");
    const link = page.url();
    await page.reload();
    await lines.waitFor();
    assert.equal(await colourSource.inputValue(), "author");
    assert.equal(
      await lines.locator('[data-active="true"] code').textContent(),
      "  return n + unit;",
    );
    assert.equal(page.url(), link);
    await reader.getByRole("button", { name: "Structure", exact: true }).click();
    await reader.getByRole("button", { name: /^Imports / }).click();
    await reader.getByRole("button", { name: "Show on map" }).press("Enter");
    const dependency = page.getByRole("region", { name: "Import connection" });
    await dependency.waitFor();
    assert.equal(await reader.count(), 0, "the reader leaves both map endpoints visible");
    assert.equal(hash().get("file"), "src/label.ts");
    assert.equal(
      await dependency.getByRole("combobox", { name: "Imported file" }).inputValue(),
      "src/units.ts",
    );
    const relationUrl = page.url();
    await page.reload();
    await dependency.waitFor();
    assert.equal(page.url(), relationUrl, "the specific import connection has its own link");
    await dependency.getByRole("button", { name: /Structure/ }).press("Enter");
    await reader.getByRole("button", { name: /^Imports / }).waitFor();
    await button("src/units.ts").click();
    await reader.getByRole("heading", { name: "units.ts" }).waitFor();
    await page.goBack();
    await reader.getByRole("heading", { name: "label.ts" }).waitFor();
    await reader.getByRole("button", { name: "Evidence", exact: true }).click();
    await reader.getByText("Agent-attributed surviving lines", { exact: true }).waitFor();
    if (browserName === "chromium") {
      await button("Copy path").click();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "src/label.ts");
    }
    await button("Close file details").press("Enter");
    await reader.waitFor({ state: "hidden" });
    await fitsViewport(page);
    assert.deepEqual(
      await canvas.boundingBox(),
      box,
      "the inspector leaves the map geometry intact",
    );
    await open("atlas");
    const slider = page.getByRole("slider", { name: "History month" });
    await slider.press("Home");
    await frame(page);
    assert.equal(hash().get("month"), months[0]);
    const firstHistory = await canvas.screenshot();
    await slider.press("ArrowRight");
    assert.equal(hash().get("month"), months[1]);
    const historyLink = page.url();
    await page.reload();
    await slider.waitFor();
    assert.equal(page.url(), historyLink);
    assert.notDeepEqual(
      await canvas.screenshot(),
      firstHistory,
      "moving through history repaints the map",
    );
    await button("Play history").press("Enter");
    await page.waitForFunction(
      (m) => new URLSearchParams(location.hash.slice(1)).get("month") !== m,
      months[1],
    );
    await open("atlas");
    const about = button("About this data");
    await about.press("Enter");
    const aboutDialog = page.getByRole("dialog", { name: "About this data" });
    const pinnedDay = new Date(JSON.parse(data.body["manifest.json"]).repo.head.committed_at * 1000)
      .toISOString()
      .slice(0, 10);
    await aboutDialog
      .getByText(`The clock for reviews is the scanned revision on ${pinnedDay} UTC.`, {
        exact: false,
      })
      .waitFor();
    await aboutDialog.waitFor();
    assert((await aboutDialog.locator("li").count()) > 0);
    if (browserName === "chromium") {
      await button("Copy link to this view").click();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), page.url());
    }
    await page.keyboard.press("Escape");
    await aboutDialog.waitFor({ state: "hidden" });
    await visibleFocus(about);
    await page.setViewportSize(phone);
    await open("atlas");
    await snapshot(page, browserName, "phone-overview");
    await fitsViewport(page);
    assert(
      !requests.includes("bundle/structure.json"),
      "a phone overview leaves the symbol index on the server until a view needs it",
    );
    await Promise.all([
      page.waitForRequest((request) => request.url().endsWith("/bundle/structure.json")),
      button("Files").press("Enter"),
    ]);
    const table = page.getByRole("region", { name: "File metrics table" });
    await table
      .getByRole("columnheader", { name: "Evidence score" })
      .waitFor({ state: "attached" });
    const firstRow = table.locator("tbody tr").first();
    const firstFile = firstRow.getByRole("button");
    const next = button("Next"),
      previous = button("Previous");
    const filter = page.getByRole("searchbox", { name: "Filter files" });
    await filter.fill("a-path-that-does-not-exist");
    await page.getByText("0 matching files", { exact: true }).waitFor();
    await filter.fill("");
    await page
      .locator(".list-head")
      .getByText(/included files/)
      .waitFor();
    const generatedPath = canonical[1].path.at(-1);
    await filter.fill(generatedPath);
    assert.equal(
      await table.getByTitle(generatedPath, { exact: true }).count(),
      0,
      "generated files start outside the table's scope",
    );
    await button("Start here").click();
    await scope.check();
    await button("Close reading guide").click();
    const generatedRow = table.getByTitle(generatedPath, { exact: true });
    await generatedRow.waitFor();
    await button("Start here").click();
    await scope.uncheck();
    await button("Close reading guide").click();
    await generatedRow.waitFor({ state: "hidden" });
    await filter.fill("");
    const metrics = await firstRow.locator("td").evaluateAll((cells) =>
      cells.map((cell) => {
        const r = cell.getBoundingClientRect();
        return { x: r.x, right: r.right, height: r.height, width: r.width, viewport: innerWidth };
      }),
    );
    assert.equal(metrics.length, 5);
    assert(
      metrics.every((c) => c.width > 0 && c.height > 0 && c.x >= 0 && c.right <= c.viewport + 1),
      "every file metric must fit on a phone",
    );
    assert(
      await table.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "the phone file table must not scroll horizontally",
    );
    await snapshot(page, browserName, "phone-files");
    const pagination = await next.boundingBox();
    await table.press("ArrowDown");
    await frame(page);
    assert.deepEqual(
      await next.boundingBox(),
      pagination,
      "table scrolling keeps the paginator in place",
    );
    assert(pagination.y >= 0 && pagination.y + pagination.height <= phone.height);
    await fitsViewport(page);
    if (await next.isEnabled()) {
      await next.press("Enter");
      await frame(page);
      if (await next.isDisabled()) await visibleFocus(firstFile);
      await previous.press("Enter");
      await frame(page);
      await visibleFocus(firstFile);
    }
    await firstFile.press("Enter");
    const title = reader.getByRole("heading", { level: 2 });
    await title.waitFor();
    await visibleFocus(title);
    await fitsViewport(page);
    await button("Close file details").press("Enter");
    await reader.waitFor({ state: "hidden" });
    await frame(page);
    await visibleFocus(firstFile);
    await button("Map").tap();
    await find("formatSize");
    await lines.waitFor();
    await fitsViewport(page);
    await snapshot(page, browserName, "phone-source");
    await page.emulateMedia({ colorScheme: "dark" });
    await snapshot(page, browserName, "phone-source-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await open("long");
    await page.keyboard.press("/");
    await search.fill(longPrefix);
    const longResults = page.getByRole("listbox", { name: "Matching paths and symbols" });
    await longResults.getByText(longNames[2], { exact: true }).waitFor();
    assert(
      await longResults.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "long names wrap inside the phone results",
    );
    for (const option of await longResults.getByRole("option").all()) {
      const suffix = await option.locator("b").evaluate((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        range.setStart(label.firstChild, label.textContent.lastIndexOf("_"));
        return range.getBoundingClientRect().right;
      });
      assert(suffix < phone.width, "the distinguishing suffix fits on screen");
    }
    await search.press("Escape");
    await open("long", "#file=src%2Freport.ts&line=1081&colour=author");
    await lines.waitFor();
    const wrap = reader.getByRole("checkbox", { name: "Wrap lines" });
    const physicalLine = lines.getByRole("button", { name: "Line 1081, Author 2", exact: true });
    await physicalLine.waitFor();
    await physicalLine.click();
    await page.keyboard.press("ArrowDown");
    await visibleFocus(lines.getByRole("button", { name: /^Line 1082,/ }));
    await page.keyboard.press("Enter");
    assert.equal(hash().get("line"), "1082", "Enter keeps the keyboard-selected line");
    await page.keyboard.press("End");
    await visibleFocus(lines.getByRole("button", { name: /^Line 1203,/ }));
    await page.keyboard.press("Home");
    await visibleFocus(lines.getByRole("button", { name: /^Line 1,/ }));
    await open("long", "#file=src%2Freport.ts&line=1081&colour=author");
    await physicalLine.waitFor();
    assert(await wrap.isChecked(), "phone source wraps by default");
    await wrap.uncheck();
    assert.equal(hash().get("wrap"), "0", "an explicit unwrapped view has a shareable address");
    await wrap.check();
    assert.equal(hash().get("wrap"), "1");
    assert.equal(hash().get("line"), "1081");
    assert.equal(
      await lines.locator(".code-row").count(),
      120,
      "long files mount one page of natural-height wrapped rows",
    );
    assert(
      await lines.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      "wrapped source fits the phone",
    );
    assert(
      (await lines.locator('[data-active="true"]').boundingBox()).height > 24,
      "a long physical line wraps onto multiple rows",
    );
    const nextSource = reader.getByRole("button", { name: "Next source page" });
    await nextSource.click();
    assert.equal(hash().get("line"), "1201");
    assert.equal(await lines.locator(".code-row").count(), 3);
    await reader.getByRole("button", { name: "Previous source page" }).click();
    await physicalLine.waitFor();
    await wrap.uncheck();
    await page.goBack();
    assert(await wrap.isChecked());
    assert.equal(hash().get("line"), "1081");
    await page.reload();
    await physicalLine.waitFor();
    assert(await wrap.isChecked());
    await snapshot(page, browserName, "phone-wrapped-source");
    for (const wrapped of [true, false]) {
      await wrap.setChecked(wrapped);
      for (const size of [{ width: 760, height: 350 }, phone]) {
        await page.setViewportSize(size);
        await frame(page);
        await page.waitForFunction(() => {
          const selected = document
            .querySelector('.code-row[data-active="true"]')
            ?.getBoundingClientRect();
          const pane = document.querySelector(".code-scroll")?.getBoundingClientRect();
          return (
            selected && pane && selected.top >= pane.top - 1 && selected.bottom <= pane.bottom + 1
          );
        });
        assert.equal(hash().get("line"), "1081", "rotation preserves the visible selected line");
      }
    }
    await button("Close file details").click();
    const picker = page.getByRole("combobox", { name: "Choose history month" });
    assert.equal(await picker.locator("option").count(), 258);
    assert(
      (await picker.boundingBox()).height >= 44,
      "the phone month picker has a full-size touch target",
    );
    const targetMonth = longMonths[137];
    await picker.selectOption(targetMonth);
    assert.equal(hash().get("month"), targetMonth);
    assert.equal(await slider.inputValue(), "137");
    await page.getByText(/Gray means no additions yet/).waitFor();
    await snapshot(page, browserName, "phone-history");
    await button("Files").click();
    await page.locator(`td[data-label="Added share through ${targetMonth}"]`).first().waitFor();
    await page.locator('td[data-label="Lines at revision"]').first().waitFor();
    await page.locator('td[data-label="Commits at revision"]').first().waitFor();
    await button("Map").click();
    await picker.selectOption("");
    assert.equal(hash().get("month"), null);
    await page.goBack();
    assert.equal(await picker.inputValue(), targetMonth);
    await fitsViewport(page);
    await page.setViewportSize(desktop);
    await page.emulateMedia({ colorScheme: "light" });
    await open("atlas", "#view=files&file=src%2Flabel.ts&line=2", false);
    await table.waitFor();
    await lines.waitFor();
    await button("Structure").click();
    await reader.getByRole("button", { name: /formatSize/ }).press("Enter");
    await visibleFocus(lines.getByRole("button", { name: /^Line 2,/ }));
    await page.keyboard.press("ArrowDown");
    await visibleFocus(lines.getByRole("button", { name: /^Line 3,/ }));
    for (const origin of ["guide", "table"]) {
      await open(
        "atlas",
        origin === "guide" ? "#folder=src" : "#folder=src&view=files",
        origin === "guide",
      );
      const opener = page.locator(`#${origin}-file-0`);
      await opener.press("Enter");
      await button("Structure").press("Enter");
      await reader.getByRole("button", { name: /^Imports / }).press("Enter");
      await reader.getByRole("button", { name: "Show on map" }).press("Enter");
      await page.getByRole("button", { name: "← Structure" }).press("Enter");
      await page.keyboard.press("Escape");
      await visibleFocus(opener);
    }
    for (const [requested, expected] of [
      ["999999", 4],
      ["-5", 1],
      ["no-line", 1],
    ]) {
      await open("atlas", `#file=src%2Flabel.ts&line=${requested}`);
      await lines.getByRole("button", { name: new RegExp(`^Line ${expected},`) }).waitFor();
      assert.equal(
        hash().get("line") ?? "1",
        String(expected),
        "the link names the displayed line",
      );
    }
    for (const fragment of ["#file=src%2Fremoved.py&line=10", "#folder=removed-dir"]) {
      await open("atlas", fragment);
      await page.getByRole("status").filter({ hasText: "is absent at revision" }).waitFor();
      await button("Clear missing path").click();
      assert.equal(hash().get("file"), null);
      assert.equal(hash().get("folder"), null);
      assert.equal(hash().get("line"), null);
    }
    await open("structure-error", "#file=src%2Flabel.ts");
    await page.getByText(/Structure index unavailable/).waitFor();
    await lines.waitFor();
    await open("omitted", "#file=src%2Flabel.ts");
    await reader.getByRole("heading", { name: "Source was omitted" }).waitFor();
    assert(
      !requests.some((path) => path?.includes("source/")),
      "default exports do not request source",
    );
    await open("source-error", "#file=src%2Flabel.ts");
    await reader.getByRole("heading", { name: "Source unavailable" }).waitFor();
    await open("source-stale", "#file=src%2Flabel.ts");
    await reader.getByText("Source belongs to a different file or revision.").waitFor();
    assert.equal(await lines.count(), 0, "stale source text is never rendered");
    await open("legacy");
    await verifyLayer(
      legacy[0].options.history === "all" && legacy[0].totals.commits_agent ? "share" : "churn",
    );
    assert.equal(await layer.locator('option[value="surviving"]').count(), 0);
    for (const name of ["live", "live-picked", "live-error", "live-invalid"]) {
      await Promise.all([page.waitForRequest("**/surviving.json"), open(name)]);
      assert.equal(
        await page.evaluate(() => window.readyEvents),
        1,
        "the map became ready while line counts were still pending",
      );
      if (name === "live-picked") {
        await page.keyboard.press("2");
        await button("Zoom in").press("Enter");
        await page.waitForFunction(() => new URLSearchParams(location.hash.slice(1)).has("camera"));
      }
      const camera = hash().get("camera");
      release.resolve();
      if (name === "live-error" || name === "live-invalid") {
        await page.getByText(/Surviving-line counts could not be loaded/).waitFor();
        await page.keyboard.press("2");
        await verifyLayer("churn");
      } else {
        await layer.locator('option[value="surviving"]').waitFor({ state: "attached" });
        await verifyLayer(name === "live" ? "surviving" : "churn");
        if (name === "live-picked") {
          assert(camera);
          assert.equal(hash().get("camera"), camera);
          await visibleFocus(button("Zoom in"));
        }
      }
      assert.equal(await page.evaluate(() => window.readyEvents), 1);
    }
    for (const interaction of ["hover", "focus"]) {
      await Promise.all([page.waitForRequest("**/surviving.json"), open("live-guide")]);
      await page.mouse.move(0, 0);
      const choice = page.locator(".guide li button").first();
      const label = choice.locator("b");
      await label.waitFor();
      assert.equal(await label.textContent(), "label.ts");
      if (interaction === "hover") await choice.hover();
      else await choice.focus();
      release.resolve();
      await page.waitForFunction(() => window.__fogline?.origins);
      assert.equal(await label.textContent(), "label.ts", "the active target stays put");
      if (interaction === "hover") await page.mouse.move(0, 0);
      else await button("Map").focus();
      assert.equal(
        await label.textContent(),
        "label.ts",
        "surviving agent counts do not imply understanding",
      );
    }
    await open("atlas", "#view=files&layer=churn", false);
    await table.getByRole("columnheader", { name: "Changing commits" }).waitFor();
    assert.equal(await table.getByRole("columnheader", { name: "Surviving share" }).count(), 0);
    await open("sparse", "#month=2026-07");
    assert.equal(await picker.locator("option").count(), 9, "January through August and Present");
    await page.getByText("0 commits", { exact: true }).waitFor();
    assert.equal(await slider.inputValue(), "6");
    await button("Files").click();
    const july = await table
      .locator('td[data-label="Added share through 2026-07"]')
      .allTextContents();
    assert(july.length > 0);
    await picker.selectOption("2026-02");
    assert.deepEqual(
      await table.locator('td[data-label="Added share through 2026-02"]').allTextContents(),
      july,
      "the cumulative share holds steady in each empty month",
    );
    await open("exported");
    await verifyLayer("surviving");
    await open("no-history");
    await verifyLayer("churn");
    await page.getByRole("status").filter({ hasText: "History was skipped" }).waitFor();
    const legend = page.locator(".legend");
    await legend.getByText("No data", { exact: true }).waitFor();
    assert.equal(
      await legend.getByText("1 commit", { exact: true }).count(),
      0,
      "unavailable history has no numeric scale",
    );
    for (const bad of ["unsupported", "bad-link", "checksum"]) {
      await open(bad, "", false);
      await page
        .getByRole("heading", {
          name:
            bad === "unsupported"
              ? "This bundle needs a different viewer"
              : "The bundle could not be loaded",
        })
        .waitFor();
      assert.equal(await page.evaluate(() => window.readyEvents), 0);
    }
    await open("empty");
    assert.equal(await page.evaluate(() => window.__fogline.cells), 0);
    await open("atlas");
    const fills = page.locator(".map-fills");
    if (await fills.isVisible()) {
      const lost = await fills.evaluate((c) => {
        const loss = c.getContext("webgl2")?.getExtension("WEBGL_lose_context");
        loss?.loseContext();
        return Boolean(loss);
      });
      if (lost) {
        await fills.waitFor({ state: "hidden" });
        await frame(page);
        assert.equal(
          await page
            .locator(".map-ground")
            .evaluate((c) => c.getContext("2d").getImageData(0, 0, 1, 1).data[3]),
          255,
        );
        assert.equal(await page.evaluate(() => window.readyEvents), 1);
      }
    }
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(unexpected, []);
    console.log(
      browserName +
        ": map, search, source and imports, history, focus, responsive layout, provenance, errors, fallback, dense atlas and fourteen screenshots passed.",
    );
  } finally {
    await browser.close();
  }
}
for (const engine of [chromium, firefox, webkit]) await run(engine);
