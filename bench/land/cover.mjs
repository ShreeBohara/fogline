// Does the fog tell the truth? Compares the fog that is drawn over every field with the share of
// agent-attributed lines in its file.
//
//   node bench/land/cover.mjs [bundle folder] ...
//
// Without a folder it uses a made-up repository with files of every share. It fails if
// - a field without such lines has fog on it (more than 3% of the field, which is its soft edge),
// - such a field gets fog on the way down, where the clouds may cross all other borders,
// - a field with only such lines is covered by less than 85%,
// - any other field has over 20 points more or less fog than its share,
// - fields with a larger share have less fog than fields with a smaller one (by over 2 points),
// - a field without hazy lines gets more than 10% of haze from its neighbours,
// - fields with only hazy lines have less than 35% on average, so that nobody would notice it,
// - fields with a larger share of hazy lines have less haze on average than those with a smaller one
//   (by over 2 points).

import { createRequire } from "node:module";
import { basename, dirname } from "node:path";
import { landBundle, random } from "../../packages/viewer/test/land/bundle.mjs";
import {
  atRest,
  bundleFolder,
  openLand,
  settled,
  withGraphicsCard,
} from "../../packages/viewer/test/land/page.mjs";

const { chromium } = createRequire(new URL("../../packages/viewer/package.json", import.meta.url))(
  "playwright",
);

/** Every share from 0% to 100% in steps of ten, in small, middle and large files, well mixed. */
function madeUp() {
  const next = random(7);
  const files = [];
  for (let i = 0; i < 660; i++) {
    const lines = [90, 260, 900][i % 3];
    const share = (Math.floor(i / 3) % 11) / 10;
    const path = `${["src", "tests", "docs", "tools"][Math.floor(next() * 4)]}/${next().toString(36).slice(2, 8)}${i}.ts`;
    // What is not fog is haze in one half of the files and clear in the other.
    const rest = lines - Math.round(lines * share);
    files.push({ path, lines, ground: i % 2 ? [0, rest, lines - rest] : [rest, 0, lines - rest] });
  }
  return landBundle(files, { name: "made up" });
}

/** Every field in view: its share of fog and haze lines, and how much of both is drawn over it. */
const lookAt = (page) =>
  page.evaluate(() => {
    const { w, h, pixels, fields, toScreen, tally, stage } = window.__kenmapLand.measure();
    return fields.flatMap((f) => {
      const [clear, haze, fog] = tally(f.file);
      const [left, top] = toScreen(f.x, f.y);
      const [right, bottom] = toScreen(f.x + f.w, f.y + f.h);
      // Smaller fields than this are only a few pixels of the fog picture.
      if (right - left < 14 || bottom - top < 14) return [];
      let sum = 0;
      let mist = 0;
      let seen = 0;
      const n = 16;
      for (let i = 0; i < n; i++)
        for (let j = 0; j < n; j++) {
          const [x, y] = toScreen(f.x + (f.w * (i + 0.5)) / n, f.y + (f.h * (j + 0.5)) / n);
          const column = Math.floor((x / stage.w) * w);
          const row = h - 1 - Math.floor((y / stage.h) * h);
          if (column < 0 || column >= w || row < 0 || row >= h) continue;
          const at = 4 * (row * w + column);
          // Fields have ragged borders. Only count where this really is a field.
          if (pixels[at + 3] < 250) continue;
          sum += pixels[at] / 255;
          mist += pixels[at + 1] / 255;
          seen++;
        }
      // On the way down most fields lie outside the picture.
      if (!seen) return [];
      const lines = clear + haze + fog;
      const { path } = f.parcel;
      return [
        { path, share: fog / lines, cover: sum / seen, hazy: haze / lines, mist: mist / seen },
      ];
    });
  });

const folders = process.argv.slice(2);
const jobs = folders.length
  ? folders.map((f) => [
      basename(f) === "bundle" ? basename(dirname(f)) : basename(f),
      bundleFolder(f),
    ])
  : [["made up", madeUp()]];
