// Read the actual weather pixels and use ordinary browser gestures through
// the public map. The fixture's label recorder supplies viewport coordinates.
import assert from "node:assert/strict";

export async function checkLivingFog({ page, open, frame, desktop, phone }) {
  await page.setViewportSize(desktop);
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await open("fog-journey", "?dense");
  const weather = page.locator(".map-weather");
  await weather.waitFor();
  const image = () => weather.evaluate((c) => c.toDataURL());
  const still = await image();
  await page.waitForTimeout(220);
  assert.equal(await image(), still, "reduced motion holds the cloud field still");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.waitForFunction(
    (initial) => document.querySelector(".map-weather").toDataURL() !== initial,
    still,
  );
  await page.getByRole("button", { name: "Pause fog motion" }).click();
  await frame(page);
  const paused = await image();
  await page.waitForTimeout(220);
  assert.equal(await image(), paused, "pause holds the field still");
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
    for (
      let i = 0;
      i < 60 && new URLSearchParams(new URL(page.url()).hash.slice(1)).get(param) !== path;
      i++
    ) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(30);
    }
    assert.equal(
      new URLSearchParams(new URL(page.url()).hash.slice(1)).get(param),
      path,
      `wheel enters ${path}`,
    );
  }
  await wheelInto("src/", "folder", "src");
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
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
}
