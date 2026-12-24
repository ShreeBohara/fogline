// The browser checks of the new map (`?look=land`). Run after vite build:
//
//   node packages/viewer/test/land/browser.mjs [chromium|firefox|webkit] [screenshot folder]
//
// KENMAP_ONLY="late fog" runs only the check with this name.
// Without a name all three run, one after the other. Like test/browser.mjs this needs no server.
// WebGL2 may be missing, for example in WebKit without a graphics card. Then the still picture is
// what the map shows there, and the checks of names, sizes and words run on that.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium, firefox, webkit } from "playwright";
import { landBundle, manyFiles } from "./bundle.mjs";
import { atRest, openLand, settled, withGraphicsCard } from "./page.mjs";

const engines = { chromium, firefox, webkit };
const asked = process.argv.slice(2).filter((word) => word in engines);
const shots = process.argv.slice(2).find((word) => !(word in engines));
const sizes = { desktop: { width: 1440, height: 900 }, phone: { width: 390, height: 844 } };

const long = "a_module_with_a_name_that_is_much_longer_than_the_field_it_lies_on";
// Every third name is too long for most fields, so that it has to be shortened.
const lengthen = (file, i) =>
  i % 3 ? file : { ...file, path: file.path.replace(/(file\d+)/, "$1-with-a-very-long-name") };
const files = [
  ...manyFiles(420).map(lengthen),
  { path: `docs/${long}/${long}.md`, lines: 300, ground: [300] },
  { path: "data/everything.json", lines: 90000, ground: [0, 0, 90000] },
];
const mixed = landBundle(files, { name: "sample-repository" });
const all = files.reduce((sum, f) => sum + f.lines, 0);
const fog = files.reduce((sum, f) => sum + (f.ground?.[2] ?? 0), 0);

const words = (page) => page.locator("header [role=status]").innerText();
/** React writes the depth into the page a moment after the map has come to rest. */
const atDepth = (page, depth) => page.waitForSelector(`main.land[data-depth="${depth}"]`);
const evaluate = (page, act, value) => page.evaluate(act, value);
const hasScene = (page) =>
  evaluate(page, () => document.querySelector(".land-ground").style.visibility !== "hidden");

/** No name touches another one, a word of the page or the edge, and every letter is painted. */
async function checkNames(page, where, atLeast = 1) {
  await atRest(page);
  const found = await evaluate(page, () => {
    const ground = document.querySelector(".land-ground");
    const paper = document.querySelector(".land-names");
    const names = JSON.parse(ground.dataset.names);
    const words = [...document.querySelectorAll("[data-words]")]
      .map((e) => e.getBoundingClientRect())
      .filter((r) => r.width && r.height)
      .map((r) => [r.left, r.top, r.right, r.bottom]);
    // Where the paint of the letters really is. Letters are nearly white, their shadow is dark.
    const scale = paper.width / innerWidth;
    const pixels = paper.getContext("2d");
    const painted = names.map(({ box }) => {
      const [x, y] = [Math.floor((box[0] - 6) * scale), Math.floor(box[1] * scale)];
      const w = Math.ceil((box[2] - box[0] + 12) * scale);
      const h = Math.ceil((box[3] - box[1]) * scale);
      const { data } = pixels.getImageData(x, y, w, h);
      let [first, last] = [w, -1];
      for (let i = 0; i < w * h; i++)
        if (data[4 * i] > 205 && data[4 * i + 2] > 195 && data[4 * i + 3] > 200) {
          first = Math.min(first, i % w);
          last = Math.max(last, i % w);
        }
      return [(first + x) / scale, (last + x) / scale];
    });
    return { names, words, painted, w: innerWidth, h: innerHeight };
  });
  const { names, painted, w, h } = found;
  assert(names.length >= atLeast, `${where}: only ${names.length} names`);
  const touch = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
  const moving = await hasScene(page);
  names.forEach(({ text, box }, i) => {
    assert(
      box[0] >= 0 && box[1] >= 0 && box[2] <= w && box[3] <= h,
      `${where}: "${text}" is cut off by the window`,
    );
    for (const other of names.slice(i + 1))
      assert(!touch(box, other.box), `${where}: "${text}" touches "${other.text}"`);
    for (const word of found.words)
      assert(!touch(box, word), `${where}: "${text}" touches a word of the page`);
    // The still picture lies on the same canvas, so its light fields would count as letters.
    if (!moving) return;
    const [left, right] = painted[i];
    const wide = box[2] - box[0];
    // A few pixels at the ends are always too pale to count. A missing letter would be wider.
    assert(
      wide - (right - left) < 4 + 0.04 * wide,
      `${where}: only ${(right - left).toFixed(1)} of the ${wide.toFixed(1)} px of "${text}" are painted`,
    );
    assert(left > box[0] - 3 && right < box[2] + 3, `${where}: "${text}" is wider than its box`);
  });
  return names;
}

