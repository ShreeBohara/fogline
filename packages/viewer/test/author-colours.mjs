import assert from "node:assert/strict";

const count = 477; // Distinct recorded addresses in Django's pinned AUTHORS file.
export function manyAuthorsScenario(scenario) {
  const doc = JSON.parse(scenario.body["source/2.json"]);
  doc.ranges = Array.from({ length: count }, (_, i) => ({
    first: i + 1,
    last: i + 1,
    author: i + 1,
    commit: doc.head,
    class: "unsigned",
  }));
  doc.ranges.push(
    { first: count + 1, last: count + 1, author: 148, commit: doc.head, class: "unsigned" },
    { first: count + 2, last: 1203, author: 4, commit: doc.head, class: "unsigned" },
  );
  scenario.body["source/2.json"] = JSON.stringify(doc);
  return scenario;
}
export async function checkAuthorColours(page, open) {
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    await open("many-authors", "#file=src%2Freport.ts&colour=author&wrap=1");
    const lines = page.getByRole("region", { name: "Source lines" });
    const palette = new Map();
    for (let p = 0; p < 4; p++) {
      await lines
        .getByRole("button", { name: `Line ${p * 120 + 1}, Author ${p * 120 + 1}`, exact: true })
        .waitFor();
      for (const [author, colour] of await lines
        .locator(".code-row")
        .evaluateAll((rows) =>
          rows.map((row) => [
            Number(row.querySelector("button").getAttribute("aria-label").split("Author ")[1]),
            getComputedStyle(row).borderLeftColor,
          ]),
        )) {
        if (palette.has(author)) assert.equal(colour, palette.get(author));
        palette.set(author, colour);
      }
      if (p < 3) await page.getByRole("button", { name: "Next source page" }).click();
    }
    assert.equal(palette.size, count);
    assert.equal(
      new Set(palette.values()).size,
      count,
      `all ${count} ordinals have distinct computed ${colorScheme} colours`,
    );
  }
  await page.emulateMedia({ colorScheme: "light" });
}
