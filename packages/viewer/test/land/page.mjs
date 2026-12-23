// Opens the built viewer with a bundle, without a server: Playwright answers every request.
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";

const dist =
  process.env.KENMAP_VIEWER_DIST || fileURLToPath(new URL("../../dist/", import.meta.url));
const base = "http://localhost/token/";
const types = {
  ".js": "text/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

/** The files of a bundle folder on the disk, read when they are asked for. */
export const bundleFolder = (folder) => (name) => readFile(join(folder, name));

/**
 * `bundle` is what landBundle() returns, or bundleFolder(). `hold` can delay a file: it gets the
 * name and may return a promise. Files whose name matches `missing` are not found, and for
 * those that match `cut` nobody answers at all. `before` runs in
 * the page before anything else. Errors of the page are collected in `page.problems`.
 */
export async function openLand(browser, bundle, options = {}) {
  const { hold, missing, cut, before, look = "land", ...context } = options;
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...context });
  if (before) await page.addInitScript(before);
  page.problems = [];
  page.on("pageerror", (error) => page.problems.push(String(error)));
  page.on("console", (m) => m.type() === "error" && page.problems.push(m.text()));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (!url.href.startsWith(base)) return route.abort();
    const name = url.pathname.slice("/token/".length) || "index.html";
    if (cut?.test(name)) return route.abort("connectionrefused");
    try {
      if (missing?.test(name)) throw Error("missing");
      const inBundle = name.startsWith("bundle/") && name.slice("bundle/".length);
      if (inBundle) await hold?.(inBundle);
      const body = !inBundle
        ? await readFile(join(dist, name))
        : typeof bundle === "function"
          ? await bundle(inBundle)
          : bundle[inBundle];
      if (body === undefined) throw Error("missing");
      await route.fulfill({ body, contentType: types[extname(name)] ?? "text/plain" });
    } catch {
      await route.fulfill({ status: 404, body: "" }).catch(() => {});
    }
  });
  await page.goto(look ? `${base}?look=${look}` : base);
  return page;
}

/** Waits until the fog has rolled in. */
export const settled = (page) =>
  page.waitForSelector('.land-ground[data-fog="settled"]', { state: "attached", timeout: 30000 });
/** Waits until the map has stopped drawing. */
export const atRest = (page) =>
  page.waitForFunction(() => window.__kenmapLand?.isResting(), null, { timeout: 30000 });

/**
 * Chromium with the graphics card of this computer, where there is one. KENMAP_SOFTWARE=1 draws
 * with the processor instead, like the computers that run CI.
 */
export const withGraphicsCard = {
  channel: "chromium",
  args: process.env.KENMAP_SOFTWARE
    ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    : ["--enable-gpu", ...(process.platform === "darwin" ? ["--use-angle=metal"] : [])],
};
