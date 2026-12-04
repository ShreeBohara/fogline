// A source-free repository with a wide, flat test collection beside the
// nested directories of an invented framework. Build it in memory at test time.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const subjects =
  "auth cache codec cookie cursor event field form header index locale mail model query render route schema signal stamp stream template token trace upload".split(
    " ",
  );
const cases =
  "alias archive arrays batch bounds charset client dates decode default delete empty encode errors escape expiry filter format groups headers invalid limits mapper nested ordering parse pending policy range request retry search session sort update values".split(
    " ",
  );

export function denseScenario(template, narrowRange = false) {
  const manifest = structuredClone(template);
  const paths = [];
  for (const subject of subjects)
    for (const name of cases) paths.push(`tests/test_${subject}_${name}.py`);
  for (const group of ["database", "routing", "templates", "validation"])
    for (const topic of ["adapters", "handlers", "types"])
      for (const subject of subjects) paths.push(`framework/${group}/${topic}/${subject}.py`);
  for (const shelf of ["guides", "internals", "reference", "tutorials"])
    for (const name of cases) paths.push(`docs/${shelf}/${name}.md`);
  const generated = "grammars/query/parser.c";
  paths.push(generated);
  if (narrowRange) {
    paths.length = 0;
    for (const subject of subjects) {
      for (const name of ["cascade", "resolver", "sequence"]) {
        paths.push(`src/resolution/${subject}${name}-lookup.py`);
      }
    }
  }
  paths.sort();
  const files = { n: paths.length, langs: ["C", "Markdown", "Python"], path: paths };
  const regions = [];
  for (const [i, path] of paths.entries()) {
    const lines = path === generated ? 4_000_000 : 15 + ((i * 43) % 381);
    // Adjacent districts have different evidence, so a broken fog ramp or
    // hatch is visible at overview scale, before individual files are exposed.
    const district = path.startsWith("tests/") ? path.split("_")[1] : path.split("/")[1];
    const band = [...district].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 4;
    const agent = band === 0 || (band === 1 && i % 3 !== 0);
    const commits = 1 + (i % 13);
    const at = manifest.repo.head.committed_at;
    const row = {
      bytes: lines * 37,
      lines,
      lang: path.endsWith(".py") ? 2 : path.endsWith(".md") ? 1 : 0,
      flags: path === generated ? 2 : 0,
      commits,
      commits_agent: agent ? commits : 0,
      added: lines + commits - 1,
      added_agent: agent ? lines + commits - 1 : 0,
      added_automation: 0,
      deleted: commits - 1,
      authors: 1,
      first_at: at - commits * 86400,
      last_at: at,
      surviving_agent: agent ? lines : 0,
      surviving_automation: 0,
    };
    for (const [key, value] of Object.entries(row)) {
      files[key] ??= [];
      files[key].push(value);
    }
    regions.push({
      edit_at: agent ? null : at,
      review_at: band === 2 && i % 3 === 0 ? at : null,
      human_lines: band === 3 ? lines : 0,
      top_commits: commits,
      months: [0, row.added, row.added_agent],
    });
  }
  const total = (key) => files[key].reduce((sum, n) => sum + n, 0);
  const timeline = { bucket: "month", t: ["2026-03"], regions };
  for (const key of ["commits", "commits_agent", "added", "added_agent"])
    timeline[key] = [total(key)];
  manifest.repo.name = "fieldnotes";
  Object.assign(manifest.options, { source: false, structure: false });
  Object.assign(manifest.totals, {
    files: paths.length,
    lines: total("lines"),
    commits: total("commits"),
    commits_agent: total("commits_agent"),
    commits_automation: 0,
    merge_commits: 0,
    added: total("added"),
    added_agent: total("added_agent"),
    deleted: total("deleted"),
    added_automation: 0,
    by_signature: [{ id: "codex", commits: total("commits_agent"), added: total("added_agent") }],
  });
  const body = { "files.json": JSON.stringify(files), "timeline.json": JSON.stringify(timeline) };
  for (const key of ["files", "timeline"])
    manifest[key].sha256 = createHash("sha256").update(body[`${key}.json`]).digest("hex");
  manifest.repo.head.sha = createHash("sha1").update(body["files.json"]).digest("hex");
  body["manifest.json"] = JSON.stringify(manifest);
  return { body };
}

