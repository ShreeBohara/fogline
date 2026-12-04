# Living fog at 50,000 files

The production renderer drew a generated 50,000-file repository on macOS arm64. The reduced-motion measurements used two fresh local server sessions per browser. The moving-fog measurements used three. Each motion sample lasts 1.5 seconds. The benchmark counts submitted map draws and measures the time between them. It also opens a rendered range, reloads the address and returns to the overview. The first table records the Evidence layer with reduced motion enabled. The second table records the same fixture with normal moving fog. The browser journey separately measures moving and paused fog by reading its actual pixels.

| Browser | Median bundle-to-paint (ms) | Pan (draws/s) | Alternating zoom (draws/s) | Continuous sweep (draws/s) | Largest median p95 (ms) | Worst single p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| [Chromium 159.0.8154.6](50000-chromium.json) | 137.1 | 60.0 | 60.0 | 59.3 | 18.2 | 18.4 |
| [Firefox 159.0](50000-firefox.json) | 252.5 | 117.8 | 115.5 | 90.0 | 31.0 | 49.0 |
| [Webkit 27.2](50000-webkit.json) | 468.5 | 60.0 | 59.7 | 58.9 | 19.0 | 19.0 |

## Visible motion

The final JavaScript and CSS assets were `index-CprMlyH4.js` and `index-BgM_M9QB.css`. All three engines used the same release executable (SHA-256 `77bad62aff6075efd11e64514cd915dd4a29e4736059e3d1543ef1a8ef652cf8`). Each engine ran three fresh server/browser sessions. Before each camera test, the runner holds the camera still and checks 2,560 sampled pixels of the visible fog. A trial fails if fewer than 16 pixels change within three seconds. This caught a WebKit pattern-transform issue that draw counts alone could miss.

| Moving fog | Median bundle-to-paint (ms) | Pan (draws/s) | Alternating zoom (draws/s) | Continuous sweep (draws/s) | Largest median p95 (ms) | Stationary-camera pixels changed |
|---|---:|---:|---:|---:|---:|---:|
| [Chromium 159.0.8154.6](50000-moving-chromium.json) | 119.4 | 60.0 | 60.0 | 59.3 | 17.6 | 338–412 |
| [Firefox 159.0](50000-moving-firefox.json) | 250.0 | 119.0 | 106.5 | 106.0 | 17.0 | 526–1,195 |
| [WebKit 27.2](50000-moving-webkit.json) | 285.0 | 60.0 | 60.0 | 58.7 | 18.0 | 566–917 |

Each trial launches a fresh CLI process on a generated repository. Server-ready time starts at process launch and ends when the CLI reports its listening address. Browser-ready time starts at that same launch and ends at the viewer’s ready event. Bundle-to-paint starts when the required JSON responses finish. The local scan is included in the first two intervals.

| Browser | Server ready (s) | Browser ready (s) | Bundle to first paint (ms) |
|---|---:|---:|---:|
| Chromium 159.0.8154.6 | 4.76 | 5.00 | 119.4 |
| Firefox 159.0 | 9.32 | 9.62 | 250.0 |
| WebKit 27.2 | 12.38 | 13.39 | 285.0 |

Every reported engine cleared the existing gate of 55 median draws/s and at most 33.4 ms median p95 per operation. Each also cleared the 500 ms median first-paint gate. Chromium used Canvas2D with acceleration unverified. Firefox and WebKit reported hardware WebGL2.

A separate Firefox run overlapped the Docker Desktop failure and restart. Two of the three zoom sweeps took 45 ms or longer at p95, missing the frame-time gate. The table above includes the repeat on the same binary after Docker recovered. [Concurrent restart measurements](50000-moving-firefox-restart.json)

Five earlier builds each passed the stationary-camera fog check in all nine completed sessions. On one earlier build, all three Firefox camera operations passed while median first paint reached 526 ms. Concurrent CI and offline exercise runs also produced a 608 ms Firefox median paint in an earlier trial. One Chromium run needed a fresh start while disk space was low. [Earlier release measurements](earlier-moving/) · [Concurrent Firefox sessions](50000-moving-firefox-busy-final.json) · [Earlier busy-host sessions](50000-moving-firefox-busy.json)

For the current build, run each browser sequentially:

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

## Reader and guide follow-up

The build with the passive fallback link and named callable was measured across nine more fresh sessions using the same 50,000-file fixture. All camera operations passed the draw-rate and frame-interval checks in every browser by the same median criteria.

| Browser | Launch to browser ready (s) | Bundle to paint (ms) | Pan draws/s | Zoom draws/s | Sweep draws/s | Largest median p95 (ms) |
|---|---:|---:|---:|---:|---:|---:|
| [Chromium](callable-reader-chromium.json) | 13.03 | 175.2 | 60.0 | 60.0 | 59.3 | 17.8 |
| [Firefox](callable-reader-firefox.json) | 9.68 | 145.0 | 120.0 | 119.6 | 101.9 | 16.0 |
| [WebKit](callable-reader-webkit.json) | 9.61 | 125.0 | 60.0 | 60.0 | 59.3 | 18.0 |
