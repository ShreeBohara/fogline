// How fast is the new map? For every bundle folder:
//
//   node bench/land/speed.mjs [bundle folder] ...
//
// - "first picture": from the last byte of files.json and timeline.json to the first drawn frame,
// - "frames": the time between frames while the map is scrolled down, dragged and scrolled up again.
//
// The window is 1440x900 with two pixels per point, like the screen of a MacBook.
// Without a folder it uses a made-up repository with 7,000 files. The graphics card is shared, so
// the numbers only count on a quiet computer: the load is printed with them.
import { createRequire } from "node:module";
import { cpus, loadavg } from "node:os";
import { basename, dirname } from "node:path";
import { landBundle, manyFiles } from "../../packages/viewer/test/land/bundle.mjs";
import {
  bundleFolder,
  openLand,
  settled,
  withGraphicsCard,
} from "../../packages/viewer/test/land/page.mjs";

const { chromium } = createRequire(new URL("../../packages/viewer/package.json", import.meta.url))(
  "playwright",
);
const folders = process.argv.slice(2);
const jobs = folders.length
  ? folders.map((f) => [
      basename(f) === "bundle" ? basename(dirname(f)) : basename(f),
      bundleFolder(f),
    ])
  : [["7,000 files", landBundle(manyFiles(7000))]];
const middle = (list, part = 0.5) =>
  [...list].sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * part))];

const browser = await chromium.launch(withGraphicsCard);
console.log(`load ${loadavg()[0].toFixed(1)} on ${cpus().length} cores`);
for (const [name, bundle] of jobs) {
  const firsts = [];
  let page;
  for (let run = 0; run < 5; run++) {
    await page?.close();
    page = await openLand(browser, bundle, { deviceScaleFactor: 2 });
    await page.waitForFunction(() => performance.getEntriesByName("kenmap:land-first").length);
    firsts.push(
      await page.evaluate(() => {
        const data = performance
          .getEntriesByType("resource")
          .filter((r) => /(files|timeline)\.json$/.test(r.name))
          .map((r) => r.responseEnd);
        return performance.getEntriesByName("kenmap:land-first")[0].startTime - Math.max(...data);
      }),
    );
  }
  await settled(page);
  const card = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    window.frames = [];
    const next = (now) => {
      window.frames.push(now);
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  await page.mouse.move(520, 420);
  const wheel = async (delta, times) => {
    for (let i = 0; i < times; i++) {
      await page.mouse.wheel(0, delta);
      await page.waitForTimeout(16);
    }
  };
  await wheel(-40, 90);
  await page.mouse.down();
  for (let i = 0; i < 90; i++) {
    await page.mouse.move(520 + 260 * Math.sin(i / 14), 420 + 140 * Math.sin(i / 9));
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await wheel(40, 110);
  const [frames, level] = await page.evaluate(() => [
    window.frames,
    document.querySelector(".land-ground").dataset.quality,
  ]);
  const gaps = frames.slice(1).map((t, i) => t - frames[i]);
  const perSecond = (1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0);
  const late = gaps.filter((ms) => ms > 25).length;
  console.log(`\n${name} (${card})`);
  console.log(
    `  first picture  ${middle(firsts).toFixed(0)} ms after the data (${firsts.map((v) => v.toFixed(0)).join(", ")})`,
  );
  console.log(
    `  frames         ${perSecond.toFixed(1)} a second, middle ${middle(gaps).toFixed(1)} ms, 95% within ${middle(gaps, 0.95).toFixed(1)} ms, ${late} of ${gaps.length} late, quality level ${level}`,
  );
  await page.close();
}
await browser.close();
