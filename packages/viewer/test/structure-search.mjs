import assert from "node:assert/strict";

const file = "framework/routing/handlers/route.py";
const filter = "tests/test_c";
const selected = "tests/test_codec_policy.py";
const another = "tests/test_schema_format.py";

// The real codegraph index has 827 incoming files. Use the dense atlas' existing
// source-free paths and nonzero map areas, with 827 importers of a single file.
export function manyImportsScenario(scenario) {
  const { body } = scenario;
  const files = JSON.parse(body["files.json"]);
  const manifest = JSON.parse(body["manifest.json"]);
  manifest.options.structure = true;
  body["manifest.json"] = JSON.stringify(manifest);
  const target = files.path.indexOf(file);
  const ids = files.path
    .map((path, i) => (path.startsWith("tests/") ? i : null))
    .filter((i) => i !== null)
    .slice(0, 827);
  assert(ids.includes(files.path.indexOf(another)));
  body["structure.json"] = JSON.stringify({
    head: manifest.repo.head.sha,
    files: [
      {
        id: target,
        partial: false,
        symbols: ids
          .slice(0, 90)
          .map((_, i) => ({ name: `route_${i}`, kind: "function", start: 1, end: 1 })),
        imports: ids.map((id) => ({ line: 1, targets: [id] })),
      },
      ...ids.map((id) => ({
        id,
        partial: false,
        symbols: [],
        imports: [{ line: 1, targets: [target] }],
      })),
    ],
  });
  return scenario;
}

export async function checkStructureSearch({ page, open, desktop, fitsViewport }) {
  await page.setViewportSize({ width: 390, height: 844 });
  const outline = page.getByRole("region", { name: "File structure" });
  const input = outline.getByRole("searchbox", { name: "Filter importing paths" });
  const reader = page.getByRole("complementary", { name: "File details" });
  const params = () => new URLSearchParams(new URL(page.url()).hash.slice(1));
  const row = outline.getByRole("button", { name: selected, exact: true });
  const pin = outline.getByRole("button", { name: `Show ${selected} on map`, exact: true });
  const bar = page.getByRole("region", { name: "Import connection", exact: true });
  await open(
    "many-imports",
    `?dense#${new URLSearchParams({ file, panel: "structure", outline: "incoming" })}`,
    false,
  );
  await input.fill("missing/edge");
  assert.equal(await outline.getByRole("status").textContent(), "0 of 827");
  assert.equal(await outline.locator(".outline-result").count(), 0);
  await input.fill(filter);
  assert.match(await outline.getByRole("status").textContent(), /^144 of 827$/);
  await outline.getByRole("button", { name: "Next" }).click();
  await row.scrollIntoViewIfNeeded();
  await row.focus();
  const listUrl = page.url();
  const offset = await outline.locator(".reader-body").evaluate((el) => el.scrollTop);
  assert(offset > 0 && Number(params().get("outlineRow")) > 1);
  assert.equal(params().get("outlinePage"), "1");
  await row.press("Enter");
  await reader.getByRole("heading", { name: selected.split("/").at(-1), exact: true }).waitFor();
  await page.goBack();
  async function restored() {
    await page.waitForFunction((path) => document.activeElement?.textContent === path, selected);
    assert.equal(await input.inputValue(), filter);
    assert.equal(page.url(), listUrl);
    assert.equal(
      await row.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const view = el.closest(".reader-body").getBoundingClientRect();
        return box.top >= view.top - 1 && box.bottom <= view.bottom + 1;
      }),
      true,
    );
  }
  await restored();
  assert(
    Math.abs((await outline.locator(".reader-body").evaluate((el) => el.scrollTop)) - offset) < 2,
  );
  await page.reload();
  await restored();
  await open("many-imports", new URL(listUrl).search + new URL(listUrl).hash, false);
  await restored();
  await pin.click();
  const mapUrl = page.url();
  const picker = bar.getByRole("button", { name: "Choose importing file" });
  await picker.waitFor();
  assert.equal(
    await bar.getByRole("option").count(),
    0,
    "large connections have no 827-option select",
  );
  const endpoints = async (other) => {
    await bar.getByRole("button", { name: "Full paths" }).click();
    assert.deepEqual(await bar.locator("dd").allTextContents(), [other, file]);
    await bar.getByRole("button", { name: "Full paths" }).click();
    await page.waitForFunction(
      (names) =>
        names.every((name) => window.atlasLabels.some((label) => label.text.includes(name))),
      [other.split("/").at(-1), file.split("/").at(-1)],
    );
  };
  await endpoints(selected);
  await picker.click();
  const dialog = page.getByRole("dialog", { name: "Choose among importing files" });
  const choose = dialog.getByRole("combobox", { name: "Search importing files" });
  assert.equal(await choose.inputValue(), filter);
  await choose.fill("docs/guides");
  assert.equal(await dialog.getByRole("option").count(), 0, "unrelated files cannot be selected");
  await choose.fill(another);
  await choose.press("Enter");
  await endpoints(another);
  await page.goBack();
  assert.equal(page.url(), mapUrl);
  await bar.getByRole("button", { name: "← Structure" }).click();
  await restored();
  await outline.getByRole("button", { name: /^Imports / }).click();
  await outline.getByRole("searchbox", { name: "Filter imported paths" }).fill(another);
  assert.equal(await outline.getByRole("status").textContent(), "1 of 827");
  await outline.getByRole("button", { name: /^Symbols / }).click();
  await outline.getByRole("searchbox", { name: "Filter symbol names" }).fill("route_89");
  assert.equal(await outline.getByRole("status").textContent(), "1 of 90");
  await fitsViewport(page);
  await page.setViewportSize(desktop);
}
