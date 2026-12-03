import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { chromium } from "../../packages/viewer/node_modules/playwright/index.mjs";

const { values } = parseArgs({ options: { port: { type: "string", default: "4797" } } });
const port = Number(values.port);
assert(Number.isInteger(port) && port > 0 && port <= 65535, "Choose a valid loopback port");
const base = new URL(`http://127.0.0.1:${port}/`);
const images = new URL("../../target/design-trial/screenshots/", import.meta.url);
await mkdir(images, { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    reducedMotion: "reduce",
  });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const design of ["atlas", "orbit", "sections"]) {
    for (const repo of ["codegraph", "django", "graphify", "codebaseqa"]) {
      const url = new URL(base);
      url.search = new URLSearchParams({ design, repo });
      await page.goto(url.href);
      await page.locator("#hot button").first().waitFor();
      assert((await page.locator("#map [role=button]").count()) > 2);
      const file = new URL(`prototype-${design}-${repo}.png`, images);
      await page.screenshot({ path: fileURLToPath(file) });
      const folder = page.locator('#map [tabindex="0"][aria-label^="Open folder "]').first();
      await folder.focus();
      await folder.press("Enter");
      assert.match(page.url(), /#path=/);
      await page.locator("#hot button").first().click();
      await page.waitForFunction(() =>
        document.querySelector("#code-caption").textContent.includes("Local source"),
      );
      await page.getByRole("button", { name: "Close file" }).click();
      await page.locator("#up").click();
      await page.keyboard.press("/");
      await page.locator("#query").fill("readme");
      await page.locator("#query").press("Enter");
      await page.waitForFunction(() =>
        document.querySelector("#code-caption").textContent.includes("Local source"),
      );
      const sourceURL = page.url();
      await page.reload();
      await page.waitForFunction(() =>
        document.querySelector("#code-caption").textContent.includes("Local source"),
      );
      assert.equal(page.url(), sourceURL);
      console.log(design, repo, "· folder, hotspot, source, parent, keyboard search and permalink");
    }
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
