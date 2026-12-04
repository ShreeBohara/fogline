// Visit every finished static export with external requests blocked.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { withServer } from "./server.mjs";

const { chromium, firefox, webkit } = createRequire(
  new URL("../../packages/viewer/package.json", import.meta.url),
)("playwright");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { screenshots: { type: "string" } },
});
const directory = resolve(positionals[0] ?? "target/showcase");
const repos = JSON.parse(await readFile(new URL("./repositories.json", import.meta.url), "utf8"));
const fingerprints = new Set();
for (const repo of repos) {
  const map = join(directory, "maps", repo.slug);
  assert.deepEqual((await readdir(join(map, "bundle"))).sort(), [
    "files.json",
    "manifest.json",
    "run.json",
    "structure.json",
    "timeline.json",
  ]);
  const manifest = JSON.parse(await readFile(join(map, "bundle/manifest.json"), "utf8"));
  assert.equal(manifest.options.source, undefined);
  const png = await readFile(join(map, "social.png"));
  assert.equal(png.toString("ascii", 1, 4), "PNG");
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  assert(
    (await readFile(join(map, "badge.svg"), "utf8")).includes(
      `${new Intl.NumberFormat("en-US").format(manifest.totals.files)} files`,
    ),
  );
  fingerprints.add(
    createHash("sha256")
      .update(await readFile(join(map, "fingerprint.jpg")))
      .digest("hex"),
  );
}
assert.equal(fingerprints.size, repos.length);
if (values.screenshots) await mkdir(values.screenshots, { recursive: true });
await withServer(directory, async (base) => {
  for (const engine of [chromium, firefox, webkit]) {
    const browser = await engine.launch();
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 900 },
        colorScheme: "light",
        reducedMotion: "reduce",
      });
      const forbidden = [],
        errors = [];
      page.on("pageerror", (err) => errors.push(err.message));
      await page.route("**/*", async (route) => {
        const url = new URL(route.request().url());
        if (url.origin !== new URL(base).origin || /\/source(?:\/|\.json|$)/.test(url.pathname)) {
          forbidden.push(url.pathname);
          await route.abort();
          return;
        }
        await route.continue();
      });
      await page.goto(base);
      await page.getByText("Practice with a project test", { exact: true }).click();
      for (const repo of repos.filter((r) => r.practice)) {
        await page.getByRole("heading", { name: repo.practice.title }).waitFor();
        await page
          .getByText(`node bench/showcase/practice.mjs ${repo.slug}`, { exact: true })
          .waitFor();
      }
      await page.getByText("Practice with a project test", { exact: true }).click();
      await page.reload();
      // With macOS keyboard navigation disabled, WebKit uses Option+Tab for links.
      const forward = engine === webkit && process.platform === "darwin" ? "Alt+Tab" : "Tab";
      assert.equal(await page.locator("article").count(), repos.length);
      assert.equal(await page.getByRole("link", { name: "Django", exact: true }).count(), 1);
      await page.keyboard.press(forward);
      assert(
        await page
          .getByRole("link", { name: "Skip to maps" })
          .evaluate((el) => document.activeElement === el),
      );
      await page.keyboard.press("Enter");
      await page.keyboard.press(forward);
      assert(
        await page
          .getByRole("link", { name: "Django", exact: true })
          .evaluate((el) => document.activeElement === el),
      );
      if (values.screenshots && engine === chromium) {
        await page.getByRole("heading", { name: "Repository atlas" }).click();
        await page.screenshot({ path: join(values.screenshots, "gallery-desktop.png") });
      }
      for (const repo of repos) {
        await page.getByRole("link", { name: repo.name, exact: true }).press("Enter");
        await page.waitForFunction(() => window.__fogline?.ready && window.__fogline.cells > 0);
        assert.equal(new URL(page.url()).pathname, `/maps/${repo.slug}/`);
        const metadata = page.locator('meta[property="og:image"]');
        const image = new URL(await metadata.getAttribute("content"), page.url());
        assert(image.pathname.endsWith(`/maps/${repo.slug}/social.png`));
        assert.equal(await page.title(), `${repo.name} · Fogline atlas`);
        await page.locator(".guide li button").first().click();
        await page.getByRole("heading", { name: "Source was omitted" }).waitFor();
        await page.goto(base);
      }
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 780 });
        await page.emulateMedia({ colorScheme: "dark" });
        const first = page.locator("article").first();
        await first.locator("summary").click();
        await first.getByRole("link", { name: "README badge SVG" }).waitFor();
        await page.getByText("Practice with a project test", { exact: true }).click();
        assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        await page.getByText("Practice with a project test", { exact: true }).click();
        if (values.screenshots && engine === chromium && width === 390)
          await page.screenshot({ path: join(values.screenshots, "gallery-phone-dark.png") });
        await first.locator("summary").click();
      }
      assert.deepEqual(forbidden, []);
      assert.deepEqual(errors, []);
      console.log(
        `${engine.name()}: ${repos.length} map links opened with keyboard, ${repos.length} omitted-source readers, both phone widths fit, zero external or source requests`,
      );
    } finally {
      await browser.close();
    }
  }
});
console.log(
  `${repos.length} source-free bundles, distinct fingerprints, 1200 × 630 cards and count-checked SVG badges.`,
);
