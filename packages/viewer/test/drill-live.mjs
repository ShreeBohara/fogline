// A real browser, the released CLI entry point and the local offline grader.
// Golden answers below come directly from the indicated upstream test cases.
// Each journey types the right answer with one practice history, then a
// wrong one with a fresh history: the wrong one records nothing and uses the
// function's one graded answer for the day, which a restart does not reset.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { chromium, firefox, webkit } from "playwright";
import { recordPaintedLabels } from "./dense.mjs";
import { checkEvidenceDestination } from "./living-fog.mjs";

const exec = promisify(execFile);
const [binArg, corpusArg, report, only] = process.argv.slice(2);
if (!binArg || !corpusArg)
  throw Error("Usage: node packages/viewer/test/drill-live.mjs BINARY CORPUS [REPORT] [CASE]");
const bin = resolve(binArg);
const corpus = resolve(corpusArg);
// CodebaseQA has no journey: no function in its tested modules has a value a
// prediction may hide. Its tests show the value they check, such as the
// "octocat" parse_github_url's test passes in its URL, or check nothing that
// can be typed.
const cases = [
  {
    name: "codegraph",
    engine: firefox,
    path: "src/search/identifier-segments.ts",
    symbol: "splitIdentifierSegments",
    expected: ["['parse', 'html5', 'doc']"],
    // The line above the blank checks the same function; its value would
    // show the pattern, so the exercise shows <hidden> in its place.
    earlier: "['base64', 'encode']",
  },
  {
    name: "graphify",
    engine: webkit,
    path: "graphify/serve.py",
    symbol: "_community_header",
    expected: ['"Community 12 — Auth & Sessions"'],
  },
  {
    name: "django",
    engine: chromium,
    path: "django/utils/termcolors.py",
    symbol: "colorize",
    expected: ['"\\x1b[mTest\\x1b[0m"'],
    earlier: '"\\x1b[31mTest\\x1b[0m"',
  },
  {
    name: "viewer",
    engine: chromium,
    path: "packages/viewer/src/source.ts",
    symbol: "readSource",
    expected: ['["a\\r", "", "b"]'],
  },
];

async function localMap(repo, env) {
  const child = spawn(bin, ["open", repo, "--json", "--no-browser"], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr.resume();
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, "line", { signal: AbortSignal.timeout(150000) }),
      once(child, "exit").then(([code]) => {
        throw Error(`Local map exited early (${code})`);
      }),
    ]);
    return {
      url: JSON.parse(line).url,
      close: async () => {
        if (child.exitCode === null && child.signalCode === null) {
          const stopped = once(child, "exit");
          child.kill();
          await stopped;
        }
      },
    };
  } catch (e) {
    child.kill();
    throw e;
  } finally {
    lines.close();
  }
}

