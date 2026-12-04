import assert from "node:assert/strict";

const portraitAndLandscape = [
  { width: 320, height: 568 },
  { width: 375, height: 580 },
  { width: 390, height: 844 },
  { width: 568, height: 320 },
  { width: 844, height: 390 },
];

async function target(control) {
  const info = await control.evaluate((el) => {
    const r = el.getBoundingClientRect(),
      inset = 5;
    const hit = [
      [r.left + inset, r.top + inset],
      [r.right - inset, r.top + inset],
      [r.left + inset, r.bottom - inset],
      [r.right - inset, r.bottom - inset],
    ].every(([x, y]) => el.contains(document.elementFromPoint(x, y)));
    return {
      label: el.getAttribute("aria-label") || el.textContent.trim(),
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      hit,
    };
  });
  assert(
    info.width >= 44 && info.height >= 44 && info.hit,
    `Undersized, clipped or overlapping touch target: ${JSON.stringify(info)}`,
  );
}

// Tap near the edge as well as measuring the box: the small visible glyphs
// should activate across the entire hit area, including on native WebKit.
export async function checkTouchTargets({ page, open, desktop, fitsViewport }) {
  const button = (name) => page.getByRole("button", { name, exact: true });
  for (const size of portraitAndLandscape) {
    await page.setViewportSize(size);
    await open("atlas", "#month=2026-02");
    for (const control of [
      button("Search repository"),
      button("About this data"),
      button("Map"),
      button("Files"),
      button(size.width <= 620 ? "Start here" : "Guide"),
      page.getByRole("combobox", { name: "Map layer" }),
      button("Play history"),
      page.getByRole("combobox", { name: "Choose history month" }),
    ])
      await target(control);
    const map = await page.locator(".map-stage").boundingBox();
    assert(
      map.height >= size.height * 0.42,
      `navigation leaves ${map.height}px of map at ${size.width}×${size.height}`,
    );
    await button("Search repository").tap({ position: { x: 5, y: 5 } });
    const search = page.getByRole("dialog", { name: "Search the repository" });
    await search.waitFor();
    await target(search.getByRole("button", { name: "Close search" }));
    await search.getByRole("button", { name: "Close search" }).tap();
    await button("About this data").tap({ position: { x: 5, y: 5 } });
    const about = page.getByRole("dialog", { name: "About this data" });
    await about.getByRole("button", { name: "Close" }).tap();
    await button("Files").tap();
    const table = page.getByRole("region", { name: "File metrics table" });
    await table.waitFor();
    await button("Map").tap();
    await open("atlas", "#file=src%2Flabel.ts&month=2026-02");
    const lines = page.getByRole("region", { name: "Source lines" });
    await lines.waitFor();
    const reader = page.getByRole("complementary", { name: "File details" });
    for (const name of ["Close file details", "Source", "Structure", "Evidence", "Copy link"])
      await target(reader.getByRole("button", { name, exact: true }));
    if (size.width === 320) {
      const selectedLine = lines.getByRole("button", { name: /^Line 2,/ });
      await selectedLine.tap();
      const address = page.url();
      const copy = reader.getByRole("button", { name: "Copy link", exact: true });
      if (page.context().browser().browserType().name() === "chromium") {
        await copy.tap();
        assert.equal(await page.evaluate(() => navigator.clipboard.readText()), address);
      }
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async () => {
              throw Error("Clipboard denied");
            },
          },
        });
      });
      await reader.getByRole("button", { name: /^(Copy link|Link copied)$/ }).tap();
      const fallback = reader.getByRole("textbox", { name: "Copy this address" });
      assert.equal(await fallback.inputValue(), address);
      assert(
        await fallback.evaluate(
          (el) =>
            el === document.activeElement &&
            el.selectionEnd - el.selectionStart === el.value.length,
        ),
      );
      await open("atlas", "#file=src%2Flabel.ts&month=2026-02&line=2");
      await lines.waitFor();
    }
    const sourceHeight = (await lines.boundingBox()).height;
    if (size.height <= 700) {
      assert(sourceHeight >= size.height * 0.4, "short screens keep space for historical source");
      assert.equal(
        await button("Play history").isVisible(),
        false,
        "covered history is outside the focus order",
      );
      const closeReader = reader.getByRole("button", { name: "Close file details" });
      await closeReader.focus();
      await page.keyboard.press("/");
      await page.getByRole("dialog", { name: "Search the repository" }).waitFor();
      await page.keyboard.press("Escape");
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-label") === "Close file details",
      );
    } else {
      assert(sourceHeight >= 48, "two physical source lines fit in the reader");
    }
    await button("Close file details").tap();
    await fitsViewport(page);
  }
  if (page.context().browser().browserType().name() === "chromium") {
    await page.setViewportSize({ width: 390, height: 844 });
    await open("atlas");
    const box = await page.locator(".map-interaction").boundingBox();
    const point = {
      x: Math.floor(box.x + box.width * 0.47),
      y: Math.floor(box.y + box.height * 0.6),
    };
    const session = await page.context().newCDPSession(page);
    const touch = (type, points) =>
      session.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    const start = page.url();
    const tip = page.getByRole("tooltip");
    try {
      await touch("touchStart", [point]);
      await tip.waitFor();
      const target = await tip.locator("strong").textContent();
      await touch("touchEnd", []);
      assert.equal(page.url(), start, "releasing a touch preview keeps the current view");
      await tip.waitFor();
      await page.touchscreen.tap(point.x, point.y);
      await page.waitForURL((url) => url.href !== start);
      const hash = new URLSearchParams(new URL(page.url()).hash.slice(1));
      assert.equal(hash.get("file") ?? hash.get("folder"), target.replace(/\/$/u, ""));
    } finally {
      await session.detach();
    }
  }
  await page.setViewportSize(desktop);
}
