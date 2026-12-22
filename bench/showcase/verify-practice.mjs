// Follow the command displayed by the static gallery, then grade a real
// answer with the installed local image and an isolated practice history.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { repositories } from "./repositories.mjs";
import { withServer } from "./server.mjs";

const { chromium } = createRequire(new URL("../../packages/viewer/package.json", import.meta.url))(
  "playwright",
);
const [gallery = "target/showcase", slug = "django"] = process.argv.slice(2);
const repo = (await repositories()).find((r) => r.slug === slug && r.practice);
if (!repo) throw Error("Choose a repository with a curated exercise.");
const { title, symbol, path, kind } = repo.practice;
await withServer(resolve(gallery), async (base) => {
  const browser = await chromium.launch();
  const state = await mkdtemp(join(tmpdir(), "fogline-gallery-proof-"));
  let launcher;
  let stopped;
  try {
    const galleryPage = await browser.newPage();
    const unexpected = [];
    await galleryPage.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(base).origin || url.pathname.includes("/drill/")) {
        unexpected.push(url.href);
        return route.abort();
      }
      return route.continue();
    });
    await galleryPage.goto(base);
    await galleryPage.getByText("Practice with a project test", { exact: true }).click();
    const card = galleryPage
      .getByRole("listitem")
      .filter({ has: galleryPage.getByRole("heading", { name: title }) });
    const command = await card.locator(".practice-command").textContent();
    assert.equal(command, `node bench/showcase/practice.mjs ${slug}`);
    assert.deepEqual(unexpected, []);

    launcher = spawn(process.execPath, ["bench/showcase/practice.mjs", slug, "--no-browser"], {
      env: { ...process.env, FOGLINE_STATE_DIR: state },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let diagnostics = "";
    launcher.stderr.on("data", (chunk) => {
      diagnostics = (diagnostics + chunk).slice(-4000);
    });
    stopped = new Promise((done) => launcher.once("exit", done));
    const lines = createInterface({ input: launcher.stdout });
    const { value: local } = await lines[Symbol.asyncIterator]().next();
    lines.close();
    assert.ok(local, diagnostics.replace(/http:\/\/127\.0\.0\.1:\d+\/[^\s]+/g, "[local map]"));
    const params = new URLSearchParams(new URL(local).hash.slice(1));
    assert.equal(params.get("file"), path);
    assert.equal(params.get("kind"), kind);

    const page = await browser.newPage();
    const starts = [];
    page.on("request", (req) => {
      if (new URL(req.url()).pathname.endsWith("/drill/start")) starts.push(req.postDataJSON());
    });
    await page.goto(local);
    const trigger = page
      .getByRole("button", { name: `Practice ${symbol} with a project test`, exact: true })
      .first();
    await trigger.waitFor({ timeout: 120000 });
    assert.deepEqual(starts, []);
    const ready = page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/drill/start"), {
      timeout: 120000,
    });
    await trigger.click();
    const exercise = await (await ready).json();
    assert.equal(exercise.prompt?.kind, kind, exercise.error);
    assert.equal(exercise.prompt.symbol, symbol);
    assert.deepEqual(
      starts.map((s) => s.kind),
      [kind],
    );
    // The submitted answer comes from Django's own test_colorize_fg_bg: the
    // value it expects when colorize is given a keyword it ignores.
    if (slug === "django") {
      const dialog = page.locator("dialog.function-drill[open]");
      await dialog.locator(".drill-typed input").fill('"\\x1b[mTest\\x1b[0m"');
      await dialog.getByRole("button", { name: "Check with project test" }).click();
      await dialog
        .getByRole("heading", { name: "Project test passed" })
        .waitFor({ timeout: 90000 });
    }
    console.log(
      `${slug}: static instructions, exact local source, no automatic start, one explicit ${kind} start${slug === "django" ? ", passing project test" : ""}.`,
    );
  } finally {
    launcher?.kill();
    if (stopped) await stopped;
    await browser.close();
    await rm(state, { recursive: true, force: true });
  }
});
