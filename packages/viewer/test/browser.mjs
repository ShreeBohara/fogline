// Run after vite build. Pass a real bundle with drawable cells, and optionally
// a directory for screenshots. Playwright serves the built assets under a token
// path so tests exercise the same relative URLs without binding a server port.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const bundle = process.argv[2],
  images = process.argv[3];
if (!bundle) throw Error("Usage: node test/browser.mjs <bundle-directory> [screenshot-directory]");
const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const base = "http://localhost/token/";
const browser = await chromium.launch(
  process.env.FOGLINE_CHROME ? { executablePath: process.env.FOGLINE_CHROME } : {},
);
try {
  const ctx = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    colorScheme: "light",
    reducedMotion: "reduce",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  const page = await ctx.newPage();
  const unexpected = [],
    errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let scenario = "legacy";
  let releaseOrigins;
  let finishOrigins;
  let originsRequested;
  let requestOrigins;
  function holdOrigins() {
    finishOrigins = new Promise((resolve) => {
      releaseOrigins = resolve;
    });
    originsRequested = new Promise((resolve) => {
      requestOrigins = resolve;
    });
  }
  const source = JSON.parse(await readFile(join(bundle, "manifest.json")));
  const originalFiles = JSON.parse(await readFile(join(bundle, "files.json")));
  const legacyFiles = { ...originalFiles };
  delete legacyFiles.surviving_agent;
  delete legacyFiles.surviving_automation;
  const originsIndex = originalFiles.lines.findIndex((count) => count >= 3);
  assert(originsIndex >= 0, "fixture includes a text file with at least three lines");
  const origins = {
    surviving_agent: originalFiles.lines.map((_, i) => Number(i === originsIndex)),
    surviving_automation: originalFiles.lines.map((_, i) => Number(i === originsIndex)),
  };
  function bundleResponse(files, live) {
    const bytes = Buffer.from(JSON.stringify(files));
    const manifest = structuredClone(source);
    if (live) manifest.options.history = "all";
    if (live) manifest.options.live_origins = true;
    else delete manifest.options.live_origins;
    manifest.files.sha256 = createHash("sha256").update(bytes).digest("hex");
    return [bytes, Buffer.from(JSON.stringify(manifest))];
  }
  const legacy = bundleResponse(legacyFiles, false);
  const live = bundleResponse(legacyFiles, true);
  const exported = bundleResponse({ ...legacyFiles, ...origins }, false);
  const empty = Object.fromEntries(Object.keys(originalFiles).map((k) => [k, k === "n" ? 0 : []]));
  const emptyBytes = Buffer.from(JSON.stringify(empty));
  const emptyManifest = structuredClone(source);
  Object.assign(emptyManifest.totals, { files: 0, binary_files: 0, lines: 0 });
  emptyManifest.files.sha256 = createHash("sha256").update(emptyBytes).digest("hex");
  const types = {
    ".js": "text/javascript",
    ".css": "text/css",
    ".html": "text/html",
    ".json": "application/json",
  };
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (!url.startsWith(base)) {
      unexpected.push(url);
      await route.abort();
      return;
    }
    const rel = url.slice(base.length);
    if (
      rel &&
      !/^assets\/[\w.-]+$/.test(rel) &&
      !/^bundle\/(manifest|timeline|files|surviving)\.json$/.test(rel)
    ) {
      unexpected.push(url);
      await route.abort();
      return;
    }
    if (rel === "bundle/surviving.json") {
      assert(scenario.startsWith("live"), "only a live bundle asks for surviving.json");
      const ready = await page.evaluate(() => window.readyEvents);
      requestOrigins(ready);
      await finishOrigins;
      await route.fulfill({
        status: scenario === "live-error" ? 500 : 200,
        json: scenario === "live-invalid" ? { ...origins, surviving_agent: [] } : origins,
      });
      return;
    }
    const path = rel.startsWith("bundle/")
      ? join(resolve(bundle), rel.slice(7))
      : join(dist, rel || "index.html");
    let body = await readFile(path);
    const fixture = scenario.startsWith("live")
      ? live
      : scenario === "exported"
        ? exported
        : scenario === "legacy"
          ? legacy
          : null;
    if (fixture && rel === "bundle/files.json") body = fixture[0];
    if (fixture && rel === "bundle/manifest.json") body = fixture[1];
    if (scenario === "empty" && rel === "bundle/files.json") body = emptyBytes;
    if (scenario === "empty" && rel === "bundle/manifest.json")
      body = Buffer.from(JSON.stringify(emptyManifest));
    if (rel === "bundle/manifest.json" && scenario === "bad")
      body = Buffer.from('{"schema":"fogline.bundle/99"}');
    if (rel === "bundle/manifest.json" && scenario === "bad-link") {
      const m = JSON.parse(body);
      m.files.href = "https://example.invalid/outside";
      body = Buffer.from(JSON.stringify(m));
    }
    if (rel === "bundle/manifest.json" && scenario === "checksum") {
      const m = JSON.parse(body);
      m.files.sha256 = "0".repeat(64);
      body = Buffer.from(JSON.stringify(m));
    }
    await route.fulfill({ status: 200, body, contentType: types[extname(path)] });
  });
  await page.addInitScript(() => {
    window.readyEvents = 0;
    window.addEventListener("fogline:ready", () => window.readyEvents++);
  });
  await page.goto(base);
  await page.waitForFunction(() => window.__fogline?.ready && window.readyEvents === 1);
  const cells = await page.evaluate(() => window.__fogline.cells);
  assert(cells > 0);
  const canvas = page.locator(".map-interaction");
  const bitmap = async () =>
    createHash("sha256")
      .update(await canvas.evaluate((c) => c.toDataURL()))
      .digest("hex");
  async function snap(name) {
    if (images) {
      await mkdir(images, { recursive: true });
      await page.screenshot({ path: join(images, `${name}.png`) });
    }
  }
  async function frame() {
    await page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  }
  const original = await bitmap();
  assert.equal(await page.getByRole("button", { name: "3 Surviving-line share" }).count(), 0);
  if (!source.totals.commits_agent)
    assert.equal(
      await page.getByRole("button", { name: /2 Churn/ }).getAttribute("aria-pressed"),
      "true",
    );
  if (source.options.history === "none") {
    await page.getByText("History was skipped", { exact: true }).waitFor();
    assert.equal((await page.locator(".scale").textContent()).trim(), "No data");
  }
  await snap("light-overview");
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await frame();
  assert.notEqual(await bitmap(), original);
  await snap("light-detail");
  await page.keyboard.press("0");
  await frame();
  assert.equal(await bitmap(), original);
  await page.keyboard.press("2");
  await frame();
  assert.equal(
    await page.getByRole("button", { name: /2 Churn/ }).getAttribute("aria-pressed"),
    "true",
  );
  await page.keyboard.press("1");
  if (source.options.history === "none") {
    assert.equal((await page.locator(".scale").textContent()).trim(), "No data");
  }
  await frame();
  const overview = await bitmap();
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await frame();
  assert.notEqual(await bitmap(), overview);
  const box = await canvas.boundingBox();
  let point;
  for (let y = 0.15; y < 1 && !point; y += 0.11)
    for (let x = 0.12; x < 1 && !point; x += 0.12) {
      const hit = { x: box.x + box.width * x, y: box.y + box.height * y };
      await page.mouse.move(hit.x, hit.y);
      if (await page.getByRole("tooltip").isVisible()) point = hit;
    }
  assert(point, "hover should expose a file");
  const hoveredPath = page.getByRole("tooltip").locator("strong");
  const pathname = await hoveredPath.textContent();
  const center = (bounds) => ({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  const before = center(box);
  await page.mouse.down();
  await page.mouse.move(before.x, before.y);
  await page.mouse.up();
  await page.mouse.click(before.x, before.y);
  await page.getByRole("heading", { name: "File details" }).waitFor();
  assert.equal(await page.locator(".filepath").textContent(), pathname);
  await frame();
  const after = center(await canvas.boundingBox());
  await page.mouse.move(after.x, after.y);
  assert.equal(await hoveredPath.textContent(), pathname);
  await page.getByRole("button", { name: "Copy path" }).click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), pathname);
  await page.getByRole("button", { name: "Close file details" }).click();
  await frame();
  assert.notEqual(await bitmap(), overview, "inspecting a file should preserve map zoom");
  await page.keyboard.press("0");
  await frame();
  assert.equal(await bitmap(), overview);
  await page.setViewportSize({ width: 320, height: 680 });
  const filesView = page.getByRole("button", { name: "Files", exact: true });
  await filesView.click();
  const firstFile = page.getByRole("row").nth(1).getByRole("button");
  const table = page.getByRole("region", { name: "File metrics table" });
  assert(await firstFile.evaluate((el) => el.closest("td").getBoundingClientRect().width >= 176));
  const nextPage = page.getByRole("button", { name: "Next", exact: true });
  const nextX = (await nextPage.boundingBox()).x;
  await table.press("ArrowRight");
  await page.waitForFunction(() => document.querySelector(".table-wrap")?.scrollLeft > 0);
  assert.equal((await nextPage.boundingBox()).x, nextX);
  const detailsTitle = page.getByRole("heading", { name: "File details" });
  const closeFile = page.getByRole("button", { name: "Close file details" });
  async function assertVisibleFocus(locator) {
    assert(
      await locator.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return document.activeElement === el && box.top >= 0 && box.bottom <= innerHeight;
      }),
      "keyboard focus should be visible in the viewport",
    );
  }
  await firstFile.press("Enter");
  await detailsTitle.waitFor();
  await frame();
  await assertVisibleFocus(detailsTitle);
  await snap("mobile-file-details");
  await closeFile.press("Enter");
  await detailsTitle.waitFor({ state: "hidden" });
  await frame();
  await assertVisibleFocus(firstFile);

  if (originalFiles.n > 20) {
    await firstFile.press("Enter");
    await detailsTitle.waitFor();
    await nextPage.press("Enter");
    await page.getByRole("status").filter({ hasText: /^21–/ }).waitFor();
    await closeFile.press("Enter");
    await detailsTitle.waitFor({ state: "hidden" });
    await frame();
    await assertVisibleFocus(filesView);

    const previousPage = page.getByRole("button", { name: "Previous", exact: true });
    await previousPage.press("Enter");
    await frame();
    assert(await previousPage.isDisabled());
    await assertVisibleFocus(firstFile);

    if (originalFiles.n <= 40) {
      await nextPage.press("Enter");
      await frame();
      assert(await nextPage.isDisabled());
      await assertVisibleFocus(firstFile);
    }
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.getByRole("button", { name: "Map", exact: true }).click();
  const aboutTrigger = page.getByRole("button", { name: "About this data" });
  const aboutDialog = page.getByRole("dialog", { name: "About this data" });
  const aboutClose = aboutDialog.getByRole("button", { name: "Close about this data" });
  await aboutTrigger.press("Enter");
  await aboutDialog.waitFor();
  assert((await aboutDialog.locator("li").count()) > 0);
  await assertVisibleFocus(aboutClose);
  await page.keyboard.press("Escape");
  await aboutDialog.waitFor({ state: "hidden" });
  await assertVisibleFocus(aboutTrigger);
  await aboutTrigger.press("Space");
  await aboutDialog.waitFor();
  await aboutClose.press("Enter");
  await aboutDialog.waitFor({ state: "hidden" });
  await assertVisibleFocus(aboutTrigger);
  await page.emulateMedia({ colorScheme: "dark" });
  await frame();
  await snap("dark-overview");
  await page.getByRole("button", { name: "Zoom in", exact: true }).click();
  await frame();
  await snap("dark-detail");
  const fills = page.locator(".map-fills");
  if (await fills.isVisible()) {
    const readyEvents = await page.evaluate(() => window.readyEvents);
    const lossRequested = await fills.evaluate((c) => {
      const loss = c.getContext("webgl2")?.getExtension("WEBGL_lose_context");
      loss?.loseContext();
      return Boolean(loss);
    });
    if (lossRequested) {
      await fills.waitFor({ state: "hidden" });
      await frame();
      assert.equal(
        await canvas.evaluate((c) => c.getContext("2d").getImageData(0, 0, 1, 1).data[3]),
        255,
      );
      assert.equal(await page.evaluate(() => window.readyEvents), readyEvents);
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await frame();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  for (const bad of ["bad", "bad-link", "checksum"]) {
    scenario = bad;
    await page.reload();
    await page
      .getByRole("heading", {
        name:
          bad === "bad" ? "This bundle needs a different viewer" : "The bundle could not be loaded",
      })
      .waitFor();
    assert.equal(await page.evaluate(() => window.readyEvents), 0);
  }
  scenario = "empty";
  await page.reload();
  await page.getByText("No files with drawable area").waitFor();
  assert.deepEqual(await page.evaluate(() => [window.__fogline.cells, window.readyEvents]), [0, 1]);
  await snap("no-files");

  await page.setViewportSize({ width: 1400, height: 900 });
  const survivingButton = page.getByRole("button", { name: "3 Surviving-line share" });
  const churnButton = page.getByRole("button", { name: "2 Churn" });
  const additionsButton = page.getByRole("button", {
    name: "1 Estimated added-line share",
  });
  for (const mode of ["live", "live-picked", "live-error", "live-invalid"]) {
    holdOrigins();
    scenario = mode;
    await page.reload();
    assert.equal(await originsRequested, 1, "the provenance request starts after first map ready");
    await page.getByText("Tracing surviving lines…").waitFor();
    assert.equal(await survivingButton.count(), 0);
    if (mode === "live-picked") {
      await churnButton.click();
      await page.getByRole("button", { name: "Zoom in", exact: true }).click();
      await frame();
    }
    releaseOrigins();
    if (mode === "live-error" || mode === "live-invalid") {
      await page.getByText("Surviving-line counts could not be loaded.").waitFor();
      await churnButton.click();
      assert.equal(await churnButton.getAttribute("aria-pressed"), "true");
      continue;
    }
    await survivingButton.waitFor();
    assert.equal(
      await (mode === "live-picked" ? churnButton : survivingButton).getAttribute("aria-pressed"),
      "true",
    );
    if (mode === "live-picked") {
      const zoomControl = page.getByRole("button", { name: "Zoom in", exact: true });
      assert(
        await zoomControl.evaluate((el) => document.activeElement === el),
        "live provenance keeps focus",
      );
      await frame();
      const zoomed = await bitmap();
      await page.keyboard.press("0");
      await frame();
      assert.notEqual(await bitmap(), zoomed, "live provenance keeps the zoomed camera");
    }
    await page.keyboard.press("1");
    assert.equal(await additionsButton.getAttribute("aria-pressed"), "true");
    await page.keyboard.press("3");
    assert.equal(await survivingButton.getAttribute("aria-pressed"), "true");
    assert.equal(await page.evaluate(() => window.readyEvents), 1);
  }
  scenario = "exported";
  await page.reload();
  await page.waitForFunction(() => window.readyEvents === 1);
  assert.equal(await survivingButton.getAttribute("aria-pressed"), "true");
  await filesView.click();
  const trackedPath = originalFiles.path[originsIndex];
  const originFile = page.getByRole("button", { name: trackedPath, exact: true });
  while (!(await originFile.count()) && (await nextPage.isEnabled())) await nextPage.click();
  await originFile.click();
  const details = page.locator(".details dl");
  const entries = Object.fromEntries(
    await details
      .locator("div")
      .evaluateAll((rows) =>
        rows.map((row) => [
          row.querySelector("dt").textContent,
          row.querySelector("dd").textContent,
        ]),
      ),
  );
  const lineCount = originalFiles.lines[originsIndex];
  assert.equal(
    entries["Agent-attributed share of surviving lines"],
    `${Math.round(100 / lineCount)}%`,
  );
  assert.equal(entries["Agent-attributed lines"], "1");
  assert.equal(entries["Bot lines"], "1");
  assert.equal(entries["Unsigned lines"], (lineCount - 2).toLocaleString("en-US"));

  if (images && originalFiles.surviving_agent) {
    // Capture the checked-in fixture's actual counts, in both themes.
    scenario = "actual";
    await page.reload();
    await survivingButton.waitFor();
    assert.equal(await survivingButton.getAttribute("aria-pressed"), "true");
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await page.keyboard.press("0");
      await frame();
      await snap(`surviving-${colorScheme}-overview`);
      await page.getByRole("button", { name: "Zoom in", exact: true }).click();
      await frame();
      await snap(`surviving-${colorScheme}-detail`);
    }
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(unexpected, []);
  console.log(
    `Passed map, hover, selection, copy, table, keyboard, theme, responsive, caveat, error, checksum, live and exported origins, and request checks (${cells} drawable cells).`,
  );
} finally {
  await browser.close();
}
