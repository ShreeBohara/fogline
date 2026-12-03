import assert from "node:assert/strict";

export const longImporter =
  "src/absentMemberCallsInComponentsWithPrivateDeclarationsAndNestedMemberAccess.test.ts";

export async function checkConnectionPaths({ page, open, desktop, fitsViewport }) {
  for (const [width, height, incoming] of [
    [320, 568, true],
    [390, 844, true],
    [568, 320, false],
    [844, 390, false],
  ]) {
    const file = incoming ? "src/units.ts" : longImporter;
    const other = incoming ? longImporter : "src/units.ts";
    await page.setViewportSize({ width, height });
    await open(
      "long-connection",
      `#${new URLSearchParams({ file, panel: "structure", outline: incoming ? "incoming" : "imports", connection: other })}`,
    );
    const bar = page.getByRole("region", { name: "Import connection", exact: true });
    const picker = bar.getByRole("combobox", {
      name: incoming ? "Importing file" : "Imported file",
    });
    assert.equal(await picker.inputValue(), other);
    const toggle = bar.getByRole("button", { name: "Full paths" });
    const original = page.url();
    await toggle.tap();
    const readout = bar.getByRole("region", { name: "Full connection paths" });
    assert.deepEqual(await readout.locator("dt").allTextContents(), [
      "Importing file",
      "Imported file",
    ]);
    assert.deepEqual(await readout.locator("dd").allTextContents(), [longImporter, "src/units.ts"]);
    const geometry = await readout.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const paths = [...el.querySelectorAll("dd")].map((p) => p.getBoundingClientRect());
      const map = document.querySelector(".map-interaction").getBoundingClientRect();
      const key = document.querySelector(".connection-key").getBoundingClientRect();
      const nav = document.elementFromPoint(key.left + key.width / 2, key.top + key.height / 2);
      return {
        readable: paths.every(
          (p) =>
            p.left >= box.left &&
            p.right <= box.right + 1 &&
            p.top >= box.top - 1 &&
            p.bottom <= box.bottom + 1,
        ),
        fits: el.scrollWidth <= el.clientWidth + 1,
        mapHeight: map.height,
        legend: nav?.closest(".map-controls") !== null && nav !== null,
        wrapped: paths[0].height > 24,
      };
    });
    assert(
      geometry.readable && geometry.fits,
      `complete paths fit at ${width} × ${height}: ${JSON.stringify(geometry)}`,
    );
    if (width <= 390) assert(geometry.wrapped, "phone wraps the long path");
    assert(
      geometry.mapHeight > 24 && geometry.legend,
      `map and legend remain usable at ${width} × ${height}: ${JSON.stringify(geometry)}`,
    );
    await fitsViewport(page);
    await toggle.press("Escape");
    assert.equal(await readout.count(), 0);
    assert.equal(await picker.inputValue(), other);
    assert.equal(
      page.url(),
      original,
      "inspecting the two paths preserves the selected connection",
    );
  }
  await page.setViewportSize(desktop);
}
