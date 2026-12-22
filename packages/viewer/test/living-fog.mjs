// Read the actual weather pixels and use ordinary browser gestures through
// the public map. The fixture's label recorder supplies viewport coordinates.
import assert from "node:assert/strict";

export async function checkEvidenceDestination(page, sourceLine) {
  const header = page.locator(".reader-title h2");
  await header.waitFor();
  await page.waitForFunction(() =>
    document.querySelector(".reader")?.contains(document.activeElement),
  );
  assert.equal(await page.locator(".map-scope details[open]").count(), 0);
  assert(!(await page.locator(".map-scope details > div").isVisible()));
  const tab = page.getByRole("navigation", { name: "File views" }).getByRole("button", {
    name: sourceLine ? "Source" : "Evidence",
    exact: true,
  });
  const targets = [header, tab];
  if (sourceLine)
    targets.push(page.getByRole("button", { name: new RegExp(`^Line ${sourceLine},`) }));
  for (const target of targets) {
    await target.waitFor();
    const visible = await target.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    });
    assert(visible, `reader destination is uncovered: ${await target.textContent()}`);
  }
  await tab.click({ trial: true });
}

export async function checkLivingFog({ page, open, frame, desktop, phone }) {
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  // The synthetic scan has positive review evidence, zero local practice
  // receipts, a generated file and a test path in the same folder.
  await page.setViewportSize({ width: 320, height: 568 });
  for (const [folder, flags, expectedTest, expectedGenerated, viewport] of [
    ["notes", "", true, false, desktop],
    ["notes", "&hideTests=1&generated=1", false, true, { width: 320, height: 568 }],
    ["src", "", false, false, { width: 360, height: 780 }],
  ]) {
    await page.setViewportSize(viewport);
    await open("evidence-list", `#folder=${folder}${flags}`);
    const summary = page.locator(".map-scope summary");
    await summary.click();
    const listing = page.getByRole("region", { name: "Files with recorded evidence" });
    const links = listing.getByRole("link");
    await links.first().waitFor();
    const original = new URL(page.url()).hash;
    const firstPath = await links.first().locator("b").textContent();
    const hit = await links.first().boundingBox();
    assert(hit.height >= 44 && hit.x >= 0 && hit.x + hit.width <= viewport.width);
    if (viewport === desktop) {
      // Cancel only the browser default at the document level so this exercises
      // a modified link activation without opening a real tab outside this fixture.
      await page.evaluate(() =>
        document.addEventListener("click", (e) => e.preventDefault(), { once: true }),
      );
      await links.first().click({ modifiers: ["Meta"] });
      assert.equal(new URL(page.url()).hash, original);
      assert(await listing.isVisible());
      await links.first().focus();
      await links.first().press("Enter");
    } else {
      await links.first().click();
    }
    await page.getByRole("heading", { name: "Evidence at the current revision" }).waitFor();
    await checkEvidenceDestination(page);
    const target = new URLSearchParams(new URL(page.url()).hash.slice(1));
    assert.equal(target.get("file"), firstPath);
    assert.equal(target.get("panel"), "facts");
    assert.equal(await page.getByRole("region", { name: "Local practice history" }).count(), 0);
    await page.goBack();
    await links.first().waitFor();
    assert.equal(new URL(page.url()).hash, original);
    assert(await links.first().evaluate((link) => link === document.activeElement));
    const paths = [];
    const next = listing.getByRole("button", { name: "Next" });
    for (;;) {
      const visible = await links.locator("b").allTextContents();
      paths.push(...visible);
      assert(visible.length > 0 && visible.length <= 6);
      if (!(await next.count()) || !(await next.isEnabled())) break;
      await next.click();
      await page.waitForFunction(
        (first) => document.querySelector(".recorded-files li b")?.textContent !== first,
        visible[0],
      );
    }
    assert(paths.every((p) => p.startsWith(`${folder}/`)));
    assert.equal(new Set(paths).size, paths.length);
    const count = Number(
      (await summary.textContent()).match(/ · ([\d,]+) of /)[1].replaceAll(",", ""),
    );
    assert.equal(paths.length, count);
    assert.equal(paths.includes("notes/example.test.ts"), expectedTest);
    if (folder === "notes") {
      const files = await page.evaluate(
        async () => await (await fetch("bundle/files.json")).json(),
      );
      assert.equal(paths.includes(files.path.at(-1)), expectedGenerated);
    }
  }
  const range = JSON.stringify([["tests", "test_auth_alias.py", "test_auth_values.py"]]);
  await open("dense", `?dense#${new URLSearchParams({ folder: "tests", range })}`);
  await page.locator(".range-focus").waitFor();
  await page.locator(".map-scope summary").click();
  const grouped = page
    .getByRole("region", { name: "Files with recorded evidence" })
    .getByRole("link");
  await grouped.first().waitFor();
  for (const href of await grouped.evaluateAll((links) => links.map((link) => link.hash))) {
    const target = new URLSearchParams(href.slice(1));
    assert(target.get("file").startsWith("tests/test_auth_"));
    assert.equal(target.get("range"), range);
  }
  await page.setViewportSize(desktop);
  await open("fog-journey", "?dense");
  for (const size of [{ width: 320, height: 568 }, desktop]) {
    await page.setViewportSize(size);
    await frame(page);
    const summary = page.locator(".map-scope summary");
    await summary.getByText("No recorded evidence").waitFor();
    assert.match(await summary.innerText(), /0\/100 in all [\d,]+ scored files/);
    await summary.click();
    const meaning = page.locator(".map-scope details[open]");
    await meaning.getByText("How to add evidence").waitFor();
    assert.match(await meaning.innerText(), /Practice this function/);
    assert.match(await meaning.innerText(), /human authorship.*review trailer/);
    await summary.click();
    const line = await summary.boundingBox();
    const area = await page.locator(".map-interaction").boundingBox();
    assert(
      line.y >= 0 && line.y + line.height <= area.y + 1,
      "scope evidence is visible above the map",
    );
  }
  const weather = page.locator(".map-weather");
  await weather.waitFor();
  const image = () => weather.evaluate((c) => c.toDataURL());
  await frame(page);
  const opacity = () =>
    weather.evaluate((canvas) => {
      const { width, height } = canvas;
      const image = canvas.getContext("2d").getImageData(0, 0, width, height).data;
      const samples = [];
      for (let y = 4; y < height - 4; y += 11) {
        for (let x = 4; x < width - 4; x += 11) samples.push(image[(y * width + x) * 4 + 3]);
      }
      return samples;
    });
  const still = await image();
  const originalOpacity = await opacity();
  await page.waitForTimeout(220);
  assert((await image()) === still, "reduced motion holds the cloud field still");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(
    (initial) => document.querySelector(".map-weather").toDataURL() !== initial,
    still,
  );
  const movingOpacity = await opacity();
  assert(originalOpacity.some((alpha) => alpha > 0));
  assert(
    movingOpacity.length === originalOpacity.length &&
      movingOpacity.every((value, i) => Math.abs(value - originalOpacity[i]) <= 1),
    "weather moves without changing any file's evidence opacity",
  );
  await page.getByRole("button", { name: "Pause fog motion" }).click();
  await frame(page);
  const paused = await image();
  await page.waitForTimeout(220);
  assert((await image()) === paused, "pause holds the field still");
  await page.getByRole("button", { name: "Resume fog motion" }).click();
  await page.waitForFunction(
    (initial) => document.querySelector(".map-weather").toDataURL() !== initial,
    paused,
  );

  for (const viewport of [desktop, phone]) {
    await page.setViewportSize(viewport);
    await frame(page);
    const terrain = page.locator(".map-interaction");
    const present = await terrain.boundingBox();
    await page.getByRole("button", { name: "Play history" }).click();
    await page
      .locator(".map-size-rule")
      .filter({ hasText: /Current tree · .*Area = √lines/ })
      .waitFor();
    await frame(page);
    assert.deepEqual(
      await terrain.boundingBox(),
      present,
      "playing history retains the map rectangle",
    );
    await page.getByRole("combobox", { name: "Choose history month" }).selectOption("");
    await frame(page);
    if (viewport === phone) {
      const controls = await page.getByRole("group", { name: "Map navigation" }).boundingBox();
      assert(
        controls.y >= present.y + present.height - 1,
        "phone controls leave map content visible",
      );
    }
  }
  await page.setViewportSize(desktop);
  await open("fog-journey", "?dense");
  // Ask the page itself, because page.url() can be a moment behind it.
  const inHash = (param) =>
    page.evaluate((key) => new URLSearchParams(location.hash.slice(1)).get(key), param);
  async function wheelInto(label, param, path) {
    await page.waitForFunction(
      (name) =>
        window.atlasLabels?.some((entry) => entry.text === name) &&
        document.querySelector(".map-interaction").getAnimations().length === 0,
      label,
    );
    await frame(page);
    const observed = await page.evaluate(() => window.atlasLabels.map((l) => l.text));
    assert(observed.includes(label), `expected ${label} among: ${observed.join(", ")}`);
    const point = await page.evaluate((name) => {
      const item = window.atlasLabels.find((l) => l.text === name),
        b = document.querySelector(".map-interaction").getBoundingClientRect();
      return { x: b.x + item.x + 2, y: b.y + item.y - 3 };
    }, label);
    await page.mouse.move(point.x, point.y);
    await page.evaluate(() => {
      window.wheelTicks = 0;
      window.onwheel = () => window.wheelTicks++;
    });
    for (let i = 0; i < 60 && (await inHash(param)) !== path; i++) {
      await page.mouse.wheel(0, -120);
      // Let the page handle this tick before the next one. On a busy machine a
      // late tick would zoom the folder that has only just opened.
      await page.waitForFunction((n) => window.wheelTicks > n, i);
    }
    assert.equal(await inHash(param), path, `wheel enters ${path}`);
  }
  // Follow the stored pixels onto the page, where a stretched name would be.
  const painted = (name) =>
    page.evaluate((text) => {
      const canvas = document.querySelector(".map-interaction"),
        b = canvas.getBoundingClientRect(),
        drawn = canvas.getContext("2d").getTransform(),
        label = window.atlasLabels.find((entry) => entry.text === text);
      return {
        x: b.x + (b.width * drawn.a * (label.x + 2)) / canvas.width,
        y: b.y + (b.height * drawn.d * (label.y - 3)) / canvas.height,
      };
    }, name);
  await wheelInto("src/", "folder", "src");
  // The wheel animates the folder into place. Once it has landed, the map has
  // its layout size and every name is painted on the file it opens.
  await page.waitForFunction(
    () => document.querySelector(".map-interaction").getAnimations().length === 0,
  );
  await frame(page);
  const landed = await page.evaluate(() => {
    const canvas = document.querySelector(".map-interaction"),
      b = canvas.getBoundingClientRect();
    return {
      stored: [canvas.width, canvas.height],
      layout: [b.width, b.height].map((n) => Math.round(n * devicePixelRatio)),
    };
  });
  assert.deepEqual(landed.stored, landed.layout, "the opened folder has its layout size");
  for (const name of ["label.ts", "units.ts"]) {
    const { x, y } = await painted(name);
    await page.mouse.move(x, y);
    await frame(page);
    assert.equal(
      await page.getByRole("tooltip").locator("strong").textContent(),
      `src/${name}`,
      `the map reports the file whose name is painted under the pointer: ${name}`,
    );
  }
  await wheelInto("label.ts", "file", "src/label.ts");
  await page.locator(".code-row code").filter({ hasText: "formatSize" }).waitFor();
  const title = page.locator(".reader-title");
  await title.hover();
  await page.mouse.wheel(0, 120);
  await page.mouse.wheel(0, 120);
  await page.waitForFunction(() => !new URLSearchParams(location.hash.slice(1)).has("file"));
  assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("folder"), "src");
  const map = await page.locator(".map-interaction").boundingBox();
  await page.mouse.move(map.x + map.width / 2, map.y + map.height / 2);
  for (
    let i = 0;
    i < 40 && new URLSearchParams(new URL(page.url()).hash.slice(1)).has("folder");
    i++
  ) {
    await page.mouse.wheel(0, 120);
    await page.waitForTimeout(35);
  }
  assert.equal(
    new URLSearchParams(new URL(page.url()).hash.slice(1)).get("folder"),
    null,
    "wheel returns to the root",
  );
  // Hold a crowded folder part of the way open. The pointer has to agree with
  // what is drawn there, at the size the animation gives it.
  await open("dense", "?dense");
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    window.releaseMotion = () => {
      Element.prototype.animate = animate;
    };
    Element.prototype.animate = function (...args) {
      const move = animate.apply(this, args);
      move.pause();
      move.currentTime = 40;
      return move;
    };
  });
  await wheelInto("framework/", "folder", "framework");
  await page.waitForFunction(() => window.atlasLabels.every((l) => l.text !== "framework/"));
  const { x, y } = await painted("routing/");
  await page.mouse.move(x, y);
  await frame(page);
  assert.equal(
    await page.getByRole("tooltip").count(),
    0,
    "a folder that is still opening names no tile",
  );
  if (page.context().browser().browserType().name() === "chromium") {
    const session = await page.context().newCDPSession(page);
    const touch = (type, touchPoints) =>
      session.send("Input.dispatchTouchEvent", { type, touchPoints });
    await touch("touchStart", [{ x, y }]);
    assert.equal(
      await page.getByRole("tooltip").locator("strong").textContent(),
      "framework/routing/",
      "a finger held on a folder that is still opening previews the tile drawn there",
    );
    await touch("touchEnd", []);
    await session.detach();
  }
  await page.evaluate(() => window.releaseMotion());
  await page.mouse.click(x, y);
  await page.waitForFunction(
    () => new URLSearchParams(location.hash.slice(1)).get("folder") !== "framework",
  );
  assert.equal(
    await inHash("folder"),
    "framework/routing",
    "a click on a folder that is still opening reaches the tile drawn there",
  );
  await page.setViewportSize(phone);
  await open("fog-journey", "?dense");
  await page.getByRole("button", { name: "Start here", exact: true }).click();
  await page.locator(".guide li button").first().click();
  await page.getByRole("button", { name: "Locate on map" }).click();
  await page.locator(".proof-location").waitFor();
  assert.equal(
    await page.locator(".guide").count(),
    0,
    "the phone guide cannot cover a returned file",
  );
  assert.equal(
    await page.locator('output[aria-label="Zoom level"]').innerText(),
    "1×",
    "a short folder retains its neighboring files",
  );
  for (const [value, name] of [
    ["risk", "relative risk"],
    ["churn", "churn intensity"],
  ]) {
    await page.getByRole("combobox", { name: "Map layer" }).selectOption(value);
    const location = page.locator(".proof-location");
    assert.match(await location.innerText(), new RegExp(name + " [0-9]+/100"));
    if (value === "churn") assert.match(await location.innerText(), /changing commit/);
    const area = await page.locator(".map-interaction").boundingBox();
    const point = { x: area.x + area.width * 0.3, y: area.y + area.height * 0.55 };
    await page.touchscreen.tap(point.x, point.y);
    const tip = page.getByRole("tooltip");
    await tip.waitFor();
    await page.locator(".map-key-ring").waitFor();
    assert.match(await tip.innerText(), new RegExp(name + " [0-9]+/100"));
    assert.match(await tip.innerText(), /Tap again to open/);
    const file = await tip.locator("strong").innerText();
    await page.touchscreen.tap(point.x, point.y);
    await page.locator(".reader-title").waitFor();
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("file"), file);
    await page.getByRole("button", { name: "Locate on map" }).click();
    await location.waitFor();
  }
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
}
