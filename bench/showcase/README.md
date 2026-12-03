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

## Sharing

To prepare files for a static web host, add its base URL to the build. For example, `--site-url https://example.org/atlas/` writes absolute Open Graph image and canonical page URLs into each map. This option only writes metadata. Hosting, publication and network access during browsing are optional. Only the explicit upstream snapshot links leave the gallery. [Open Graph image and page metadata](https://ogp.me/)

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

On the ten pins, the manifests contain 11,494 tracked files. In Chromium, Firefox and WebKit, the check navigates through the gallery with the keyboard, opens all ten maps and reaches the omitted-source state after selecting a file in each. It checks 320 px and 390 px layouts with sharing controls expanded, blocks off-site and source requests, and verifies ten distinct fingerprints, sized PNGs and badges against the file counts in their manifests. The output tests exercise symlinked inputs, linked-worktree metadata and concurrent generators. The gallery is a selected set of examples. It makes no estimate about open-source repositories in general.