async function runCase(c) {
  const state = await mkdtemp(join(tmpdir(), "fogline-journey-"));
  const fresh = await mkdtemp(join(tmpdir(), "fogline-journey-"));
  const repo = c.name === "viewer" ? process.cwd() : join(corpus, c.name);
  const env = { ...process.env, FOGLINE_STATE_DIR: state, CI: "1" };
  const browser = await c.engine.launch(
    c.engine === chromium && process.env.FOGLINE_CHROME
      ? { executablePath: process.env.FOGLINE_CHROME }
      : {},
  );
  let server;
  try {
    server = await localMap(repo, env);
    const viewport =
      c.name === "graphify" ? { width: 390, height: 844 } : { width: 1440, height: 900 };
    const page = await browser.newPage({ viewport });
    await page.addInitScript(recordPaintedLabels);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(60000);
    await page.goto(server.url);
    await page.getByRole("heading", { name: "Repository atlas" }).waitFor();
    await page.keyboard.press("/");
    const input = page.getByRole("combobox", { name: "Search paths and symbols" });
    await input.fill(c.symbol);
    await page
      .getByRole("option")
      .filter({ hasText: c.path })
      .filter({ hasText: c.symbol })
      .first()
      .click();
    // A function without a curated or observed test offers a check instead
    // (Graphify's here); both buttons start the same exercise.
    const named = c.symbol.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const trigger = page
      .getByRole("button", {
        name: new RegExp(
          `^(Practice ${named} with a project test|Check for an exercise for ${named})$`,
        ),
      })
      .first();
    await trigger.waitFor();
    const route = new URL(page.url()).hash;
    if (c.name === "viewer") {
      // A neighboring function has no observed test. Its check can decline;
      // the suggested source is a normal history entry and never runs a test itself.
      const unknown = "originAt";
      await page.keyboard.press("/");
      await input.fill(unknown);
      await page
        .getByRole("option")
        .filter({ hasText: c.path })
        .filter({ hasText: unknown })
        .first()
        .click();
      const unchecked = page.getByRole("button", {
        name: `Check for an exercise for ${unknown}`,
        exact: true,
      });
      await unchecked.waitFor();
      assert.equal(await unchecked.count(), 1);
      assert.ok((await unchecked.innerText()).includes("Check for an exercise"));
      assert.equal(await unchecked.locator("code").innerText(), "originAt()");
      const original = new URL(page.url()).hash;
      let checks = 0;
      const requests = (req) => {
        if (new URL(req.url()).pathname.endsWith("/drill/start")) checks++;
      };
      page.on("request", requests);
      await page.route(
        "**/drill/start",
        (r) =>
          r.fulfill({
            status: 422,
            contentType: "application/json",
            body: JSON.stringify({ error: "No project test selected for this function." }),
          }),
        { times: 1 },
      );
      await unchecked.click();
      const declined = page.getByRole("dialog", { name: "Exercise unavailable" });
      const alternative = declined.getByRole("link", { name: "Open readSource()" });
      await alternative.waitFor();
      assert.equal(new URL(page.url()).hash, original);
      await alternative.click();
      await trigger.waitFor();
      assert.equal(await trigger.count(), 1);
      assert.equal(await page.locator("dialog.function-drill[open]").count(), 0);
      await page.goBack();
      await unchecked.waitFor();
      assert.equal(new URL(page.url()).hash, original);
      assert.equal(
        checks,
        1,
        "the fallback opens source and Back restores it without another preflight",
      );
      page.off("request", requests);
      await page.goto(server.url + route);
      await trigger.waitFor();
      // A failed retry removes its focused button. Escape should leave the reader at the call.
      await page.route(
        "**/drill/start",
        (route) =>
          route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: "Start local Docker." }),
          }),
        { times: 2 },
      );
      await trigger.click();
      await page.getByRole("heading", { name: "Local grader unavailable" }).waitFor();
      assert.equal(await page.getByText("Choose an exercise type").count(), 0);
      assert.equal(await page.locator("dialog.function-drill[open] a").count(), 0);
      await page.getByRole("button", { name: "Retry project test" }).click();
      await page.getByRole("heading", { name: "Local grader unavailable" }).waitFor();
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("dialog.function-drill[open]").count(), 0);
      assert.equal(new URL(page.url()).hash, route, "Escape closes only the practice dialog");
      await trigger.waitFor();
    }
    const startedAt = performance.now();
    await trigger.click();
    const sheet = page.locator("dialog.function-drill[open]");
    const value = sheet.locator(".drill-typed input");
    await value.waitFor({ timeout: 145000 });
    const prepareMs = Math.round(performance.now() - startedAt);
    const testBlank = sheet.locator(".drill-excerpt mark");
    assert.equal(await testBlank.textContent(), "<?>");
    const shownTest = await sheet.locator(".drill-excerpt pre code").first().textContent();
    if (c.earlier) {
      assert.ok(shownTest.includes("<hidden>"), shownTest);
      assert.ok(!shownTest.includes(c.earlier), shownTest);
    }
    if (c.name === "django") {
      const originalSize = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 780 });
      const excerpt = sheet.locator(".drill-excerpt").first().locator("pre code");
      const layout = await excerpt.evaluate((code) => {
        const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
        const rectFor = (needle) => {
          walker.currentNode = code;
          while (walker.nextNode()) {
            const node = walker.currentNode;
            const offset = node.textContent.indexOf(needle);
            if (offset < 0) continue;
            const range = document.createRange();
            range.setStart(node, offset);
            range.setEnd(node, offset + needle.length);
            return Array.from(range.getClientRects(), (r) => r.y);
          }
          return [];
        };
        return {
          lines: code.textContent.split("\n").length,
          row: Number.parseFloat(getComputedStyle(code.parentElement).lineHeight),
          declaration: rectFor("def test_colorize_fg_bg"),
          assertion: rectFor("assertEqual"),
          literal: rectFor('"Test"'),
        };
      });
      // The exercise hides the last value the test checks, so the excerpt
      // shows the declaration and the three lines above the blank.
      assert.equal(layout.lines, 5);
      assert.equal(layout.literal.length, 1, "the quoted input stays on one visual line");
      assert.ok(
        Math.abs(layout.assertion[0] - layout.declaration[0] - layout.row) <= 2,
        "indentation must not occupy a blank visual row before the assertion",
      );
      await page.setViewportSize(originalSize);
    }
    // Nothing on the page offers the answer to pick: it has to be typed.
    assert.equal(await sheet.locator(".drill-choices button").count(), 0);
    const grade = sheet.getByRole("button", { name: "Check with project test" });
    const proofs = async () =>
      page.evaluate(
        async (u) => (await (await fetch(u)).json()).proofs,
        new URL("drill/proofs", server.url).href,
      );
    // A call computes instead of predicting. It is refused before any test
    // runs, so the day's one graded answer is still there.
    await value.fill(`${c.symbol}()`);
    await grade.click();
    await sheet
      .getByText("Names, calls and operators are not accepted", { exact: false })
      .waitFor();
    assert.deepEqual(await proofs(), []);
    const rightAt = performance.now();
    await value.fill(c.expected[0]);
    await grade.click();
    await sheet.getByRole("heading", { name: "Project test passed" }).waitFor();
    const rightMs = Math.round(performance.now() - rightAt);
    const notice = await sheet.getByRole("status").textContent();
    const nextReview = notice.match(/Review it again on (\d{4}-\d{2}-\d{2}) UTC/);
    assert.ok(nextReview, "The passed exercise must return its next date");
    await sheet.getByRole("figure", { name: "Practiced source" }).waitFor();
    const first = await proofs();
    assert.equal(first.length, 1);
    const showMap = sheet.getByRole("button", { name: "Show on map" });
    for (const colorScheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme });
      await showMap.hover();
      const contrast = await showMap.evaluate((button) => {
        const ctx = document.createElement("canvas").getContext("2d");
        function luminance(color) {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data, (n) => {
            const v = n / 255;
            return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        const style = getComputedStyle(button);
        const values = [luminance(style.color), luminance(style.backgroundColor)].sort(
          (a, b) => a - b,
        );
        return (values[1] + 0.05) / (values[0] + 0.05);
      });
      assert(contrast >= 4.5, `Show on map hover contrast is ${contrast} in ${colorScheme}`);
    }
    await showMap.click();
    const location = page.locator(".proof-location");
    await location.getByText(new RegExp(c.symbol)).waitFor();
    assert.match(
      await location.textContent(),
      /Project test passed.*practiced L\d+–\d+.*\/100 file evidence/,
    );
    await page.reload();
    await page.goto(server.url + route);
    await page
      .getByRole("button", { name: `Practice ${c.symbol} again with a project test`, exact: true })
      .first()
      .waitFor();
    // Reopen on another random port, proving the proof came from the local
    // receipt store and not the page, its in-memory service or localStorage.
    await server.close();
    server = await localMap(repo, env);
    await page.goto(server.url + route);
    await page
      .getByRole("button", { name: `Practice ${c.symbol} again with a project test`, exact: true })
      .first()
      .waitFor();
    assert.deepEqual(await proofs(), first);
    await page.getByRole("button", { name: "Evidence", exact: true }).click();
    const receipt = page.getByRole("region", { name: "Local practice history" });
    const proof = first[0];
    assert((await receipt.innerText()).includes(`Practiced L${proof.first}–${proof.last}`));
    assert.ok(proof.test && proof.selector && proof.assertion && proof.testLine > 0);
    // The recorded assertion hides the answer, so a review cannot copy it.
    assert.ok(proof.assertion.includes("<?>"), proof.assertion);
    assert.ok(!proof.assertion.includes(c.expected[0]), proof.assertion);
    assert((await receipt.innerText()).includes(`${proof.test}:${proof.testLine}`));
    assert((await receipt.innerText()).includes(proof.selector));
    assert.equal(await receipt.locator("pre").textContent(), proof.assertion);
    // Follow the returning visitor's recorded-evidence total to the exact
    // practiced callable after a fresh server start. Navigation runs no tests.
    const scope = new URLSearchParams({ folder: c.path.slice(0, c.path.lastIndexOf("/")) });
    if (c.name === "django") await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(`${server.url}#${scope}`);
    const evidenceSummary = page.locator(".map-scope summary");
    await evidenceSummary.getByText("Recorded evidence", { exact: true }).waitFor();
    await evidenceSummary.click();
    const evidenceLink = page
      .getByRole("region", { name: "Files with recorded evidence" })
      .getByRole("link")
      .filter({ hasText: c.path });
    await evidenceLink.waitFor();
    assert(
      (await evidenceLink.textContent()).includes(
        `Practiced ${c.symbol}() · L${proof.first}–${proof.last}`,
      ),
    );
    let startsOnVisit = 0;
    const countStart = (req) => {
      if (new URL(req.url()).pathname.endsWith("/drill/start")) startsOnVisit++;
    };
    page.on("request", countStart);
    await evidenceLink.click();
    await page
      .getByRole("button", { name: `Practice ${c.symbol} again with a project test`, exact: true })
      .waitFor();
    await checkEvidenceDestination(page, proof.first);
    const practicedRoute = new URLSearchParams(new URL(page.url()).hash.slice(1));
    assert.equal(practicedRoute.get("line"), String(proof.first));
    assert.equal(practicedRoute.get("file"), c.path);
    await page.goBack();
    await evidenceLink.waitFor();
    assert.equal(new URL(page.url()).hash, `#${scope}`);
    assert(await evidenceLink.evaluate((link) => link === document.activeElement));
    assert.equal(startsOnVisit, 0);
    page.off("request", countStart);
    if (c.name === "codegraph") {
      // Follow only the durable painted checkmarks, with no use of search or
      // knowledge of the file's path to decide where to click.
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(server.url + "?dense");
      await page.locator(".practice-key").waitFor();
      await page.locator(".guide ol").waitFor();
      assert(
        !(await page.locator(".guide-practice button").allTextContents()).some((text) =>
          text.includes(c.symbol),
        ),
        "the guide retires a passed starter after a fresh server load",
      );
      let reached = "";
      for (let step = 0; step < 16 && !reached; step++) {
        await page.waitForFunction(() => window.atlasLabels.some((label) => label.text === "✓"));
        const point = await page.evaluate(() => {
          const { x, y } = window.atlasLabels.find((label) => label.text === "✓");
          const box = document.querySelector(".map-interaction").getBoundingClientRect();
          return { x: box.x + x + 3, y: box.y + y - 3 };
        });
        const before = page.url();
        await page.mouse.click(point.x, point.y);
        await page.waitForURL((url) => url.href !== before);
        await page.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        const location = new URLSearchParams(new URL(page.url()).hash.slice(1));
        if (location.has("folder")) assert(c.path.startsWith(location.get("folder") + "/"));
        reached = location.get("file") || "";
      }
      assert.equal(reached, c.path, "the restarted map leads back to the practiced file");
      assert.equal(
        new URLSearchParams(new URL(page.url()).hash.slice(1)).get("line"),
        String(proof.first),
        "the file marker opens the practiced source line",
      );
    }
    if (c.name === "codegraph") {
      const call = new URLSearchParams(route.slice(1));
      call.set("line", "147");
      call.set("panel", "code");
      await page.goto(server.url + "#" + call);
      const token = page.locator("#source-line-147").getByRole("button", {
        name: "Preview local declaration of splitIdentifierSegments",
      });
      await token.click();
      const preview = page.getByRole("dialog", {
        name: "Local declaration of splitIdentifierSegments",
      });
      assert.match(await preview.locator("pre").innerText(), /function splitIdentifierSegments/);
      await page.keyboard.press("Escape");
      await token.click();
      await preview.getByRole("button", { name: "Open declaration at line 30" }).click();
      await page.waitForURL((url) => new URLSearchParams(url.hash.slice(1)).get("line") === "30");
      await page.goBack();
      await token.waitFor();
      assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("line"), "147");
    }
    const { stdout } = await exec(bin, ["who", "--repo", repo, "--", c.path], {
      env,
      maxBuffer: 8 * 1024 * 1024,
    });
    const who = JSON.parse(stdout);
    assert.equal(who.verified_lines, first[0].last - first[0].first + 1);
    const queue = JSON.parse(
      (await exec(bin, ["reviews", "--repo", repo, "--all", "--json"], { env })).stdout,
    );
    assert.equal(queue.reviews.length, 1);
    assert.equal(queue.reviews[0].due_date, nextReview[1]);
    assert.equal(queue.reviews[0].reviewed_days, 1);

    // Someone else, with no practice yet, answers wrong.
    await server.close();
    const freshEnv = { ...env, FOGLINE_STATE_DIR: fresh };
    server = await localMap(repo, freshEnv);
    await page.setViewportSize(viewport);
    await page.goto(server.url + route);
    await trigger.click();
    await value.waitFor({ timeout: 145000 });
    const wrongAt = performance.now();
    await value.fill('"not the answer"');
    await grade.click();
    await sheet.getByRole("heading", { name: "Project test failed" }).waitFor();
    const wrongMs = Math.round(performance.now() - wrongAt);
    assert.match(
      await sheet.getByRole("status").textContent(),
      /no practice was recorded\. This function can be graded again on \d{4}-\d{2}-\d{2} UTC\./,
    );
    assert.equal(await sheet.getByText("Choose an exercise type").count(), 0);
    assert.equal(await sheet.locator(".drill-typed").count(), 0);
    assert.deepEqual(await proofs(), []);
    await sheet.getByRole("button", { name: "Return to code" }).click();
    // A new server process reads the stored claim and refuses before any
    // container runs.
    await server.close();
    server = await localMap(repo, freshEnv);
    await page.goto(server.url + route);
    const refusedAt = performance.now();
    await trigger.click();
    await page.getByRole("heading", { name: "Exercise unavailable" }).waitFor();
    const refusedMs = Math.round(performance.now() - refusedAt);
    assert.match(
      await sheet.getByRole("status").first().textContent(),
      /already has a graded answer today/,
    );
    assert.deepEqual(await proofs(), []);
    assert.equal(errors.length, 0, errors.join("\n"));
    return {
      repository: c.name,
      revision: who.head,
      engine: c.engine.name(),
      file: c.path,
      symbol: c.symbol,
      wrong: "failed",
      correct: "passed",
      restarted: true,
      refused_after_wrong_answer: true,
      next_review: nextReview[1],
      prepare_ms: prepareMs,
      wrong_grade_ms: wrongMs,
      correct_grade_ms: rightMs,
      refusal_ms: refusedMs,
      verified_lines: who.verified_lines,
    };
  } finally {
    await browser.close();
    await server?.close();
    await rm(state, { recursive: true, force: true });
    await rm(fresh, { recursive: true, force: true });
  }
}

const result = [];
for (const c of cases.filter((c) => !only || c.name === only)) {
  try {
    const row = await runCase(c);
    result.push(row);
    console.log(JSON.stringify(row));
  } catch (e) {
    result.push({ repository: c.name, error: String(e) });
    console.error(c.name, String(e));
  }
  if (report) await writeFile(report, `${JSON.stringify(result, null, 2)}\n`);
}
if (!result.length || result.some((r) => r.error)) process.exitCode = 1;
