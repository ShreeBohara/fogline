import { readFile } from "node:fs/promises";

// The gallery and its local practice launcher must use the same benchmark revisions.
export async function repositories() {
  const rows = JSON.parse(await readFile(new URL("./repositories.json", import.meta.url), "utf8"));
  const corpus = await readFile(new URL("../corpus.toml", import.meta.url), "utf8");
  const pins = new Map(
    [...corpus.matchAll(/^(\w+) = "([0-9a-f]{40})"/gm)].map(([, slug, head]) => [slug, head]),
  );
  return rows.map((row) => ({ ...row, head: row.head ?? pins.get(row.slug) }));
}
