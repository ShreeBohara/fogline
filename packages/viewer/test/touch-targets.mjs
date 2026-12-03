import assert from "node:assert/strict";

const portraitAndLandscape = [
  { width: 320, height: 568 },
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
      `navigation leaves too little map at ${size.width}×${size.height}`,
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
    await open("atlas", "#file=src%2Flabel.ts");
    const lines = page.getByRole("region", { name: "Source lines" });
    await lines.waitFor();
    const reader = page.getByRole("complementary", { name: "File details" });
    for (const name of ["Close file details", "Source", "Structure", "Evidence"])
      await target(reader.getByRole("button", { name, exact: true }));
    const sourceHeight = (await lines.boundingBox()).height;
    if (size.width > size.height) {
      assert(sourceHeight >= size.height * 0.5, "landscape reading gets at least half the screen");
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
  await page.setViewportSize(desktop);
}
