// Exercise the shipped viewer through Fogline's real loopback server.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { installDrawProbe, measureMotion } from "./motion.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const requireViewer = createRequire(new URL("../../packages/viewer/package.json", import.meta.url));
const help = `Usage: cargo xtask bench e2e [--bin FILE] [--repo DIR | --django DIR | --synthetic-7000]
                           [--runs N] [--artifacts DIR] [--measure-origins] [--baseline-bin FILE]

Uses the release binary in target/release by default. With no repository,
creates a deterministic Git fixture. --django checks the pinned corpus SHA,
does one warm-up run, and enforces the 15 s startup and 500 ms paint budgets.
--synthetic-7000 checks first paint and measures production pan and zoom draws.
Artifacts default to target/bench/e2e.`;
const timeout = 30_000;
const gzipBudget = 700_000;

function options() {
  const { values } = parseArgs({
    options: {
      bin: { type: "string" },
      "baseline-bin": { type: "string" },
      repo: { type: "string" },
      django: { type: "string" },
      "synthetic-7000": { type: "boolean" },
      "measure-origins": { type: "boolean" },
      runs: { type: "string" },
      artifacts: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return null;
  const largeFixture = !!values["synthetic-7000"];
  if ([values.repo, values.django, largeFixture].filter(Boolean).length > 1) {
    throw Error("Choose --repo, --django or --synthetic-7000.");
  }
  const runs = Number(values.runs ?? (values.django ? 5 : 3));
  if (!Number.isInteger(runs) || runs < 1 || runs > 25) throw Error("--runs must be 1 to 25.");
  const target = resolve(root, process.env.CARGO_TARGET_DIR ?? "target");
  const relative = process.env.FOGLINE_E2E_CWD ?? process.cwd();
  const binary = process.platform === "win32" ? "fogline.exe" : "fogline";
  return {
    runs,
    binary: values.bin ? resolve(relative, values.bin) : join(target, "release", binary),
    baseline: values["baseline-bin"] ? resolve(relative, values["baseline-bin"]) : null,
    repo: values.django || values.repo ? resolve(relative, values.django ?? values.repo) : null,
    django: !!values.django,
    largeFixture,
    measureOrigins: !!values["measure-origins"],
    artifacts: values.artifacts
      ? resolve(relative, values.artifacts)
      : join(target, "bench", "e2e"),
  };
}

function git(repo, args, env = process.env) {
  return execFileSync("git", ["-C", repo, "-c", "commit.gpgSign=false", ...args], {
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  }).trim();
}

async function makeFixture(repo, largeFixture) {
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_"))),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: resolve(repo, ".git", "fixture.gitconfig"),
    GIT_AUTHOR_NAME: "Fogline Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid",
    GIT_COMMITTER_NAME: "Fogline Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    GIT_AUTHOR_DATE: "2026-01-01T12:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-01T12:00:00Z",
  };
  await mkdir(repo);
  git(repo, ["-c", "init.templateDir=", "init", "-q"], env);
  git(repo, ["symbolic-ref", "HEAD", "refs/heads/main"], env);
  if (largeFixture) {
    for (let group = 0; group < 70; group++) {
      const dir = join(repo, "src", `group-${String(group).padStart(2, "0")}`);
      await mkdir(dir, { recursive: true });
      const count = group === 69 ? 99 : 100;
      await Promise.all(
        Array.from({ length: count }, (_, index) =>
          writeFile(
            join(dir, `file-${String(index).padStart(3, "0")}.js`),
            "// Synthetic source line\n".repeat(24 + (index % 7) * 3 + (group % 3) * 2),
          ),
        ),
      );
    }
  } else {
    for (const [path, count] of [
      ["src/alpha.js", 64],
      ["src/bravo.js", 42],
      ["src/charlie.js", 27],
      ["tests/check.js", 22],
    ]) {
      const file = join(repo, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(
        file,
        Array.from({ length: count }, (_, index) => `// Fixture line ${index + 1}\n`).join(""),
      );
    }
  }
  git(repo, ["add", "."], env);
  git(repo, ["commit", "-qm", "Create synthetic map fixture"], env);
  const changed = largeFixture ? "src/group-00/file-000.js" : "src/alpha.js";
  const added = largeFixture ? "src/group-69/file-099.js" : "src/delta.js";
  await writeFile(join(repo, changed), "// Synthetic agent-attributed change\n", { flag: "a" });
  await writeFile(join(repo, added), "// Synthetic added file\n".repeat(29));
  git(repo, ["add", "."], env);
  git(repo, ["commit", "-qm", "Add synthetic changes", "-m", "Amp-Thread-ID: synthetic-fixture"], {
    ...env,
    GIT_AUTHOR_DATE: "2026-01-02T12:00:00Z",
    GIT_COMMITTER_DATE: "2026-01-02T12:00:00Z",
  });
}

async function resolveFolder(path) {
  try {
    return await realpath(path);
  } catch (error) {
    if (error.code !== "ENOENT" || path === dirname(path)) throw error;
    return join(await resolveFolder(dirname(path)), basename(path));
  }
}

async function checkArtifactLocation(repo, artifacts) {
  const folders = [
    git(repo, ["rev-parse", "--absolute-git-dir"]),
    resolve(repo, git(repo, ["rev-parse", "--git-common-dir"])),
  ];
  if (git(repo, ["rev-parse", "--is-bare-repository"]) === "false") {
    folders.push(git(repo, ["rev-parse", "--show-toplevel"]));
  }
  const location = await resolveFolder(artifacts);
  for (const folder of folders) {
    const tail = relative(await realpath(folder), location);
    if (tail === "" || (!isAbsolute(tail) && tail !== ".." && !tail.startsWith(`..${sep}`))) {
      throw Error("Pass an --artifacts folder outside the scanned repository.");
    }
  }
}

async function readPin() {
  const text = await readFile(join(root, "bench/corpus.toml"), "utf8").catch(() => {
    throw Error("--django requires the pinned Django entry in bench/corpus.toml.");
  });
  const commit = /^django\s*=\s*"([0-9a-f]{40})"/m.exec(text)?.[1];
  if (!commit) throw Error("Missing full Django commit in bench/corpus.toml.");
  return commit;
}

async function withServer(binary, repo, opened) {
  const startedAt = performance.timeOrigin + performance.now();
  const child = spawn(binary, ["open", repo, "--no-browser", "--json"], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const closed = new Promise((done) => child.once("close", done));
  const lines = createInterface({ input: child.stdout });
  // The binding token is needed only inside this process.
  child.stderr.resume();
  let deadline;
  try {
    const url = await new Promise((done, fail) => {
      deadline = setTimeout(
        () => fail(Error("Fogline timed out before reporting its URL.")),
        timeout,
      );
      child.once("error", (error) => fail(Error(`Could not start Fogline: ${error.message}`)));
      child.once("close", (code) =>
        fail(Error(`Fogline stopped before reporting its URL (${code}).`)),
      );
      lines.once("line", (line) => {
        try {
          const { url } = JSON.parse(line);
          const base = new URL(url);
          assert.equal(base.protocol, "http:");
          assert.equal(base.hostname, "127.0.0.1");
          assert(base.port && /^\/[a-zA-Z0-9_-]+\/$/.test(base.pathname));
          done(base);
        } catch {
          fail(Error("Fogline did not report its loopback viewer URL as JSON."));
        }
      });
    });
    return await opened(url, startedAt, performance.timeOrigin + performance.now() - startedAt);
  } finally {
    clearTimeout(deadline);
    lines.close();
    child.kill();
    const force = setTimeout(() => child.kill("SIGKILL"), 2000);
    await closed;
    clearTimeout(force);
  }
}

function allowed(url, base) {
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return false;
  const path = url.pathname.slice(base.pathname.length);
  return (
    path === "" ||
    /^assets\/[\w.-]+$/.test(path) ||
    /^bundle\/(manifest|files|timeline|run|surviving)\.json$/.test(path)
  );
}

async function testFixture(page, manifest) {
  const canvas = page.getByLabel(/Repository treemap/);
  const painted = page.locator(".map-stage");
  const live = manifest.options.live_origins;
  const share = page.getByRole("button", {
    name: live ? "3 Surviving-line share" : /1 (Agent-attributed|Estimated added-line) share/,
  });
  const churn = page.getByRole("button", { name: /Churn/ });
  assert.equal(await share.getAttribute("aria-pressed"), "true", "fixture opens on agent share");
  const baseline = await painted.screenshot();
  await page.keyboard.press("2");
  await page.getByText("Commits per file · log scale").waitFor();
  assert.equal(await churn.getAttribute("aria-pressed"), "true", "key 2 selects churn");
  await nextPaint(page);
  assert(!(await painted.screenshot()).equals(baseline), "changing layers repaints the map");
  await page.keyboard.press(live ? "3" : "1");
  await page
    .locator(".legend")
    .getByText(
      live
        ? "Agent-attributed share of surviving lines"
        : /Estimated (agent-attributed )?share of added lines/,
    )
    .waitFor();
  await nextPaint(page);
  assert((await painted.screenshot()).equals(baseline), "the default layer restores the baseline");

  const box = await canvas.boundingBox();
  assert(box, "map canvas is visible");
  const tooltip = page.getByRole("tooltip");
  let path;
  for (const y of [0.21, 0.36, 0.52, 0.68, 0.83]) {
    for (const x of [0.18, 0.32, 0.48, 0.64, 0.81]) {
      const point = { x: box.x + box.width * x, y: box.y + box.height * y };
      await page.mouse.move(point.x, point.y);
      if (await tooltip.isVisible()) {
        path = await tooltip.locator("strong").textContent();
        await page.mouse.click(point.x, point.y);
        break;
      }
    }
    if (path) break;
  }
  assert(path?.startsWith("src/") || path?.startsWith("tests/"), "hover shows a fixture file path");
  await page.getByRole("heading", { name: "File details" }).waitFor();
  assert.equal(await page.locator(".filepath").textContent(), path);
  if (live) {
    const details = page.locator(".details");
    for (const label of ["Agent-attributed lines", "Bot lines", "Unsigned lines"]) {
      assert(await details.getByText(label, { exact: true }).isVisible());
    }
  }
  await page.getByRole("button", { name: "Close file details" }).click();

  await page.getByRole("button", { name: /About this data/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.waitFor();
  const registry = JSON.parse(
    await readFile(join(root, "packages/viewer/src/bundle/caveats.json"), "utf8"),
  );
  assert(manifest.caveats.includes("head_only"), "the fixture carries the HEAD caveat");
  const explanations = manifest.caveats.map((key) => registry[key] ?? key);
  assert.deepEqual(await dialog.locator("li").allTextContents(), explanations);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
}

function nextPaint(page) {
  return page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

async function sample(browser, config, repo, screenshot = null) {
  const context = await browser.newContext({
    viewport: { width: 1400, height: 900 },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
    colorScheme: "light",
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    if (config.largeFixture) await page.addInitScript(installDrawProbe);
    await page.addInitScript(() => {
      window.foglineReadyEvents = [];
      window.addEventListener("fogline:ready", ({ detail }) => {
        const frame = { at: performance.now(), cells: detail.cells, paintedAt: null };
        window.foglineReadyEvents.push(frame);
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            frame.paintedAt = performance.now();
          }),
        );
      });
    });
    return await withServer(config.binary, repo, async (base, startedAt, listenMs) => {
      const unexpected = [];
      const errors = [];
      const scripts = new Map();
      let manifestResponse;
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("response", (response) => {
        const url = new URL(response.url());
        if (url.href === new URL("bundle/manifest.json", base).href) manifestResponse = response;
        if (allowed(url, base) && url.pathname.endsWith(".js") && !scripts.has(url.pathname)) {
          scripts.set(url.pathname, response);
        }
      });
      await page.route("**/*", (route) => {
        const url = new URL(route.request().url());
        if (!allowed(url, base)) {
          unexpected.push(url.origin === base.origin ? "unexpected loopback path" : url.origin);
          return route.abort();
        }
        return route.continue();
      });

      try {
        await page.goto(base.href, { waitUntil: "domcontentloaded" });
        await page.waitForFunction(
          () => window.__fogline?.ready && window.foglineReadyEvents[0]?.paintedAt != null,
        );
      } catch {
        throw Error(
          "The embedded viewer did not become ready. Check the binary, browser and repository.",
        );
      }
      const timing = await page.evaluate(() => ({
        ...window.foglineReadyEvents[0],
        origin: performance.timeOrigin,
        resources: performance.getEntriesByType("resource").map((entry) => ({
          url: entry.name,
          end: entry.responseEnd,
        })),
      }));
      assert(timing.cells > 0, "the renderer drew cells");
      if (config.largeFixture) assert.equal(timing.cells, 7000);
      const bundleEnd = Math.max(
        ...["manifest", "files", "timeline"].map((name) => {
          const url = new URL(`bundle/${name}.json`, base).href;
          const resource = timing.resources.find((entry) => entry.url === url);
          assert(resource, `the viewer loaded bundle/${name}.json from the binary`);
          return resource.end;
        }),
      );
      const manifest = await manifestResponse?.json();
      let survivingReadyMs;
      if (
        manifest?.options.live_origins &&
        (config.measureOrigins || (!config.repo && !config.largeFixture))
      ) {
        await page
          .locator(".legend")
          .getByText("Agent-attributed share of surviving lines")
          .waitFor();
        await nextPaint(page);
        survivingReadyMs =
          (await page.evaluate(() => performance.timeOrigin + performance.now())) - startedAt;
      }
      if (screenshot) {
        await page.screenshot({ path: join(config.artifacts, screenshot), animations: "disabled" });
        if (!config.repo && !config.largeFixture) {
          assert(manifest, "the binary served the manifest");
          await testFixture(page, manifest);
        }
      }
      const motion = config.largeFixture ? await measureMotion(page) : null;
      assert.equal(
        await page.evaluate(() => window.foglineReadyEvents.length),
        1,
        "one ready event",
      );
      assert.deepEqual(
        unexpected,
        [],
        "all viewer requests stay in the served asset and bundle paths",
      );
      assert.equal(errors.length, 0, "no uncaught page errors");
      const jsGzipBytes = (
        await Promise.all(
          [...scripts.values()].map(async (response) => gzipSync(await response.body()).length),
        )
      ).reduce((sum, bytes) => sum + bytes, 0);
      assert(jsGzipBytes > 0 && jsGzipBytes <= gzipBudget, `JS gzip budget: ${jsGzipBytes} bytes`);
      return {
        listenMs,
        readyMs: timing.origin + timing.at - startedAt,
        paintMs: timing.paintedAt - bundleEnd,
        cells: timing.cells,
        jsGzipBytes,
        ...(survivingReadyMs === undefined ? {} : { survivingReadyMs }),
        ...(motion ? { motion } : {}),
      };
    });
  } finally {
    await context.close();
  }
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function run(config) {
  const temp = await mkdtemp(join(tmpdir(), "fogline-e2e-"));
  try {
    const repo = config.repo ?? join(temp, config.largeFixture ? "fixture-7000" : "fixture");
    if (!config.repo) await makeFixture(repo, config.largeFixture);
    const commit = git(repo, ["rev-parse", "HEAD"]);
    if (config.django) {
      assert.equal(commit, await readPin(), "Django must be at the Phase 1 corpus pin");
      assert.equal(
        git(repo, ["rev-parse", "--is-shallow-repository"]),
        "false",
        "use full history",
      );
    }
    await checkArtifactLocation(repo, config.artifacts);
    await mkdir(config.artifacts, { recursive: true });
    const { chromium } = requireViewer("playwright");
    const browser = await chromium.launch(
      process.env.FOGLINE_CHROME ? { executablePath: process.env.FOGLINE_CHROME } : {},
    );
    try {
      const baselineConfig = config.baseline && {
        ...config,
        binary: config.baseline,
        measureOrigins: false,
      };
      if (config.django) {
        await sample(browser, { ...config, measureOrigins: false }, repo);
        if (baselineConfig) await sample(browser, baselineConfig, repo);
      }
      const screenshot = config.repo ? "repository.png" : "fixture.png";
      const samples = [];
      const baselineSamples = [];
      for (let index = 0; index < config.runs; index++) {
        if (baselineConfig && index % 2 === 0)
          baselineSamples.push(await sample(browser, baselineConfig, repo));
        samples.push(await sample(browser, config, repo, index === 0 ? screenshot : undefined));
        if (baselineConfig && index % 2 === 1)
          baselineSamples.push(await sample(browser, baselineConfig, repo));
      }
      const result = {
        scenario: config.django
          ? "django"
          : config.repo
            ? "repository"
            : config.largeFixture
              ? "synthetic-7000"
              : "fixture",
        commit,
        platform: `${process.platform} ${process.arch}`,
        chromium: browser.version(),
        target: {
          djangoReadyMs: 8000,
          djangoCeilingMs: 15_000,
          sevenThousandFilesPaintMs: 500,
          interactionFps: 60,
          jsGzipBytes: gzipBudget,
        },
        medianReadyMs: median(samples.map(({ readyMs }) => readyMs)),
        medianPaintMs: median(samples.map(({ paintMs }) => paintMs)),
        samples,
      };
      if (baselineSamples.length) {
        result.baseline = {
          medianReadyMs: median(baselineSamples.map(({ readyMs }) => readyMs)),
          medianPaintMs: median(baselineSamples.map(({ paintMs }) => paintMs)),
          samples: baselineSamples,
        };
      }
      if (samples.every((sample) => sample.survivingReadyMs !== undefined)) {
        result.medianSurvivingReadyMs = median(samples.map((sample) => sample.survivingReadyMs));
      }
      await writeFile(
        join(config.artifacts, "measurements.json"),
        `${JSON.stringify(result, null, 2)}\n`,
      );
      console.log(
        `${result.scenario}: ${samples[0].cells} drawable cells, ${samples[0].jsGzipBytes} B JS gzip, ` +
          `median ${result.medianReadyMs.toFixed(1)} ms to ready, ${result.medianPaintMs.toFixed(1)} ms from bundle to paint (${samples.length} runs).`,
      );
      if (result.baseline) {
        console.log(
          `Baseline: median ${result.baseline.medianReadyMs.toFixed(1)} ms to ready, ` +
            `${result.baseline.medianPaintMs.toFixed(1)} ms from bundle to paint.`,
        );
      }
      if (result.medianSurvivingReadyMs !== undefined) {
        console.log(
          `Surviving-line layer: median ${result.medianSurvivingReadyMs.toFixed(1)} ms to paint.`,
        );
      }
      if (config.largeFixture) {
        for (const operation of ["pan", "zoom"]) {
          const phases = samples.map((sample) =>
            sample.motion.find((phase) => phase.operation === operation),
          );
          console.log(
            `${operation}: ${median(phases.map(({ fps }) => fps)).toFixed(1)} actual draws/s median, ` +
              `${phases[0].draws}/${phases[0].issued} draws/inputs in the first sample, ` +
              `${phases[0].renderer} (${phases[0].acceleration}${phases[0].gpu ? `, ${phases[0].gpu}` : ""}).`,
          );
        }
        assert(
          result.medianPaintMs <= 500,
          "The 7,000-file fixture exceeded the 500 ms first-frame target",
        );
      }
      console.log(`Artifacts: ${config.artifacts}`);
      if (config.django) {
        assert(
          samples.every(({ readyMs }) => readyMs <= 15_000),
          "Django exceeded the 15 s startup ceiling",
        );
        assert(result.medianPaintMs <= 500, "Django exceeded the 500 ms first-frame target");
      }
    } finally {
      await browser.close();
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

try {
  const config = options();
  if (config) await run(config);
  else console.log(help);
} catch (error) {
  console.error(`fogline e2e: ${error.message}`);
  process.exitCode = 1;
}
