// Build from full-history Git objects. Never check out or execute the scanned projects.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { guardOutput, publish } from "./output.mjs";
import { render } from "./render.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const { values } = parseArgs({
  options: { fetch: { type: "boolean" }, out: { type: "string" }, "site-url": { type: "string" } },
});
const output = resolve(values.out ?? join(root, "target/showcase"));
const cache = join(root, "target/showcase-repositories");
const binary = resolve(process.env.FOGLINE_BIN ?? join(root, "target/release/fogline"));
const site = values["site-url"] ? new URL(values["site-url"]) : null;
if (
  site &&
  (!["http:", "https:"].includes(site.protocol) ||
    site.username ||
    site.password ||
    site.search ||
    site.hash ||
    !site.pathname.endsWith("/"))
)
  throw Error(
    "--site-url expects an HTTP(S) base ending in / without credentials, query or fragment",
  );
if (existsSync(output)) throw Error(`Choose a new output directory. Already exists: ${output}`);
if (!existsSync(binary))
  throw Error(
    "Build the release binary with the embedded viewer first. See bench/showcase/README.md.",
  );
const repositories = JSON.parse(await readFile(join(here, "repositories.json"), "utf8"));
const pins = await readFile(join(root, "bench/corpus.toml"), "utf8");
const corpus = new Map(
  [...pins.matchAll(/^(\w+) = "([0-9a-f]{40})"/gm)].map(([, slug, head]) => [slug, head]),
);
const git = (args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
await guardOutput(
  output,
  cache,
  repositories.flatMap((repo) => [join(root, "bench/repos", repo.slug), join(cache, repo.slug)]),
);
await mkdir(dirname(output), { recursive: true });
const staging = await mkdtemp(join(dirname(output), `.${basename(output)}-`));
try {
  for (const repo of repositories) {
    repo.head ??= corpus.get(repo.slug);
    assert.match(repo.head, /^[0-9a-f]{40}$/);
    let checkout = join(root, "bench/repos", repo.slug);
    if (!existsSync(checkout)) {
      checkout = join(cache, repo.slug);
      if (!existsSync(checkout)) {
        if (!values.fetch)
          throw Error(
            `Missing pinned objects for ${repo.name}. Pass --fetch or populate bench/repos/${repo.slug}.`,
          );
        await mkdir(cache, { recursive: true });
        const temp = await mkdtemp(join(cache, `.${repo.slug}-`));
        try {
          git(["init", "--bare", "--quiet", temp]);
          git([
            "-C",
            temp,
            "fetch",
            "--quiet",
            "--no-tags",
            `https://github.com/${repo.upstream}.git`,
            repo.head,
          ]);
          git(["-C", temp, "update-ref", "--no-deref", "HEAD", repo.head]);
          try {
            await rename(temp, checkout);
          } catch (error) {
            // Another build can finish fetching this pin first. The revision
            // and complete-history checks below validate the shared winner.
            if (!existsSync(checkout) || !["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code))
              throw error;
          }
        } finally {
          await rm(temp, { force: true, recursive: true });
        }
      }
    }
    assert.equal(git(["-C", checkout, "rev-parse", "HEAD"]), repo.head, `Wrong pin in ${checkout}`);
    assert.equal(
      git(["-C", checkout, "rev-parse", "--is-shallow-repository"]),
      "false",
      `Missing history in ${checkout}`,
    );
    const dest = join(staging, "maps", repo.slug);
    await mkdir(dirname(dest), { recursive: true });
    execFileSync(binary, ["export", checkout, "--out", dest], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const bundle = join(dest, "bundle");
    // Keep this an allowlist. A new sidecar needs an explicit review before sharing.
    assert.deepEqual((await readdir(bundle)).sort(), [
      "files.json",
      "manifest.json",
      "run.json",
      "structure.json",
      "timeline.json",
    ]);
    const manifest = JSON.parse(await readFile(join(bundle, "manifest.json"), "utf8"));
    assert.equal(manifest.repo.head.sha, repo.head);
    assert.equal(manifest.repo.shallow, false);
    assert.equal(manifest.options.source, undefined);
    assert.equal(manifest.options.history, "all");
    repo.files = manifest.totals.files;
    console.log(`${repo.name}: ${repo.files} files at ${repo.head.slice(0, 8)}`);
  }
  await render(staging, repositories, site);
  await publish(staging, output);
  console.log(`Gallery written to ${output}`);
} finally {
  await rm(staging, { recursive: true, force: true });
}
