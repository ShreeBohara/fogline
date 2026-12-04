# Living fog at 50,000 files

The production renderer drew a generated 50,000-file repository through two fresh local server sessions per browser on macOS arm64. Each motion sample lasts 1.5 seconds. The benchmark counts submitted map draws and measures the time between them. It also opens a rendered range, reloads the address and returns to the overview. The first table records the Evidence layer with reduced motion enabled. The second table records the same fixture with normal moving fog. The browser journey separately measures moving and paused fog by reading its actual pixels.

| Browser | Median bundle-to-paint (ms) | Pan (draws/s) | Alternating zoom (draws/s) | Continuous sweep (draws/s) | Largest median p95 (ms) | Worst single p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| [Chromium 159.0.8154.6](50000-chromium.json) | 137.1 | 60.0 | 60.0 | 59.3 | 18.2 | 18.4 |
| [Firefox 159.0](50000-firefox.json) | 252.5 | 117.8 | 115.5 | 90.0 | 31.0 | 49.0 |
| [Webkit 27.2](50000-webkit.json) | 468.5 | 60.0 | 59.7 | 58.9 | 19.0 | 19.0 |

The earlier table records the still-field baseline. These subsequent trials run the visible weather with its normal motion. The same 50,000-file input and camera gestures drove all three engines. Chromium used two sessions. Firefox and WebKit each used three sessions after the texture resolution and uniform-area painting changes.

| Moving fog | Median bundle-to-paint (ms) | Pan (draws/s) | Alternating zoom (draws/s) | Continuous sweep (draws/s) | Largest median p95 (ms) |
|---|---:|---:|---:|---:|---:|
| [Chromium](50000-moving-chromium.json) | 194.1 | 60.0 | 60.0 | 59.3 | 18.4 |
| [Firefox](50000-moving-firefox.json) | 258.0 | 117.1 | 114.6 | 100.7 | 19.0 |
| [Webkit](50000-moving-webkit.json) | 160.0 | 60.0 | 60.0 | 59.3 | 19.0 |

The existing gate requires at least 55 median draws/s and at most 33.4 ms median p95 for each operation. All three browsers cleared it. A separate two-run Firefox trial under substantially heavier host load missed it; median bundle-to-paint rose to 711.5 ms. [Busy-host sessions](50000-moving-firefox-busy.json)

Chromium used Canvas2D, with acceleration unverified. Firefox and WebKit reported hardware WebGL2. The earlier still-field Chromium and Firefox numbers cover the continuous camera fix. The still-field WebKit numbers also include the single-canvas composite. For the current build, run each browser sequentially:

```sh
pnpm --filter @fogline/viewer build
cargo build --release -p fogline
for engine in chromium firefox webkit; do
  node bench/e2e/run.mjs --bin target/release/fogline --synthetic-50000 \
    --engine "$engine" --runs 3 --artifacts "target/living-fog-$engine"
done
node packages/viewer/test/browser.mjs tests/contract/f2 target/living-fog-browser
```

Add `--reduced-motion` for the still-field comparison.
