# Renderer comparison

The three adapters consume the same file columns, D3 treemap, labels, camera and color snapshots. A combines MapLibre GL JS with a deck.gl overlay. B uses deck.gl’s orthographic view and collision-filtered text. C draws instanced WebGL2 rectangles and shapes labels with Canvas 2D. These comparison dependencies belong to the private spike workspace. Vite builds local assets and Playwright drives the selected browser. No glyph or tile service is required.

From the repository root, choose a new result directory for each run. The parent must already exist.

```sh
pnpm install --frozen-lockfile
pnpm --filter @fogline/renderer-spike exec playwright install firefox chromium
cargo xtask synth --files 50000 --seed 42 --out /tmp/fogline-50k
pnpm --filter @fogline/renderer-spike measure --bundle /tmp/fogline-50k --out /tmp/fogline-C-50k --candidate C --cpu 1 --browser chrome --headed
```

Repeat with A and B, then each at `--cpu 4` in installed Chrome. Use `--browser chromium` for the Playwright build. For visual checks, add `--smoke` and repeat with 5,000 and 200,000 files, then with Firefox at 50,000. For installed Safari run `measure --bundle /tmp/fogline-50k --candidate C --manual`, open the printed loopback URL, press + for detail and 0 for fit. The query parameter selects another candidate. A real engine bundle from `fogline scan --out` works in place of a synthetic one.

The timer starts when the file bytes have arrived, before decoding and layout. Camera and scrub samples count draws of new states, so coalesced updates count once. Recolor includes waiting for the next frame and the adapter to finish. The first-frame measurement excludes loading the renderer’s JavaScript. The download column sums gzipped scripts actually requested from the server, including workers. It measures the spike and its shared layout. The shipping viewer has its own embedded-binary benchmark.

The [measurements and screenshots](results/2026-11-30/) include the full 50k camera, layer-switch and scrub samples, overview and district views, and separate smoke observations. The seed produces 48,858 eligible files at 50k. One positive-area file rounds to a zero-width or zero-height rectangle with this padded layout, so the spike draws 48,857 rectangles. [ADR-0003](../../../docs/adr/0003-map-renderer.md) records the recommendation.

The [historical Django comparison](results/2026-11-30/django.json) used a bundle produced by the November 30 Phase 1 candidate. It records the pinned Django revision and bundle checksum. The spike ran the full script in headed Chrome at both CPU settings, drawing 4,912 of 7,102 rows with each adapter and reporting no browser errors.