/** Both sizes, from above to the bottom and back, with reduced motion so that nothing takes long. */
async function checkWayDown(browser, engine, size) {
  const where = `${engine} ${size}`;
  const page = await openLand(browser, mixed, { viewport: sizes[size], reducedMotion: "reduce" });
  await settled(page);
  assert.equal(
    await words(page),
    `${Math.round((100 * fog) / all)}% of this code came from commits marked by an AI agent. None of it is cleared yet.`,
  );
  await checkNames(page, `${where} from above`, size === "desktop" ? 8 : 5);
  const moving = await hasScene(page);
  console.log(`  ${where}: ${moving ? "moving map" : "still picture, no WebGL2"}`);
  if (shots) await page.screenshot({ path: join(shots, `land-${engine}-${size}.png`) });

  // Nothing of the page is wider than the window.
  const overflow = await evaluate(page, () => document.documentElement.scrollWidth - innerWidth);
  assert(overflow <= 0, `${where}: the page is ${overflow} px too wide`);

  if (moving) {
    await page.locator(".land-ground").focus();
    let line = 0;
    const seen = [];
    let shortened = 0;
    await evaluate(page, () => {
      window.plusKeys = 0;
      addEventListener("keydown", (e) => e.key === "+" && window.plusKeys++, true);
    });
    for (let step = 1; step < 14; step++) {
      await page.keyboard.press("+");
      const names = await checkNames(page, `${where}, step ${step} down`, 0);
      shortened += names.filter(({ text }) => text.endsWith("…")).length;
      const lens = await evaluate(page, () => {
        const { mover, layout } = window.__kenmapLand;
        const [x, y] = [innerWidth / 2, innerHeight / 2];
        const [lx, ly] = mover.toLand(x, y);
        const field = layout.fields.find(
          (f) => lx >= f.x && lx <= f.x + f.w && ly >= f.y && ly <= f.y + f.h,
        );
        return {
          ...{ tilt: mover.lens.tilt, bend: mover.lens.bend },
          line: field ? field.cw * 2.25 * mover.lens.scale : 0,
          // What happened, in case the check fails.
          ...{ z: mover.camera.z, middle: [lx, ly], field: field?.parcel.path ?? "none" },
          ...{
            keys: window.plusKeys,
            hidden: document.hidden,
            resting: window.__kenmapLand.isResting(),
          },
        };
      });
      seen.push(lens);
      if (lens.line >= 7.9)
        assert(lens.tilt === 0 && lens.bend === 0, `${where}: tilted with lines of 8 px`);
      line = Math.max(line, lens.line);
    }
    assert(
      line >= 7.9 && line < 9,
      `${where}: the way down ends with lines of ${line} px. The steps:\n${seen.map((s) => JSON.stringify(s)).join("\n")}`,
    );
    if (size === "desktop") assert(shortened > 0, `${where}: no name was shortened`);
    await atDepth(page, 2);
    assert.match(await page.locator("header nav").innerText(), /sample-repository/);
    if (shots) await page.screenshot({ path: join(shots, `land-${engine}-${size}-deep.png`) });
    await page.keyboard.press("0");
    await atRest(page);
    await atDepth(page, 0);
  }

  const info = page.getByRole("button", { name: "How to read this map" });
  await info.click();
  const dialog = page.getByRole("dialog");
  assert.match(await dialog.innerText(), /data\/everything\.json is drawn smaller/);
  const pale = await evaluate(page, () => {
    // Contrast as WCAG 2 defines it, for every element of the dialog that holds text itself.
    const light = (colour) => {
      const [r, g, b] = colour.match(/[\d.]+/g).map((v) => {
        const c = Number(v) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const solid = (colour) => /^rgb\(/.test(colour);
    const behind = (e) => {
      const { backgroundColor } = getComputedStyle(e);
      return solid(backgroundColor) ? backgroundColor : behind(e.parentElement);
    };
    return [...document.querySelectorAll("dialog :is(h2, p, dt, dd, kbd, button)")]
      .map((e) => [light(getComputedStyle(e).color), light(behind(e)), e.textContent])
      .filter(([a, b]) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 7)
      .map(([, , text]) => text);
  });
  assert.deepEqual(pale, [], `${where}: text of the dialog is hard to read`);
  const box = await dialog.boundingBox();
  assert(box.x >= 0 && box.x + box.width <= sizes[size].width, `${where}: the dialog is cut off`);
  if (shots) await page.screenshot({ path: join(shots, `land-${engine}-${size}-info.png`) });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(page.problems, []);
  await page.close();
}

/** The fog comes after the land, and nothing jumps when it does. */
async function checkLateFog(browser) {
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  const hold = (name) => (name === "land.json" ? wait : undefined);
  const page = await openLand(browser, mixed, { hold });
  // measure() throws until the clouds could be drawn.
  await page.waitForFunction(() => {
    try {
      return Boolean(window.__kenmapLand.measure());
    } catch {
      return false;
    }
  });
  const look = () =>
    evaluate(page, () => {
      const { layout, mover } = window.__kenmapLand;
      const { pixels } = window.__kenmapLand.measure();
      let fog = 0;
      for (let i = 0; i < pixels.length; i += 4) fog += pixels[i] / 255;
      const places = layout.fields.map((f) => [f.x, f.y, f.w, f.h, f.cw, f.cols]);
      return { fog, places: JSON.stringify(places), camera: JSON.stringify(mover.camera) };
    });
  assert.match(await words(page), /^Still reading the history/);
  const before = await look();
  assert.equal(before.fog, 0, "there is fog before anybody knows where it belongs");
  release();
  await page.waitForTimeout(700);
  const during = await look();
  await settled(page);
  const after = await look();
  assert(during.fog < after.fog, "the fog is there at once instead of rolling in");
  assert(after.fog > 1000, "no fog arrived");
  assert.equal(after.places, before.places);
  assert.equal(after.camera, before.camera);
  assert.match(await words(page), /^\d+% of this code/);
  assert.deepEqual(page.problems, []);
  await page.close();
}

/** Counts the frames the page draws in this many milliseconds. */
const framesIn = (page, ms) =>
  evaluate(
    page,
    (ms) =>
      new Promise((done) => {
        const ask = window.requestAnimationFrame;
        let count = 0;
        window.requestAnimationFrame = (act) => {
          count++;
          return ask.call(window, act);
        };
        setTimeout(() => {
          window.requestAnimationFrame = ask;
          done(count);
        }, ms);
      }),
    ms,
  );

/** The wind blows for a few seconds. A hidden tab and reduced motion need no frames at all. */
async function checkRest(browser) {
  const page = await openLand(browser, mixed);
  await settled(page);
  // Without a graphics card there is no wind, because it would keep the processor busy.
  const lowest = await page.locator('.land-ground[data-quality="3"]').count();
  if (!lowest) assert((await framesIn(page, 400)) > 0, "the fog doesn't move at all");
  await atRest(page);
  assert.equal(await framesIn(page, 500), 0, "the map draws although nobody touches it");
  await page.mouse.move(600, 400);
  await page.mouse.wheel(0, -200);
  assert((await framesIn(page, 600)) > 0, "the map doesn't wake up");
  await evaluate(page, () => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForTimeout(100);
  assert.equal(await framesIn(page, 300), 0, "the map draws in a hidden tab");
  await evaluate(page, () => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert((await framesIn(page, 600)) > 0, "the map stays asleep when its tab comes back");
  await page.close();

  const calm = await openLand(browser, mixed, { reducedMotion: "reduce" });
  await settled(calm);
  await atRest(calm);
  assert.equal(await framesIn(calm, 400), 0, "the fog moves although motion is reduced");
  await calm.close();
}

/** The names on the map now, with their places. Names that are fading out don't count. */
const namesNow = (page) =>
  evaluate(page, () =>
    [...window.__kenmapLand.painter.shown.values()]
      .filter((name) => name.alpha > 0.5)
      .map((name) => `${name.key}: ${name.text} at ${Math.round(name.x)} ${Math.round(name.y)}`)
      .sort(),
  );

/** One second after the last movement the names are the same as at rest, when the lamp is out. */
async function checkSteady(page, where) {
  await page.waitForFunction(() => !window.__kenmapLand.mover.isBusy());
  await page.waitForTimeout(1000);
  assert(
    await evaluate(page, () => !window.__kenmapLand.isResting()),
    `${where}: the map rested too early to compare`,
  );
  const soon = await namesNow(page);
  await atRest(page);
  assert.deepEqual(await namesNow(page), soon, `${where}: names changed although nothing moved`);
  return soon;
}

/** The middle of the largest field that has room for a name: no other name and no edge is near. */
const freeField = (page) =>
  evaluate(page, () => {
    const { layout, mover } = window.__kenmapLand;
    const names = JSON.parse(document.querySelector(".land-ground").dataset.names);
    const free = ([x, y]) =>
      Math.abs(x - innerWidth / 2) < innerWidth / 2 - 130 &&
      Math.abs(y - innerHeight / 2) < innerHeight / 2 - 150 &&
      names.every(({ box: [left, top, right, bottom] }) => {
        const beside = x < left - 130 || x > right + 130;
        return beside || y < top - 20 || y > bottom + 20;
      });
    return [...layout.fields]
      .sort((a, b) => b.w * b.h - a.w * a.h)
      .map((f) => mover.toScreen(f.x + f.w / 2, f.y + f.h / 2))
      .find(free);
  });
/** From above only the files around the pointer have names. */
const hasFile = (names) => names.some((name) => name.startsWith("f"));

/** Once nothing moves, no name appears, changes or vanishes by itself. */
async function checkSteadyNames(browser) {
  const check = async (reducedMotion) => {
    const page = await openLand(browser, mixed, { reducedMotion });
    await settled(page);
    await atRest(page);
    const [x, y] = await freeField(page);
    await page.mouse.move(x, y);
    const above = await checkSteady(page, `${reducedMotion}, from above`);
    assert(hasFile(above), `${reducedMotion}: no name at the pointer`);
    // Somebody took the pointer away, so its name may go.
    await page.locator(".land-ground").dispatchEvent("pointerleave");
    await atRest(page);
    assert(!hasFile(await namesNow(page)), "the name stays although the pointer has left");

    for (let i = 0; i < 9; i++) await page.mouse.wheel(0, -100);
    await page.waitForTimeout(100); // until the page has got them all
    const deep = await checkSteady(page, `${reducedMotion}, on the way down`);
    assert(hasFile(deep), "no names of files on the way down");
    await page.close();
  };
  await Promise.all(["no-preference", "reduce"].map(check));
}

/** A finger that rests on the map keeps the names too, though its lamp goes out sooner. */
async function checkSteadyFinger(browser) {
  const page = await openLand(browser, mixed, { hasTouch: true, reducedMotion: "reduce" });
  await settled(page);
  await atRest(page);
  const [x, y] = await freeField(page);
  const finger = await page.context().newCDPSession(page);
  const send = (type, touchPoints) =>
    finger.send("Input.dispatchTouchEvent", { type, touchPoints });
  await send("touchStart", [{ x, y }]);
  // A map that is held never rests, so this compares the names before and after the lamp goes out.
  const lampIs = (on) =>
    page.waitForFunction((on) => window.__kenmapLand.lamp.on === on, on, { polling: "raf" });
  await lampIs(1);
  const lit = await namesNow(page);
  assert(hasFile(lit), "no name under the finger");
  await lampIs(0);
  await page.waitForTimeout(300);
  assert.deepEqual(await namesNow(page), lit, "names changed although the finger rests");
  await send("touchCancel", []);
  await atRest(page);
  assert(!hasFile(await namesNow(page)), "the name stays although the finger has left");
  await page.close();
}

/** Every name is drawn into a picture of its own first. None is narrower than its text. */
async function checkWholePictures(browser) {
  const before = () => {
    window.cut = [];
    const { fillText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...place) {
      const wide = this.canvas.width / this.getTransform().a;
      if (!this.canvas.isConnected && wide < this.measureText(text).width) window.cut.push(text);
      return fillText.call(this, text, ...place);
    };
  };
  const tooLong = "$1-with-a-name-far-too-long-for-its-field";
  const all = manyFiles(420).map((f) => ({ ...f, path: f.path.replace(/(file\d+)/, tooLong) }));
  const page = await openLand(browser, landBundle(all), { before });
  await settled(page);
  await page.mouse.move(600, 400);
  // At the pointer names are whole, elsewhere they are shortened, so both ways of moving it change
  // many of them while they fade.
  for (let turn = 0; turn < 8; turn++) {
    await page.mouse.wheel(0, -100);
    await page.waitForTimeout(60);
  }
  await page.waitForTimeout(500);
  for (const y of [270, 450, 630])
    for (let x = 144; x < 1300; x += 58) {
      await page.mouse.move(x, y);
      await page.waitForTimeout(20);
    }
  assert.deepEqual(await evaluate(page, () => window.cut), [], "names are cut off");
  await page.close();
}

/**
 * While the map moves, down and up again, names stay calm. The page's clock only moves when this check tells it to, so
 * a busy computer changes nothing.
 */
async function checkNamesInMotion(browser) {
  const withClock = {
    newPage: async (options) => {
      const page = await browser.newPage(options);
      await page.clock.install();
      return page;
    },
  };
  const page = await openLand(withClock, mixed, { viewport: { width: 960, height: 600 } });
  await settled(page);
  await page.clock.pauseAt(Date.now() + 60_000);
  // Only the names count here. Without a graphics card the land would take minutes to draw.
  await evaluate(page, () => {
    window.__kenmapLand.scene.draw = () => {};
  });
  const ms = 32;
  /** For every text of a name: since when it is there, for how long it was chosen, how clear it got. */
  const live = new Map();
  /** When the last text of a file or folder went away. */
  const gone = new Map();
  const found = { flashes: [], jumps: [], returns: [], cuts: [], doubles: new Set() };
  let now = 0;
  const watch = async (frames) => {
    for (let i = 0; i < frames; i++) {
      await page.clock.runFor(ms);
      now += ms;
      const { names, moving } = await evaluate(page, () => ({
        moving: window.__kenmapLand.mover.isBusy(),
        names: [...window.__kenmapLand.painter.shown.values()].map(({ wish, text, alpha }) => ({
          ...{ wish, text, alpha },
        })),
      }));
      const before = new Set([...live.values()].map((name) => name.wish));
      const readable = new Set();
      for (const { wish, text, alpha } of names) {
        if (alpha < 0.2) continue;
        const key = `${wish}: ${text}`;
        if (readable.has(key)) found.doubles.add(key);
        readable.add(key);
      }
      for (const { wish, text, alpha } of names) {
        const key = `${wish}: ${text}`;
        const old = live.get(key);
        // A text that can be read in its first frame took the place of another one at once.
        if (!old && before.has(wish) && alpha > 0.5) found.jumps.push(key);
        if (!old && moving && text.endsWith("…")) found.cuts.push(key);
        if (!old && !before.has(wish) && now - (gone.get(wish) ?? -1e9) < 1000)
          found.returns.push(key);
        const chosen = (old?.chosen ?? 0) + (alpha === 1 || alpha > (old?.alpha ?? 0) ? ms : 0);
        live.set(key, {
          ...{ wish, alpha, chosen, first: old?.first ?? now },
          most: Math.max(alpha, old?.most ?? 0),
        });
      }
      const there = new Set(names.map(({ wish, text }) => `${wish}: ${text}`));
      for (const [key, name] of live) {
        if (there.has(key)) continue;
        live.delete(key);
        if (!names.some(({ wish }) => wish === name.wish)) gone.set(name.wish, now);
        if (name.alpha > 0.5) found.jumps.push(`${key} vanished`);
        if (name.first > ms && name.chosen < 330 && name.most > 0.3) found.flashes.push(key);
      }
    }
  };
  await page.mouse.move(400, 270);
  await watch(12);
  for (let i = 0; i < 60; i++) {
    await page.mouse.wheel(0, -20);
    await watch(2);
  }
  await watch(20);
  const deep = await evaluate(page, () => window.__kenmapLand.mover.camera.z);
  // Whoever turns round sees again what has just left the window. That is no flicker.
  gone.clear();
  for (let i = 0; i < 60; i++) {
    await page.mouse.wheel(0, 20);
    await watch(2);
  }
  await watch(40);
  assert(deep - (await evaluate(page, () => window.__kenmapLand.mover.camera.z)) > 1, "no way up");
  const { flashes, jumps, returns, cuts, doubles } = found;
  assert.deepEqual(cuts, [], "names are cut while the map moves");
  assert.deepEqual([...doubles], [], "names stand on the map twice");
  assert.deepEqual(jumps, [], "names change or vanish at once while they can be read");
  assert.deepEqual(flashes, [], "names only flash up");
  assert.deepEqual(returns, [], "names come back right after they vanished");
  await page.close();
}

/** Whatever fails, the page shows a map or says in a sentence that it can't. */
async function checkTrouble(browser) {
  // Makes one shader fail: the one of the land, or the one of the fog, which is compiled later.
  const shaders = {
    land: () => {
      const link = WebGL2RenderingContext.prototype.getProgramParameter;
      WebGL2RenderingContext.prototype.getProgramParameter = function (program, key) {
        return key === this.LINK_STATUS ? false : link.call(this, program, key);
      };
    },
    fog: () => {
      const { shaderSource } = WebGL2RenderingContext.prototype;
      WebGL2RenderingContext.prototype.shaderSource = function (shader, text) {
        const broken = text.includes("uLantern") ? `${text}\nbroken` : text;
        return shaderSource.call(this, shader, broken);
      };
    },
  };
  for (const [name, before] of Object.entries(shaders)) {
    const page = await openLand(browser, mixed, { before });
    await page.getByText("still picture").waitFor();
    await settled(page);
    assert(await stillHasLand(page), `nothing is drawn when the shader of the ${name} fails`);
    await checkNames(page, `without the shader of the ${name}`, 5);
    assert.deepEqual(page.problems, []);
    await page.close();
  }
  const sorry = "The map could not be drawn";
  const incomplete = await openLand(browser, mixed, { missing: /Land-.*\.js$/ });
  await incomplete.getByText(sorry).waitFor();
  await incomplete.close();
  const failing = await openLand(browser, mixed);
  await settled(failing);
  await evaluate(failing, () => {
    window.__kenmapLand.scene.draw = () => {
      throw Error("a failure between two frames");
    };
    window.__kenmapLand.wake();
  });
  await failing.getByText(sorry).waitFor();
  await failing.close();
}

/** When the map lowers its quality, no frame is black, and names don't jump in. */
async function checkQualitySteps(browser) {
  // A small window, because without a graphics card the best quality takes long.
  const viewport = { width: 480, height: 320 };
  const page = await openLand(browser, mixed, { deviceScaleFactor: 2, viewport });
  await settled(page);
  const frames = await evaluate(
    page,
    () =>
      new Promise((done) => {
        const engine = window.__kenmapLand;
        const ground = document.querySelector(".land-ground");
        const small = document.createElement("canvas");
        small.width = small.height = 40;
        const c = small.getContext("2d", { willReadFrequently: true });
        // Start at the best level, and pretend that every frame takes 100 milliseconds.
        engine.pace.level = 0;
        engine.pace.settled = false;
        engine.fitScene();
        const { add } = engine.pace;
        engine.pace.add = () => add.call(engine.pace, 100);
        const frames = [];
        // Until a few frames after the first step down.
        let left = 5;
        const look = () => {
          engine.wake();
          c.drawImage(ground, 0, 0, 40, 40);
          const { data } = c.getImageData(0, 0, 40, 40);
          let light = 0;
          for (let i = 0; i < data.length; i += 4) light += data[i] + data[i + 1] + data[i + 2];
          frames.push({ level: ground.dataset.quality, light: light / 4800 });
          if (ground.dataset.quality !== frames[0].level) left--;
          if (left > 0 && frames.length < 120) requestAnimationFrame(look);
          else done(frames);
        };
        engine.wake();
        requestAnimationFrame(look);
      }),
  );
  assert(new Set(frames.map(({ level }) => level)).size > 1, "the quality did not change");
  const lights = frames.map(({ light }) => light);
  assert(Math.min(...lights) > 0.8 * Math.max(...lights), `a dark frame: ${Math.min(...lights)}`);
  await page.close();
}

/** Things that change while the map is open, and a repository with a very long name. */
async function checkSurprises(browser) {
  const name = "a-repository-whose-name-is-far-too-long-for-the-line-at-the-top".repeat(3);
  const page = await openLand(browser, landBundle(manyFiles(60), { name }));
  await settled(page);
  for (const width of [720, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const [title, corner] = await evaluate(page, () => [
      document.querySelector("h1").getBoundingClientRect().right,
      document.querySelector(".land-corner").getBoundingClientRect().left,
    ]);
    assert(title < corner, `the name of the repository is under the buttons at ${width} pixels`);
  }
  await atRest(page);

  // The release of the mouse button never arrives.
  const camera = () => evaluate(page, () => JSON.stringify(window.__kenmapLand.mover.camera));
  const before = await camera();
  await evaluate(page, () => {
    const ground = document.querySelector(".land-ground");
    ground.setPointerCapture = () => {};
    const send = (type, clientX, buttons) => {
      const event = { bubbles: true, pointerId: 1, pointerType: "mouse", clientX, clientY: 400 };
      ground.dispatchEvent(new PointerEvent(type, { ...event, button: 0, buttons }));
    };
    send("pointerdown", 600, 1);
    for (let x = 620; x < 900; x += 20) send("pointermove", x, 0);
  });
  assert.equal(await camera(), before, "the land sticks to the pointer");

  // Reduced motion is switched on during a flight.
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -300);
  await page.mouse.wheel(0, -300);
  await atRest(page);
  await page.keyboard.press("0");
  await page.waitForTimeout(100);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForFunction(() => window.__kenmapLand.mover.isHome(), null, { timeout: 500 });

  // The window moves to a sharper screen and keeps its size.
  await atRest(page);
  await evaluate(page, () => {
    Object.defineProperty(window, "devicePixelRatio", { value: 2 });
    window.__kenmapLand.wake();
  });
  const pixels = await evaluate(page, () => document.querySelector(".land-names").width);
  assert.equal(pixels, 2880, "the names stay blurred on a sharper screen");
  assert.deepEqual(page.problems, []);
  await page.close();
}

/** The browser may take the graphics card away and give it back later. */
async function checkLostContext(browser) {
  const page = await openLand(browser, mixed, { reducedMotion: "reduce" });
  await settled(page);
  await atRest(page);
  await evaluate(page, () => {
    const gl = document.querySelector(".land-ground").getContext("webgl2");
    window.lender = gl.getExtension("WEBGL_lose_context");
    window.lender.loseContext();
  });
  await page.waitForFunction(
    () => document.querySelector(".land-ground").style.visibility === "hidden",
  );
  await checkNames(page, "with a lost context", 8);
  assert(await stillHasLand(page), "nothing is drawn while the context is lost");
  await evaluate(page, () => window.lender.restoreContext());
  await page.waitForFunction(
    () => document.querySelector(".land-ground").style.visibility !== "hidden",
  );
  await atRest(page);
  const fog = await evaluate(page, () => {
    const { pixels } = window.__kenmapLand.measure();
    let sum = 0;
    for (let i = 0; i < pixels.length; i += 4) sum += pixels[i] / 255;
    return sum;
  });
  assert(fog > 1000, "the fog did not come back with the context");
  assert.deepEqual(page.problems, []);
  await page.close();
}

/** The card may also be away at the start. Once it is there, the map has to move like any other. */
async function checkLateContext(browser) {
  const before = () => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...more) {
      const context = getContext.call(this, kind, ...more);
      if (kind === "webgl2" && this.isConnected && !window.lender) {
        window.lender = context.getExtension("WEBGL_lose_context");
        window.lender.loseContext();
      }
      return context;
    };
  };
  const page = await openLand(browser, mixed, { reducedMotion: "reduce", before });
  await settled(page);
  assert(!(await hasScene(page)), "the context was not lost at the start");
  await evaluate(page, () => window.lender.restoreContext());
  await page.waitForFunction(
    () => document.querySelector(".land-ground").style.visibility !== "hidden",
  );
  await atRest(page);
  const zoom = () => evaluate(page, () => window.__kenmapLand.mover.camera.z);
  const above = await zoom();
  await page.locator(".land-ground").focus();
  await page.keyboard.press("+");
  await atRest(page);
  assert((await zoom()) > above, "the map does not move after the context came late");
  await page.close();
}

/** How much of the names' canvas is painted: with a still picture nearly all of it. */
const stillHasLand = (page) =>
  evaluate(page, () => {
    const paper = document.querySelector(".land-names");
    const { data } = paper.getContext("2d").getImageData(0, 0, paper.width, paper.height);
    const colours = new Set();
    for (let i = 0; i < data.length; i += 4 * 97)
      if (data[i + 3] > 250) colours.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
    return colours.size > 40;
  });

async function checkWithoutWebGL(browser) {
  for (const [size, viewport] of Object.entries(sizes)) {
    const context = await browser.newContext({ viewport });
    await context.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
        return kind.startsWith("webgl") ? null : get.call(this, kind, ...rest);
      };
    });
    const page = await openLand({ newPage: () => context.newPage() }, mixed);
    await settled(page);
    await checkNames(page, `without WebGL2, ${size}`, 5);
    assert(await stillHasLand(page), "nothing is drawn without WebGL2");
    if (size === "desktop")
      assert.match(await page.locator(".land-hint").innerText(), /still picture/);
    if (shots) await page.screenshot({ path: join(shots, `land-still-${size}.png`) });
    assert.deepEqual(page.problems, []);
    await context.close();
  }
}

/** The graphics card and camera.ts have to agree, or names would drift away from their fields. */
async function checkSameCamera(browser) {
  const page = await openLand(browser, mixed, { reducedMotion: "reduce" });
  await settled(page);
  for (const key of ["", "+", "+"]) {
    if (key) await page.keyboard.press(key);
    await atRest(page);
    const missed = await evaluate(page, () => {
      const { w, h, pixels, fields, toScreen, stage } = window.__kenmapLand.measure();
      const missed = [];
      let checked = 0;
      for (const f of fields)
        for (const [i, j] of [
          [0.12, 0.12],
          [0.88, 0.12],
          [0.12, 0.88],
          [0.88, 0.88],
        ]) {
          // Measured along the sides. The tilt shifts opposite corners against each other.
          const [left, top] = toScreen(f.x, f.y);
          const [right] = toScreen(f.x + f.w, f.y);
          const [, bottom] = toScreen(f.x, f.y + f.h);
          const [x, y] = toScreen(f.x + i * f.w, f.y + j * f.h);
          if (right - left < 40 || bottom - top < 40) continue;
          if (x < 5 || y < 5 || x > stage.w - 5 || y > stage.h - 5) continue;
          checked++;
          const row = h - 1 - Math.floor((y / stage.h) * h);
          const alpha = pixels[4 * (row * w + Math.floor((x / stage.w) * w)) + 3];
          if (alpha < 200) missed.push([f.parcel.path, i, j, alpha]);
        }
      return { missed, checked };
    });
    assert(missed.checked > 20, `only ${missed.checked} places checked`);
    assert.deepEqual(missed.missed, []);
  }
  await page.close();
}

/**
 * The ground of a file says how long the file is. At the shore of an island there is much room
 * around a field, and on the way down the field must not fill it.
 */
async function checkGroundEnds(browser) {
  const page = await openLand(browser, mixed, { reducedMotion: "reduce" });
  await settled(page);
  const checked = [];
  for (let n = 0; n < 6; n++) {
    for (const pixels of [40, 80, 160]) {
      // The files with the most room around them, compared with their own size.
      await evaluate(
        page,
        ([n, pixels]) => {
          const { layout, mover, wake } = window.__kenmapLand;
          const spare = (f) => Math.max(...f.room) / Math.min(f.w, f.h);
          const f = [...layout.fields].sort((a, b) => spare(b) - spare(a))[n];
          const z = Math.log2(pixels / Math.min(f.w, f.h));
          mover.fly({ ...mover.camera, x: f.x + f.w / 2, y: f.y + f.h / 2, z });
          wake.call(window.__kenmapLand);
          window.__field = f;
        },
        [n, pixels],
      );
      await atRest(page);
      checked.push(
        await evaluate(page, () => {
          const { w, h, pixels, toScreen, stage } = window.__kenmapLand.measure();
          const f = window.__field;
          const [left, top, right, bottom] = f.room;
          const [wide, high] = [f.w + left + right, f.h + top + bottom];
          // Up to the end of its room there is no other field, so all ground in there is its own.
          const steps = 120;
          let ground = 0;
          let own = 0;
          for (let i = 0; i < steps * steps; i++) {
            const across = ((i % steps) + 0.5) / steps;
            const down = (Math.floor(i / steps) + 0.5) / steps;
            const [a, b] = [across * wide - left, down * high - top];
            const [x, y] = toScreen(f.x + a, f.y + b);
            if (x < 0 || y < 0 || x >= stage.w || y >= stage.h) continue;
            if (a > 0 && b > 0 && a < f.w && b < f.h) own++;
            const row = h - 1 - Math.floor((y / stage.h) * h);
            if (pixels[4 * (row * w + Math.floor((x / stage.w) * w)) + 3] > 127) ground++;
          }
          const room = (wide * high) / (f.w * f.h);
          return { path: f.parcel.path, times: ground / own, room };
        }),
      );
    }
  }
  const text = checked.map((c) => `${c.path} ${c.times.toFixed(1)} of ${c.room.toFixed(1)}`);
  assert(checked.filter((c) => c.room > 2).length > 5, `not enough room to tell: ${text}`);
  // All of the field itself is there, and a rim of at most 15% of its shorter side.
  assert(
    checked.every((c) => c.times > 0.9 && c.times < 1.8),
    `ground per own area: ${text}`,
  );
  await page.close();
}

/** Waits for a sentence at the top. If it never comes, the errors of the page say why. */
async function waitForSentence(page, expected) {
  const sentence = page.locator("header [role=status]").filter({ hasText: expected });
  await sentence.waitFor().catch((error) => {
    throw Error(
      `"${expected}" never came. Errors of the page: ${page.problems.join("\n") || "none"}`,
      {
        cause: error,
      },
    );
  });
}

/** Bundles with less in them still say the truth. */
async function checkOtherBundles(browser) {
  const small = manyFiles(60);
  const open = (bundle) => openLand(browser, bundle, { reducedMotion: "reduce" });
  const cases = [
    [{ options: { land: false } }, /^\d+% of this code .* The rest carries no mark\.$/],
    [
      { options: { history: "none", land: false, live_origins: false } },
      /^This map was made without the history/,
    ],
  ];
  for (const [how, expected] of cases) {
    const page = await open(landBundle(small, how));
    await waitForSentence(page, expected);
    assert.deepEqual(page.problems, []);
    await page.close();
  }
  // The program behind the page has stopped. Then the green ground must not count as clear.
  const cut = /land\.json|surviving\.json/;
  const alone = await openLand(browser, landBundle(small), { reducedMotion: "reduce", cut });
  await waitForSentence(alone, /^Kenmap stopped before the history was read\. Start it again/);
  const legend = await alone.getByRole("list", { name: "What the ground shows" }).innerText();
  assert.match(legend, /Bare ground/);
  assert.doesNotMatch(legend, /Copilot/);
  await alone.close();
  // A land.json that can't be right is refused. The counts per file take its place, and the words
  // say what is missing.
  const damage = (change) => {
    const bundle = landBundle(small);
    const land = JSON.parse(bundle["land.json"]);
    change(land);
    return { ...bundle, "land.json": JSON.stringify(land) };
  };
  const damaged = [
    damage((land) => land.commits.class.splice(2, 1, 9)),
    damage(({ files: [first] }) => {
      first.shape = `*${first.shape.slice(1)}`;
    }),
    damage((land) => land.files.fill(null)),
    { ...landBundle(small), "land.json": "{" },
    { ...landBundle(small), "land.json": undefined },
  ];
  for (const bundle of damaged) {
    const page = await open(bundle);
    await waitForSentence(
      page,
      /^\d+% of this code .* The dates of the lines could not be read\.$/,
    );
    await settled(page);
    await page.getByRole("button", { name: "How to read this map" }).click();
    await page.getByText("The dates in this bundle could not be read").waitFor();
    await page.close();
  }
}

/** Without the switch nothing of the new map is even loaded. */
async function checkSwitch(browser) {
  const page = await openLand(browser, mixed, { look: "" });
  await page.waitForLoadState("networkidle");
  const loaded = await evaluate(page, () =>
    performance.getEntriesByType("resource").map((r) => r.name.split("/").pop()),
  );
  assert.deepEqual(
    loaded.filter((name) => /land/i.test(name)),
    [],
  );
  assert.equal(await page.locator("main.land").count(), 0);
  await page.close();
}

if (shots) await mkdir(shots, { recursive: true });
for (const engine of asked.length ? asked : Object.keys(engines)) {
  console.log(engine);
  const browser = await engines[engine].launch(engine === "chromium" ? withGraphicsCard : {});
  const run = async (name, check) => {
    if (process.env.KENMAP_ONLY && !name.includes(process.env.KENMAP_ONLY)) return;
    const start = performance.now();
    await check();
    console.log(`  ok ${name} (${((performance.now() - start) / 1000).toFixed(1)} s)`);
  };
  try {
    for (const size of Object.keys(sizes))
      await run(`the way down, ${size}`, () => checkWayDown(browser, engine, size));
    await run("a still picture without WebGL2", () => checkWithoutWebGL(browser));
    // These look at the engine itself, which is the same code in every browser.
    if (engine === "chromium") {
      await run("late fog", () => checkLateFog(browser));
      await run("coming to rest", () => checkRest(browser));
      await run("steady names", () => checkSteadyNames(browser));
      await run("a steady finger", () => checkSteadyFinger(browser));
      await run("whole pictures of names", () => checkWholePictures(browser));
      await run("names in motion", () => checkNamesInMotion(browser));
      await run("trouble", () => checkTrouble(browser));
      await run("steps of quality", () => checkQualitySteps(browser));
      await run("surprises", () => checkSurprises(browser));
      await run("a lost context", () => checkLostContext(browser));
      await run("a context that comes late", () => checkLateContext(browser));
      await run("one camera", () => checkSameCamera(browser));
      await run("where the ground ends", () => checkGroundEnds(browser));
      await run("other bundles", () => checkOtherBundles(browser));
      await run("without the switch", () => checkSwitch(browser));
    }
  } finally {
    await browser.close();
  }
}
