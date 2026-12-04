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
import {
  checkFogMotion,
  checkRangeNavigation,
  installDrawProbe,
  measureMotion,
} from "./motion.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const requireViewer = createRequire(new URL("../../packages/viewer/package.json", import.meta.url));
const help = `Usage: cargo xtask bench e2e [--bin FILE] [--repo DIR | --django DIR | --synthetic-7000 | --synthetic-50000]
                           [--engine chromium|firefox|webkit] [--runs N] [--artifacts DIR]
                           [--measure-origins] [--baseline-bin FILE] [--reduced-motion]

Uses the release binary in target/release by default. With no repository,
creates a deterministic Git fixture. --django checks the pinned corpus SHA,
checks fresh process startup, the 10 s surviving-line frame and the 500 ms first paint.
--synthetic-7000 and --synthetic-50000 measure first paint and production pan and zoom draws.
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
      "synthetic-50000": { type: "boolean" },
      "measure-origins": { type: "boolean" },
      "reduced-motion": { type: "boolean" },
      runs: { type: "string" },
      engine: { type: "string", default: "chromium" },
      artifacts: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) return null;
  if (!["chromium", "firefox", "webkit"].includes(values.engine))
    throw Error("--engine must be chromium, firefox or webkit.");
  const largeFixture = values["synthetic-50000"] ? 50000 : values["synthetic-7000"] ? 7000 : 0;
  if (
    [values.repo, values.django, values["synthetic-7000"], values["synthetic-50000"]].filter(
      Boolean,
    ).length > 1
  ) {
    throw Error("Choose one of --repo, --django, --synthetic-7000 and --synthetic-50000.");
  }
  const runs = Number(values.runs ?? (values.django ? 5 : 3));
  if (!Number.isInteger(runs) || runs < 1 || runs > 25) throw Error("--runs must be 1 to 25.");
  const target = resolve(root, process.env.CARGO_TARGET_DIR ?? "target");
  const relative = process.env.FOGLINE_E2E_CWD ?? process.cwd();
  const binary = process.platform === "win32" ? "fogline.exe" : "fogline";
  return {
    runs,
    engine: values.engine,
    reducedMotion: !largeFixture || !!values["reduced-motion"],
    binary: values.bin ? resolve(relative, values.bin) : join(target, "release", binary),
    baseline: values["baseline-bin"] ? resolve(relative, values["baseline-bin"]) : null,
    repo: values.django || values.repo ? resolve(relative, values.django ?? values.repo) : null,
    django: !!values.django,
    largeFixture,
    measureOrigins: !!values["measure-origins"] || !!values.django,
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
    for (let group = 0; group < largeFixture / 100; group++) {
      const dir = join(repo, "src", `group-${String(group).padStart(2, "0")}`);
      await mkdir(dir, { recursive: true });
      const count = group === largeFixture / 100 - 1 ? 99 : 100;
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
  const added = largeFixture ? `src/group-${largeFixture / 100 - 1}/file-099.js` : "src/delta.js";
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

function allowed(url, base, method) {
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return false;
  const path = url.pathname.slice(base.pathname.length);
  return (
    path === "" ||
    (path === "drill/proofs" && method === "GET") ||
    /^assets\/[\w.-]+$/.test(path) ||
    /^bundle\/(manifest|files|timeline|run|surviving|structure)\.json$/.test(path) ||
    /^bundle\/source\/(0|[1-9]\d*)\.json$/.test(path)
  );
}

async function testFixture(page, manifest) {
  const canvas = page.locator(".map-interaction");
  const painted = page.locator(".map-stage");
  const layers = page.getByRole("combobox", { name: "Map layer" });
  await layers.selectOption("fog");
  await layers.blur();
  await nextPaint(page);
  const baseline = await painted.screenshot();
  await page.keyboard.press("2");
  assert.equal(await layers.inputValue(), "churn");
  await nextPaint(page);
  assert(!(await painted.screenshot()).equals(baseline), "changing layers repaints the map");
  await page.keyboard.press("4");
  await nextPaint(page);
  assert((await painted.screenshot()).equals(baseline), "restoring evidence restores the map");

  const box = await canvas.boundingBox();
  assert(box, "map canvas is visible");
  const tooltip = page.getByRole("tooltip");
  // The top header is a real fixture directory. At this same screen point
  // the opened folder has different children, so two activations overshoot.
  const header = { x: box.x + 12, y: box.y + 10 };
  await page.mouse.move(header.x, header.y);
  const directory = await tooltip.locator("strong").textContent();
  assert(directory.endsWith("/"), "fixture exposes a directory header");
  await page.mouse.dblclick(header.x, header.y, { delay: 80 });
  const route = new URLSearchParams(new URL(page.url()).hash.slice(1));
  assert.equal(route.get("folder"), directory.slice(0, -1), "double-click opens one folder");
  assert.equal(route.get("file"), null, "double-click leaves source closed");
  await page.goBack();
  await nextPaint(page);
  let path;
  for (const y of [0.21, 0.36, 0.52, 0.68, 0.83]) {
    for (const x of [0.18, 0.32, 0.48, 0.64, 0.81]) {
      const point = { x: box.x + box.width * x, y: box.y + box.height * y };
      await page.mouse.move(point.x, point.y);
      if (await tooltip.isVisible()) {
        const label = await tooltip.locator("strong").textContent();
        if (label.endsWith("/")) continue;
        path = label;
        await page.mouse.dblclick(point.x, point.y, { delay: 80 });
        break;
      }
    }
    if (path) break;
  }
  assert(path?.startsWith("src/") || path?.startsWith("tests/"), "hover shows a fixture file path");
  const details = page.getByRole("complementary", { name: "File details" });
  await details.getByRole("region", { name: "Source lines" }).waitFor();
  await details.getByRole("button", { name: "Evidence", exact: true }).click();
  assert.equal(await details.locator(".filepath").textContent(), path);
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
    reducedMotion: config.reducedMotion ? "reduce" : "no-preference",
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
        if (!allowed(url, base, route.request().method())) {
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

      const bundleEnd = Math.max(
        ...["manifest", "files", "timeline"].map((name) => {
          const url = new URL(`bundle/${name}.json`, base).href;
          const resource = timing.resources.find((entry) => entry.url === url);
          assert(resource, `the viewer loaded bundle/${name}.json from the binary`);
          return resource.end;
        }),
      );
      const manifest = await manifestResponse?.json();
      if (config.largeFixture) assert.equal(manifest.totals.files, config.largeFixture);
      let survivingReadyMs;
      if (
        manifest?.options.live_origins &&
        (config.measureOrigins || (!config.repo && !config.largeFixture))
      ) {
        if (manifest.options.structure) {
          // The fog remains the default. Measure a real provenance frame by
          // selecting it as soon as its columns arrive, then waiting for paint.
          await page.waitForFunction(() => window.__fogline?.origins === true);
          await page.getByRole("combobox", { name: "Map layer" }).selectOption("surviving");
        } else {
          await page
            .locator(".legend")
            .getByText("Agent-attributed share of surviving lines")
            .waitFor();
        }
        await nextPaint(page);
        survivingReadyMs =
          (await page.evaluate(() => performance.timeOrigin + performance.now())) - startedAt;
      }
      let sourceReadyMs;
      let authorReadyMs;
      if (config.django && manifest?.options.source && config.measureOrigins) {
        // Exercise the real per-line gutter too. Uniform overview counts
        // cannot supply the commit ID of a selected physical source line.
        const fileView = new URL(base);
        fileView.hash = new URLSearchParams({
          file: "django/db/models/base.py",
          line: "382",
          layer: "surviving",
        });
        await page.goto(fileView.href);
        await page.getByRole("button", { name: "Line 382, Unsigned", exact: true }).waitFor();
        await nextPaint(page);
        sourceReadyMs =
          (await page.evaluate(() => performance.timeOrigin + performance.now())) - startedAt;
        await page.getByRole("combobox", { name: "Colour source lines by" }).selectOption("author");
        await page.getByRole("button", { name: /^Line 382, Author [1-9][0-9]*$/ }).waitFor();
        await nextPaint(page);
        authorReadyMs =
          (await page.evaluate(() => performance.timeOrigin + performance.now())) - startedAt;
        const visibleColours = await page.locator(".code-scroll").evaluate((pane) => {
          const viewport = pane.getBoundingClientRect();
          return new Set(
            [...pane.querySelectorAll(".code-row")]
              .filter((row) => {
                const bounds = row.getBoundingClientRect();
                return bounds.bottom > viewport.top && bounds.top < viewport.bottom;
              })
              .map((row) => getComputedStyle(row).borderLeftColor),
          ).size;
        });
        assert(visibleColours > 1, "the real Django reader painted distinct commit-author colours");
        if (screenshot) {
          await page.screenshot({
            path: join(config.artifacts, "source.png"),
            animations: "disabled",
          });
        }
        await page.getByRole("button", { name: "Close file details" }).click();
      }
      if (screenshot) {
        await page.screenshot({ path: join(config.artifacts, screenshot), animations: "disabled" });
        if (!config.repo && !config.largeFixture) {
          assert(manifest, "the binary served the manifest");
          await testFixture(page, manifest);
        }
      }
      const fogMotion =
        config.largeFixture && !config.reducedMotion ? await checkFogMotion(page) : null;
      const motion = config.largeFixture ? await measureMotion(page, config.largeFixture) : null;
      const jsGzipBytes = (
        await Promise.all(
          [...scripts.values()].map(async (response) => gzipSync(await response.body()).length),
        )
      ).reduce((sum, bytes) => sum + bytes, 0);
      assert(jsGzipBytes > 0 && jsGzipBytes <= gzipBudget, `JS gzip budget: ${jsGzipBytes} bytes`);
      if (config.largeFixture === 50000) await checkRangeNavigation(page);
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
      return {
        listenMs,
        readyMs: timing.origin + timing.at - startedAt,
        paintMs: timing.paintedAt - bundleEnd,
        cells: timing.cells,
        inputFiles: manifest.totals.files,
        jsGzipBytes,
        ...(survivingReadyMs === undefined ? {} : { survivingReadyMs }),
        ...(sourceReadyMs === undefined ? {} : { sourceReadyMs, authorReadyMs }),
        ...(fogMotion ? { fogMotion } : {}),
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
    const repo =
      config.repo ?? join(temp, config.largeFixture ? `fixture-${config.largeFixture}` : "fixture");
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
    const engine = requireViewer("playwright")[config.engine];
    const browser = await engine.launch(
      config.engine === "chromium" && process.env.FOGLINE_CHROME
        ? { executablePath: process.env.FOGLINE_CHROME }
        : {},
    );
    try {
      const baselineConfig = config.baseline && {
        ...config,
        binary: config.baseline,
        measureOrigins: false,
      };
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
              ? `synthetic-${config.largeFixture}`
              : "fixture",
        commit,
        platform: `${process.platform} ${process.arch}`,
        [config.engine]: browser.version(),
        reducedMotion: config.reducedMotion,
        target: {
          djangoReadyMs: 8000,
          djangoCeilingMs: 15_000,
          djangoSurvivingMs: 10_000,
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
      if (samples.every((sample) => sample.sourceReadyMs !== undefined)) {
        result.medianSourceReadyMs = median(samples.map((sample) => sample.sourceReadyMs));
        result.medianAuthorReadyMs = median(samples.map((sample) => sample.authorReadyMs));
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
        for (const operation of ["pan", "zoom", "zoom sweep"]) {
          const phases = samples.map((sample) =>
            sample.motion.find((phase) => phase.operation === operation),
          );
          if (config.largeFixture === 50000) {
            assert(
              median(phases.map(({ fps }) => fps)) >= 55 &&
                median(phases.map(({ p95IntervalMs }) => p95IntervalMs)) <= 33.4,
              `The 50,000-file ${operation} missed the 60 Hz motion budget (55 draws/s, 33.4 ms p95).`,
            );
          }
          console.log(
            `${operation}: ${median(phases.map(({ fps }) => fps)).toFixed(1)} actual draws/s median, ` +
              `${phases[0].draws}/${phases[0].issued} draws/inputs in the first sample, ` +
              `${phases[0].renderer} (${phases[0].acceleration}${phases[0].gpu ? `, ${phases[0].gpu}` : ""}).`,
          );
        }
        assert(
          result.medianPaintMs <= 500,
          "The synthetic fixture exceeded the 500 ms first-frame target",
        );
      }
      console.log(`Artifacts: ${config.artifacts}`);
      if (config.django) {
        assert(
          samples.every(({ readyMs }) => readyMs <= 15_000),
          "Django exceeded the 15 s startup ceiling",
        );
        assert(
          samples.every(({ paintMs }) => paintMs <= 500),
          "Django exceeded the 500 ms first-frame target",
        );
        assert(
          samples.every(({ survivingReadyMs }) => survivingReadyMs <= 10_000),
          "Django exceeded the 10 s line-colour target",
        );
        if (result.medianSourceReadyMs !== undefined) {
          assert(
            samples.every(({ sourceReadyMs }) => sourceReadyMs <= 10_000),
            "Django exceeded 10 s to the code reader's first attributed frame",
          );
          assert(
            samples.every(({ authorReadyMs }) => authorReadyMs <= 10_000),
            "Django exceeded 10 s to the code reader's commit-author frame",
          );
        }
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
