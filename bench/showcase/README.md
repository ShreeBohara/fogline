# Repository atlas gallery

Build a local static site with ten complete Fogline maps. Every card opens a pinned repository. Its fingerprint is a screenshot of the production evidence layer at the same viewport. Each map includes a downloadable 1200 × 630 social card and a README badge with its tracked file count.

## Build and explore

Use the repository’s pinned Node and Rust toolchains, pnpm, Git and Python 3. From the Fogline checkout, run

```sh
pnpm install --frozen-lockfile
pnpm --filter @fogline/viewer exec playwright install chromium
pnpm --filter @fogline/viewer run build
FOGLINE_REQUIRE_VIEWER=1 cargo build --release --locked -p fogline
node bench/showcase/build.mjs --fetch
python3 -m http.server 8040 --bind 127.0.0.1 --directory target/showcase
```

Visit [the local gallery](http://127.0.0.1:8040/). Each repository opens inside the gallery’s directory. Browser Back returns to the gallery. Open **Share assets** beneath a map to download its social card or badge or visit its pinned GitHub tree.

The builder reuses exact, full-history checkouts from `bench/repos`. With `--fetch`, missing inputs are fetched by commit into bare repositories under `target/showcase-repositories`. After that first build, drop `--fetch` to build offline. Use `--out target/another-gallery` for a second build. The completed output is self-contained and the builder requires a new destination. The checked-in inputs are the [gallery selection](repositories.json) and the [four shared benchmark revisions](../corpus.toml).

The build invokes `fogline export` with its source-free defaults. It checks each output bundle against an explicit list of permitted metadata files. The gallery contains paths, symbols, history and ownership counts. Opening a file shows that source was omitted. The build reads Git objects directly and never installs or runs a scanned project.

## Practice in your browser

Expand **Practice with a project test** on the gallery home page. From a Fogline checkout with the embedded viewer built, prepare the [pinned benchmark repositories](../README.md) and run `target/release/fogline drill-setup` once with Docker running. The gallery builder's existing full-history snapshots also work.

| Run from the Fogline checkout | Exercise |
| --- | --- |
| `node bench/showcase/practice.mjs django` | Type the ANSI sequence Django's `colorize` test expects when it is passed a keyword it ignores. |
| `node bench/showcase/practice.mjs codebaseqa` | Order the statements of CodebaseQA's `parse_github_url` so that its tests pass. |
| `node bench/showcase/practice.mjs codegraph` | Repair the extra search term that `segmentLookupVariants` once generated for “services”. |

Each command opens the exact source line in your default browser. Choose **Practice this function** to run the selected project test. The helper reads the pin and declaration from the local map and leaves Fogline running until Ctrl-C. Use `--no-browser` to print the source URL and open it yourself. For checkouts elsewhere, set `FOGLINE_DRILL_CORPUS` to the directory containing the named repositories. Set `FOGLINE_BIN` to use a different Fogline binary. The static gallery only displays the commands.

## Sharing

To prepare files for a static web host, add its base URL to the build. For example, `--site-url https://example.org/atlas/` writes absolute Open Graph image and canonical page URLs into each map. This option only writes metadata. Hosting, publication and network access during browsing are optional. The setup guide and upstream snapshot links open GitHub when selected. [Open Graph image and page metadata](https://ogp.me/)

If the gallery is served at that example address, a README can embed Django’s badge with

```markdown
[![Django’s Fogline atlas](https://example.org/atlas/maps/django/badge.svg)](https://example.org/atlas/maps/django/)
```

## Verify the output

```sh
pnpm --filter @fogline/viewer exec playwright install chromium firefox webkit
node --test bench/showcase/output.test.mjs
node bench/showcase/verify.mjs target/showcase --screenshots notes/codex/map-progress
```

With the pinned practice corpus and grader installed, run the Chromium journey for each example:

```sh
node bench/showcase/verify-practice.mjs target/showcase django
node bench/showcase/verify-practice.mjs target/showcase codebaseqa
node bench/showcase/verify-practice.mjs target/showcase codegraph
```

Until 2026-12-19 the ordering example was Graphify's `write_json_atomic`. Under the new exercise rules no run of four statements in it can be reordered, so CodebaseQA's URL parser replaced it. On 2026-12-19 the three checks above passed in Chromium, Django's with a typed answer that its project test passed. The December 3 Chromium run reached all three pinned functions with zero grading requests before the learner's click. Each click issued exactly one exercise of the advertised type. Django's journey also submitted the expected answer from its upstream test and received a passing grade. All three used temporary practice histories.

On the ten pins, the manifests contain 11,494 tracked files. In Chromium, Firefox and WebKit, the check navigates through the gallery with the keyboard, opens all ten maps and reaches the omitted-source state after selecting a file in each. It checks 320 px and 390 px layouts with sharing controls expanded, blocks off-site and source requests, and verifies ten distinct fingerprints, sized PNGs and badges against the file counts in their manifests. The output tests exercise symlinked inputs, linked-worktree metadata and concurrent generators. The gallery is a selected set of examples. It makes no estimate about open-source repositories in general.