// Record the labels actually painted on the interaction canvas and their CSS
// positions. This catches a missing label even if its small patch of pixels
// passes the page-level screenshot tolerance. Only runs on this scenario.
export function recordPaintedLabels() {
  if (location.search !== "?dense") return;
  const proto = CanvasRenderingContext2D.prototype;
  const transform = proto.setTransform,
    fill = proto.fillText;
  window.atlasLabels = [];
  proto.setTransform = function (...args) {
    if (this.canvas.classList.contains("map-interaction")) window.atlasLabels = [];
    return transform.apply(this, args);
  };
  proto.fillText = function (text, x, y, ...args) {
    if (this.canvas.classList.contains("map-interaction")) window.atlasLabels.push({ text, x, y });
    return fill.call(this, text, x, y, ...args);
  };
}

export async function checkDenseAtlas({
  page,
  open,
  frame,
  fitsViewport,
  snapshot,
  desktop,
  phone,
}) {
  await page.addInitScript(recordPaintedLabels);
  await page.setViewportSize(desktop);
  await page.emulateMedia({ colorScheme: "light" });
  await open("dense", "?dense");
  const canvas = page.locator(".map-interaction");
  const tip = page.getByRole("tooltip");
  const labelTexts = () => page.evaluate(() => window.atlasLabels.map((label) => label.text));
  async function chooseLabel(text) {
    const label = await page.evaluate(
      (s) => window.atlasLabels.find((label) => label.text === s),
      text,
    );
    assert(label, `expected the atlas to draw ${text}`);
    const box = await canvas.boundingBox();
    // Use the label baseline to pick the same visible target a reader can see.
    const pos = { x: box.x + label.x + 2, y: box.y + label.y - 3 };
    await page.mouse.move(pos.x, pos.y);
    await tip.waitFor();
    const destination = await tip.locator("strong").textContent();
    await page.mouse.click(pos.x, pos.y);
    await page.mouse.move(1, 1);
    await frame(page);
    return destination;
  }
  for (const theme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme: theme });
    await frame(page);
    const labels = await labelTexts();
    for (const name of ["framework/", "tests/", "docs/"])
      assert(labels.includes(name), `missing named district ${name}`);
    assert(!labels.includes("grammars/"), "giant generated parser has no default territory");
    await fitsViewport(page);
    await snapshot(`dense-${theme}-overview`);
  }
  await page.emulateMedia({ colorScheme: "light" });
  const scope = page.getByRole("checkbox", { name: /Include generated/ });
  await scope.check();
  await page.waitForFunction(() => window.atlasLabels.some((label) => label.text === "grammars/"));
  await scope.uncheck();
  await page.waitForFunction(() => !window.atlasLabels.some((label) => label.text === "grammars/"));
  await frame(page);
  assert.equal(await chooseLabel("tests/"), "tests/");
  assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("folder"), "tests");
  const range = (await labelTexts()).find((name) => name.startsWith("⊞") && name.includes("*"));
  assert(range, "wide test directory renders a named file range");
  assert.match(await chooseLabel(range), /^Range · test_/u);
  await page.locator(".range-focus").waitFor();
  const rangeRoute = new URL(page.url()).hash;
  assert(new URLSearchParams(rangeRoute.slice(1)).has("range"));
  const rangeCrumb = page.locator('.breadcrumbs [aria-current="location"]');
  assert.equal(await rangeCrumb.textContent(), `Range · ${range.slice(2)}`);
  const prefix = range.slice(2, -1);
  const inRange = (filename) => filename.startsWith(prefix);
  const rangeCount = cases.length;
  assert.equal(await page.locator(".range-focus").textContent(), `${rangeCount} mapped files`);
  assert.equal(
    await page.locator(".scope span").textContent(),
    `${rangeCount} mapped files in this range`,
  );
  assert((await page.locator(".guide ol b").allTextContents()).every(inRange));
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await page.reload();
  const included = page.locator(".list-head span");
  await included.waitFor();
  assert.equal(await included.textContent(), `${rangeCount} included files`);
  const list = page.locator("tbody button");
  assert((await list.locator("strong").allTextContents()).every(inRange));
  await list.first().click();
  await page.getByRole("heading", { name: "Source was omitted" }).waitFor();
  await page.goBack();
  await included.waitFor();
  assert.equal(await included.textContent(), `${rangeCount} included files`);
  await page.goBack();
  await page.locator(".range-focus").waitFor();
  assert.equal(new URL(page.url()).hash, rangeRoute);
  await page.reload();
  await page.locator(".range-focus").waitFor();
  assert.equal(await rangeCrumb.textContent(), `Range · ${range.slice(2)}`);
  await page.getByRole("button", { name: "tests", exact: true }).click();
  assert(!new URLSearchParams(new URL(page.url()).hash.slice(1)).has("range"));
  await page.goBack();
  await page.locator(".range-focus").waitFor();
  await frame(page);
  const filename = (await labelTexts()).find((name) => /^test_\w+_\w+\.py$/u.test(name));
  assert(filename, "entering the range reveals full filenames");
  await snapshot("dense-light-range");
  const selected = await chooseLabel(filename);
  assert.equal(selected, `tests/${filename}`);
  const details = page.getByRole("complementary", { name: "File details" });
  await details.getByRole("heading", { name: filename, exact: true }).waitFor();
  await details.getByRole("heading", { name: "Source was omitted" }).waitFor();
  assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("file"), selected);
  await page.goBack();
  await page.locator(".range-focus").waitFor();
  await page.setViewportSize(phone);
  await frame(page);
  const phoneFileLabels = await labelTexts();
  assert.equal(await page.evaluate(() => window.__fogline.cells), rangeCount);
  assert(
    phoneFileLabels.length > rangeCount && phoneFileLabels.some((label) => /^…\w/u.test(label)),
    "narrow focused tiles wrap filenames and expose their distinguishing part",
  );
  await open("dense", "?dense");
  await fitsViewport(page);
  const labels = await labelTexts();
  assert(
    labels.includes("tests/") && labels.includes("framework/"),
    `phone retains named districts: ${labels.slice(0, 24).join(", ")}`,
  );
  await snapshot("dense-phone-overview");
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open("narrow-range", "?dense#folder=src%2Fresolution");
  await frame(page);
  const rows = await page.evaluate(() => window.atlasLabels);
  const wrapped = rows.filter((label) => label.text.startsWith("–"));
  assert(wrapped.length, "the narrow directory exercises two-line range names");
  let measured = 0;
  for (const endpoint of wrapped) {
    const count = rows.find(
      (label) =>
        label.x === endpoint.x &&
        label.y >= endpoint.y &&
        label.y <= endpoint.y + 25 &&
        /^\d+ mapped/.test(label.text),
    );
    if (count) {
      measured++;
      assert(count.y - endpoint.y >= 12, `mapped count overlaps ${endpoint.text}`);
    }
  }
  assert(measured, "a wrapped range shows a mapped-file count beneath its endpoints");
  await chooseLabel(wrapped[0].text);
  const status = page.locator(".range-focus");
  await status.waitFor();
  const countBounds = await status.boundingBox();
  const pauseBounds = await page.getByRole("button", { name: "Pause fog motion" }).boundingBox();
  assert(
    countBounds.x + countBounds.width <= pauseBounds.x,
    "range count and motion control have independent space",
  );
  assert(
    await status.evaluate(
      (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
    ),
    "the entire mapped-file count is visible",
  );

  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open("dense", "?keyboard");
  const caption = page.locator(".map-key-caption strong");
  const ring = page.locator(".map-key-ring");
  for (let i = 0; i < 32 && !(await canvas.evaluate((el) => el === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  assert(await canvas.evaluate((el) => el === document.activeElement), "Tab reaches the drawn map");
  await caption.waitFor();
  const stepTo = async (match) => {
    const seen = new Set();
    for (;;) {
      const label = await caption.textContent();
      if (match.test(label)) return label;
      assert(!seen.has(label), `visible map did not contain ${match}`);
      seen.add(label);
      await page.keyboard.press("ArrowRight");
    }
  };
  await stepTo(/^Folder · tests\/$/u);
  const ringStyle = await ring.evaluate((el) => ({
    border: getComputedStyle(el).borderTopWidth,
    width: el.offsetWidth,
    height: el.offsetHeight,
  }));
  assert(
    parseFloat(ringStyle.border) >= 2 && ringStyle.width > 2 && ringStyle.height > 2,
    "the focused territory has a visible ring",
  );
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    () => new URLSearchParams(location.hash.slice(1)).get("folder") === "tests",
  );
  await frame(page);
  const chosenRange = await stepTo(/^Range · /u);
  await page.keyboard.press("Enter");
  await page.locator(".range-focus").waitFor();
  const chosenFile = (await stepTo(/^File · tests\//u)).slice("File · ".length);
  await page.keyboard.press("Enter");
  await details.getByRole("heading", { name: chosenFile.split("/").at(-1), exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await caption.waitFor();
  assert(
    await canvas.evaluate((el) => el === document.activeElement),
    "closing the reader restores the map stop",
  );
  assert.equal(await caption.textContent(), `File · ${chosenFile}`);
  await page.keyboard.press("Escape");
  await frame(page);
  assert.equal(await caption.textContent(), chosenRange, "leaving a range restores its entrance");
  await page.keyboard.press("Escape");
  await frame(page);
  assert.equal(
    await caption.textContent(),
    "Folder · tests/",
    "leaving a folder restores its entrance",
  );
  await page.keyboard.press("Tab");
  assert.equal(await ring.count(), 0, "the cursor leaves the map with focus");
}
