# Map design trial

Atlas, Orbit and Sections offer the same exploration task on four pinned repositories. Atlas nests directories in rectangles. Orbit uses rings that grow outward with path depth. Sections aligns each path depth in its own column. The trial retains the layouts and proxy score the reviewers used. [Decision and review findings](../../docs/adr/0007-map-visual-direction.md)

## Run locally

Use Python 3.11 or later and the four full-history checkouts under `bench/repos`, with HEAD at the revisions in the [benchmark setup](../README.md). From the project root, install the workspace dependencies and build the scanner.

```sh
pnpm install --frozen-lockfile
cargo build --locked --release -p fogline
python3 bench/design-trial/trial.py prepare
python3 bench/design-trial/trial.py serve
```

Open [Atlas](http://127.0.0.1:4797/?design=atlas&repo=codegraph), [Orbit](http://127.0.0.1:4797/?design=orbit&repo=codegraph) or [Sections](http://127.0.0.1:4797/?design=sections&repo=codegraph). The server binds to loopback. Supply `serve --port PORT` to choose another port, then use that port in the browser and the check below. The trial loads the renderer spike’s installed D3 hierarchy library.

## Compare the views

1. In codegraph, enter a folder on the map. Inspect a file, read its code, then go back. Which folder and file names were legible before you entered them?
2. Choose a file from **Look here first**. Explain why the map suggests it. Switch to **Line origins** and compare the two legends.
3. Press **/**, type `readme`, and press Enter. Open the resulting URL in a new tab. Follow the breadcrumbs back to the map.
4. Switch to Django, Graphify and CodebaseQA. Try the same tasks in each design, then compare the space given to directories, the handling of short paths and the labels you could read.

The browser check opens each of the three designs on each of the four repositories. It saves overview screenshots in `target/design-trial/screenshots` and exercises folder navigation, ranked files, local source, keyboard search and permalink reload.

```sh
pnpm --filter @fogline/viewer exec playwright install chromium
node bench/design-trial/check.mjs --port 4797
```

## Data and scoring

Preparation verifies each scanned commit against `bench/corpus.toml` and writes only paths, counts, timestamps and the revision ID to `target/design-trial/data`. Binary, generated, vendored and symlink entries are omitted. The original comparison also excluded generated parser tables in language grammar directories. Each visible file contributes the same area weight.

The prototype’s evidence signal is the unsigned fraction of surviving lines multiplied by a two-year decay half-life, measured from the last change to that file to the latest file change in the snapshot. Directories use line-weighted means. The suggested files rank by `(1 − signal) × ln(1 + commits)`. Unsigned lines can contain agent work. This score measures an indirect signal. Fogline’s [production evidence model](../../docs/evidence-model.md) uses a separate calculation.

Opening a file asks the loopback server to read its tracked blob at the pinned commit. It returns up to 180 lines from text blobs up to 2 MiB. Source stays outside the generated datasets and screenshots.