const browser = await chromium.launch(withGraphicsCard);
let failed = false;
for (const [name, bundle] of jobs)
  for (const [width, height] of [
    [1440, 900],
    [390, 844],
    [2560, 1440],
  ]) {
    const page = await openLand(browser, bundle, { viewport: { width, height } });
    await settled(page);
    const fields = await lookAt(page);
    // On the way down the clouds follow the neighbourhood, but one rule holds at every height. The
    // place to look is a field without fog that lies as close as possible to a foggy one.
    const below = [];
    const spot = await page.evaluate(() => {
      const { fields, tally, toScreen } = window.__kenmapLand.measure();
      const middle = (f) => toScreen(f.x + f.w / 2, f.y + f.h / 2);
      const foggy = fields.filter((f) => tally(f.file)[2] > 0).map(middle);
      const far = (p) => Math.min(...foggy.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
      const free = fields.filter((f) => tally(f.file)[2] === 0).map(middle);
      return free.sort((p, q) => far(p) - far(q))[0];
    });
    if (spot) await page.mouse.move(...spot);
    for (let stop = 0; spot && stop < 3; stop++) {
      for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
      await page.waitForTimeout(200);
      await atRest(page);
      below.push(...(await lookAt(page)).filter((f) => f.share === 0));
    }
    await page.close();
    const groups = Array.from({ length: 12 }, () => []);
    // Group 0 is exactly none, group 11 exactly all, and the ten between them are the tenths.
    for (const f of fields)
      groups[
        f.share === 0 ? 0 : f.share === 1 ? 11 : 1 + Math.min(9, Math.floor(f.share * 10))
      ].push(f);
    console.log(`\n${name}, ${width}x${height}: ${fields.length} fields of 14 px or more`);
    const off = fields.map((f) => Math.abs(f.cover - f.share)).sort((a, b) => a - b);
    console.log(`Half of them are at most ${(100 * off[off.length >> 1]).toFixed(1)} points off.`);
    // Fields with a bit of everything. How far off is the worst one?
    const mixed = fields.filter((f) => f.share > 0 && f.share < 1);
    const error = (f) => Math.abs(f.cover - f.share);
    mixed.sort((a, b) => error(b) - error(a));
    const [worst] = mixed;
    if (worst) {
      const lies = mixed.filter((f) => error(f) > 0.2);
      failed ||= lies.length > 0;
      const points = (x) => (100 * x).toFixed(0);
      console.log(
        `Of ${mixed.length} fields with a bit of both, ${lies.length} are over 20 points off. The worst: ${worst.path}, ${points(worst.share)}% of the lines, ${points(worst.cover)}% fog.${lies.length ? "  WRONG" : ""}`,
      );
    }
    console.log("share of lines   fields   fog on them   least   most");
    let before = -1;
    groups.forEach((group, i) => {
      if (!group.length) return;
      const covers = group.map((f) => f.cover);
      const mean = covers.reduce((a, b) => a + b, 0) / covers.length;
      const [least, most] = [Math.min(...covers), Math.max(...covers)];
      const label = i === 0 ? "none" : i === 11 ? "all" : `${10 * (i - 1)} to ${10 * i}%`;
      const wrong = [
        i === 0 && most > 0.03 && "fog where there is none",
        i === 11 && least < 0.85 && "too little fog",
        // A handful of fields says little about the order.
        group.length >= 5 && mean < before - 0.02 && "less than the group before",
      ].filter(Boolean);
      if (group.length >= 5) before = mean;
      failed ||= wrong.length > 0;
      const cell = (x) => `${(100 * x).toFixed(1)}%`.padStart(7);
      console.log(
        `${label.padEnd(15)}${String(group.length).padStart(8)}${cell(mean).padStart(14)}${cell(least)}${cell(most)}  ${wrong.join(", ")}`,
      );
    });
    if (below.length) {
      const most = Math.max(...below.map((f) => f.cover));
      failed ||= most > 0.03;
      console.log(
        `On the way down, at three heights, ${below.length} views of fields without such lines show at most ${(100 * most).toFixed(1)}% fog.${most > 0.03 ? "  WRONG" : ""}`,
      );
    }
    console.log("share of hazy lines   fields   mean haze   least   most");
    let thinner = -1;
    for (const [label, from, to] of [
      ["0%", 0, 0],
      ["1 to 49%", 1e-9, 0.5],
      ["50 to 99%", 0.5, 1],
      ["100%", 1, 2],
    ]) {
      const mists = fields
        .filter((f) => (to === 0 ? f.hazy === 0 : f.hazy >= from && f.hazy < to))
        .map((f) => f.mist);
      if (!mists.length) continue;
      const mean = mists.reduce((a, b) => a + b, 0) / mists.length;
      const most = Math.max(...mists);
      const wrong = [
        to === 0 && most > 0.1 && "too much haze from the neighbours",
        from === 1 && mean < 0.35 && "nobody would notice it",
        mists.length >= 5 && mean < thinner - 0.02 && "less than the group before",
      ].filter(Boolean);
      if (mists.length >= 5) thinner = mean;
      failed ||= wrong.length > 0;
      const cell = (x) => `${(100 * x).toFixed(1)}%`.padStart(7);
      console.log(
        `${label.padEnd(20)}${String(mists.length).padStart(8)}${cell(mean).padStart(12)}${cell(Math.min(...mists))}${cell(most)}  ${wrong.join(", ")}`,
      );
    }
  }
await browser.close();
if (failed) {
  console.error("\nThe fog or the haze does not match the facts.");
  process.exitCode = 1;
}
