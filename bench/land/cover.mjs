// Does the fog tell the truth? Compares the fog that is drawn over every field with the share of
// agent-attributed lines in its file.
//
//   node bench/land/cover.mjs [bundle folder] ...
//
// Without a folder it uses a made-up repository with files of every share. It fails if
// - a field without such lines has fog on it (more than 3% of the field, which is its soft edge),
// - a field with only such lines is covered by less than 85%,
// - fields with a larger share have less fog than fields with a smaller one (by over 2 points),
// - haze lies on a field without hazy lines (more than 3%), or hides less than 40% of the colour
//   of fields with only hazy lines, so that nobody would notice it.

import { createRequire } from "node:module";
import { basename, dirname } from "node:path";
import { landBundle, random } from "../../packages/viewer/test/land/bundle.mjs";
import {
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
    files.push({ path, lines, ground: [0, 0, Math.round(lines * share)] });
  }
  return landBundle(files, { name: "made up" });
}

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
  ]) {
    const page = await openLand(browser, bundle, { viewport: { width, height } });
    await settled(page);
    const fields = await page.evaluate(() => {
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
            const column = Math.min(w - 1, Math.max(0, Math.floor((x / stage.w) * w)));
            const row = Math.min(h - 1, Math.max(0, h - 1 - Math.floor((y / stage.h) * h)));
            const at = 4 * (row * w + column);
            // Fields have ragged borders. Only count where this really is a field.
            if (pixels[at + 3] < 250) continue;
            sum += pixels[at] / 255;
            mist += pixels[at + 1] / 255;
            seen++;
          }
        const lines = clear + haze + fog;
        const all = Math.max(1, seen);
        return [{ share: fog / lines, cover: sum / all, hazy: haze / lines, mist: mist / all }];
      });
    });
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
    for (const [label, share] of [
      ["no", 0],
      ["only", 1],
    ]) {
      const group = fields.filter((f) => f.hazy === share);
      if (!group.length) continue;
      const mean = group.reduce((a, f) => a + f.mist, 0) / group.length;
      const wrong = share ? mean < 0.4 : Math.max(...group.map((f) => f.mist)) > 0.03;
      failed ||= wrong;
      console.log(
        `Haze hides ${(100 * mean).toFixed(1)}% of ${group.length} fields with ${label} hazy lines.${wrong ? "  WRONG" : ""}`,
      );
    }
  }
await browser.close();
if (failed) {
  console.error("\nThe fog or the haze does not match the facts.");
  process.exitCode = 1;
}
