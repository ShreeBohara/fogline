import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const importer = "src/label.ts";
const empty = "src/units.ts";
const generated = "notes/almost-an-address.txt";

export function endpointScenario(scenario) {
  const { body } = scenario;
  const files = JSON.parse(body["files.json"]);
  const manifest = JSON.parse(body["manifest.json"]);
  manifest.totals.lines -= files.lines[1];
  files.lines[1] = 0;
  files.bytes[1] = 0;
  files.flags[2] = 2;
  assert.equal(files.path[2], generated);
  const structure = JSON.parse(body["structure.json"]);
  structure.files[0].imports[0].targets = [1, 2];
  structure.files[1].symbols = [];
  structure.files.push({
    id: 2,
    partial: false,
    symbols: [],
    imports: [{ line: 1, targets: [1] }],
  });
  body["structure.json"] = JSON.stringify(structure);
  const source = JSON.parse(body["source/1.json"]);
  body["source/1.json"] = JSON.stringify({ ...source, text: "", ranges: [] });
  body["files.json"] = JSON.stringify(files);
  manifest.files.sha256 = createHash("sha256").update(body["files.json"]).digest("hex");
  body["manifest.json"] = JSON.stringify(manifest);
  return scenario;
}

export async function checkConnectionEndpoints({ page, open, desktop, fitsViewport }) {
  await page.setViewportSize({ width: 320, height: 568 });
  // ?dense enables the existing probe for labels actually painted on the canvas.
  const state = { file: importer, view: "files", panel: "structure", outline: "imports" };
  const url = (options) => `?dense#${new URLSearchParams({ ...state, ...options })}`;
  await open("endpoint-connection", url({}), false);
  const show = page.getByRole("button", { name: "Show on map" });
  await show.click();
  const bar = page.getByRole("region", { name: "Import connection", exact: true });
  const status = bar.getByRole("status");
  const selected = bar.getByRole("combobox", { name: "Imported file" });
  const mapButton = page.getByRole("button", { name: "Map", exact: true });
  const filesButton = page.getByRole("button", { name: "Files", exact: true });
  const painted = (text) =>
    page.waitForFunction((s) => window.atlasLabels.some((l) => l.text === s), text);

  assert.equal(await selected.inputValue(), empty);
  assert((await selected.boundingBox()).height >= 44, "the phone destination picker is tappable");
  await status.filter({ hasText: "Imported file: 0 lines" }).waitFor();
  assert.equal(await mapButton.getAttribute("aria-pressed"), "true");
  assert.equal(await filesButton.getAttribute("aria-pressed"), "false");
  await painted("No area · units.ts");
  await painted("label.ts");
  const label = await page.evaluate(() =>
    window.atlasLabels.find((l) => l.text === "No area · units.ts"),
  );
  const canvas = page.locator(".map-interaction");
  const before = page.url();
  await canvas.tap({ position: { x: label.x + 3, y: label.y - 3 } });
  assert.equal(page.url(), before, "the off-map label does not open an underlying file");
  await bar.getByRole("button", { name: "Full paths" }).tap();
  assert.deepEqual(await bar.locator("dd").allTextContents(), [importer, empty]);
  await bar.getByRole("button", { name: "Choose imported file" }).tap();
  const picker = page.getByRole("combobox", { name: "Search imported files" });
  await picker.fill("almost-an-address");
  await picker.press("Enter");
  await page.waitForFunction(
    (path) => document.querySelector(".connection-paths dd:last-child")?.textContent === path,
    generated,
  );
  await bar.getByRole("button", { name: "Full paths" }).tap();
  await status.filter({ hasText: "Hidden by the generated/vendor filter" }).waitFor();
  await painted("No area · almost-an-address.txt");
  await page.goBack();
  await painted("No area · units.ts");
  await page.goBack();
  await show.waitFor();
  await page.getByRole("button", { name: "Close file details" }).tap();
  assert.equal(await filesButton.getAttribute("aria-pressed"), "true");
  await fitsViewport(page);

  await open(
    "endpoint-connection",
    url({ connection: generated, generated: "1", connectionCamera: "100,-40,-40" }),
  );
  await painted("Outside view · label.ts");
  assert.equal(await status.count(), 0, "a panned endpoint retains its real area");
  await page.getByRole("button", { name: "Fit", exact: true }).tap();
  await page.waitForFunction(() => !document.querySelector(".map-interaction")?.ariaDescription);
  assert.equal(await selected.inputValue(), generated);
  await open(
    "endpoint-connection",
    url({ file: empty, outline: "incoming", connection: importer }),
  );
  await status.filter({ hasText: "Imported file: 0 lines" }).waitFor();
  await painted("No area · units.ts");
  await bar.getByRole("combobox", { name: "Importing file" }).selectOption(generated);
  await status
    .filter({ hasText: "Importing file: Hidden by the generated/vendor filter" })
    .waitFor();
  await painted("No area · almost-an-address.txt");
  await painted("No area · units.ts");
  await page.setViewportSize(desktop);
}
