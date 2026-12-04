// A real browser, the released CLI entry point and the local offline grader.
// Golden answers below come directly from the indicated upstream test cases.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { chromium, firefox, webkit } from "playwright";

const exec = promisify(execFile);
const [binArg, corpusArg, report, only] = process.argv.slice(2);
if (!binArg || !corpusArg)
  throw Error("Usage: node packages/viewer/test/drill-live.mjs BINARY CORPUS [REPORT] [CASE]");
const bin = resolve(binArg);
const corpus = resolve(corpusArg);
const cases = [
  {
    name: "codebaseqa",
    engine: chromium,
    path: "apps/api/src/core/github/repo_manager.py",
    symbol: "parse_github_url",
    expected: ['"octocat"'],
  },
  {
    name: "codegraph",
    engine: firefox,
    path: "src/search/identifier-segments.ts",
    symbol: "splitIdentifierSegments",
    expected: ["['parse', 'html', 'document']"],
  },
  {
    name: "graphify",
    engine: webkit,
    path: "graphify/paths.py",
    symbol: "write_json_atomic",
    expected: ['{"nodes": [1, 2], "x": "é"}'],
  },
  {
    name: "django",
    engine: chromium,
    path: "django/utils/termcolors.py",
    symbol: "colorize",
    expected: ['"\\x1b[31mTest\\x1b[0m"'],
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
    const page = await browser.newPage({
      viewport: c.name === "graphify" ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    });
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
    const trigger = page
      .getByRole("button", { name: `Verify ${c.symbol} with a project test`, exact: true })
      .first();
    await trigger.waitFor();
    const route = new URL(page.url()).hash;
    const startedAt = performance.now();
    await trigger.click();
    const sheet = page.locator("dialog.function-drill[open]");
    const choices = sheet.locator(".drill-choices button");
    await choices.first().waitFor({ timeout: 145000 });
    const prepareMs = Math.round(performance.now() - startedAt);
    const testBlank = sheet.locator(".drill-excerpt mark");
    assert.equal(await testBlank.textContent(), "<?>");
    const text = await choices.locator("code").allTextContents();
    const right = text.findIndex((a) => c.expected.includes(a));
    assert.ok(right >= 0, `No independent expected answer for ${c.name}: ${JSON.stringify(text)}`);
    const wrong = text.findIndex((_, i) => i !== right);
    assert.ok(wrong >= 0);
    const grade = sheet.getByRole("button", { name: "Check with project test" });
    const wrongAt = performance.now();
    await choices.nth(wrong).click();
    await grade.click();
    await sheet.getByText("The project test failed with that answer. Try again.").waitFor();
    const wrongMs = Math.round(performance.now() - wrongAt);
    const proofs = async () =>
      page.evaluate(
        async (u) => (await (await fetch(u)).json()).proofs,
        new URL("drill/proofs", server.url).href,
      );
    assert.deepEqual(await proofs(), []);
    const rightAt = performance.now();
    await choices.nth(right).click();
    await grade.click();
    await sheet.getByRole("heading", { name: "Project test passed" }).waitFor();
    const rightMs = Math.round(performance.now() - rightAt);
    const notice = await sheet.getByRole("status").textContent();
    const nextReview = notice.match(/Review it again on (\d{4}-\d{2}-\d{2}) UTC/);
    assert.ok(nextReview, "The passed exercise must return its next date");
    await sheet.getByRole("figure", { name: `Practiced source for ${c.symbol}` }).waitFor();
    const first = await proofs();
    assert.equal(first.length, 1);
    await sheet.getByRole("button", { name: "Show on map" }).click();
    const location = page.locator(".proof-location");
    await location.getByText(new RegExp(c.symbol)).waitFor();
    assert.match(await location.textContent(), /verified L\d+–\d+.*\/100 file evidence/);
    await page.reload();
    await page.goto(server.url + route);
    await page
      .getByRole("button", { name: `Practice ${c.symbol} with a project test`, exact: true })
      .first()
      .waitFor();
    // Reopen on another random port, proving the proof came from the local
    // receipt store and not the page, its in-memory service or localStorage.
    await server.close();
    server = await localMap(repo, env);
    await page.goto(server.url + route);
    await page
      .getByRole("button", { name: `Practice ${c.symbol} with a project test`, exact: true })
      .first()
      .waitFor();
    assert.deepEqual(await proofs(), first);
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
      next_review: nextReview[1],
      prepare_ms: prepareMs,
      wrong_grade_ms: wrongMs,
      correct_grade_ms: rightMs,
      verified_lines: who.verified_lines,
    };
  } finally {
    await browser.close();
    await server?.close();
    await rm(state, { recursive: true, force: true });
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
