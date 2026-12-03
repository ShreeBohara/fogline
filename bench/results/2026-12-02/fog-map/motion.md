# Production map motion

The release build at `c7d1070` opened a temporary, two-commit Git repository with 50,000 drawable files. The fixture assertion checks the manifest file count. Each browser sampled two freshly opened local servers at 1400 × 900 CSS pixels on an Apple M3 Pro. The original 7,000-file fixture ran under the same packaged Chromium. The operating system file cache and other work on the host were uncontrolled.

The renderer lays out visible territories as the camera moves. Small regions can stand for an entire directory or a range of siblings. Selecting a territory reveals its children. The benchmark exercises steady pan, alternating wheel zoom and a continuous zoom through several levels of detail in each direction. Each motion sample lasts 1.5 seconds. The 50,000-file case also opens a range with a native double-click, reloads its URL and navigates back to the overview.

| Input and browser | Operation | Median draws/s | Worst p95 interval (ms) | Worst p95 CPU (ms) | Rectangles per draw |
|---|---|---:|---:|---:|---:|
| 50,000 · Chromium | pan | 60.0 | 17.9 | 0.4 | 209.5 |
| 50,000 · Chromium | zoom | 60.0 | 17.8 | 0.4 | 197.5 |
| 50,000 · Chromium | zoom sweep | 60.0 | 18.0 | 0.7 | 150.833 |
| 50,000 · Chrome / Metal | pan | 60.0 | 18.3 | 1.0 | 94 |
| 50,000 · Chrome / Metal | zoom | 60.0 | 18.2 | 1.0 | 90 |
| 50,000 · Chrome / Metal | zoom sweep | 60.0 | 18.2 | 2.0 | 278 |
| 7,000 · Chromium | pan | 60.0 | 17.1 | 0.4 | 172.5 |
| 7,000 · Chromium | zoom | 60.0 | 17.0 | 0.6 | 209.5 |
| 7,000 · Chromium | zoom sweep | 60.0 | 17.1 | 0.7 | 126.011 |

Draws/s counts production canvas submissions. Interval and synchronous CPU columns use the larger per-run 95th percentile. Monitor presentation timing is outside the probe. For packaged Chromium, rectangle count is the larger per-run average number of Canvas fill calls, including backgrounds and hatching. Canvas acceleration was unverified. Installed Chrome reported Apple M3 Pro through ANGLE Metal. Its rectangle count is the maximum number of GPU instances submitted in one draw. Each raw result also records first-frame timings, number of inputs and drawable cells at startup. [50,000 · Chromium per-run measurements](50000-chromium.json) · [50,000 · Chrome / Metal per-run measurements](50000-metal.json) · [7,000 · Chromium per-run measurements](7000-chromium.json)

## Reproduce

Build the embedded release from the checkout and run each browser independently.

```sh
pnpm --filter @fogline/viewer run build
FOGLINE_REQUIRE_VIEWER=1 cargo build --locked --release -p fogline
node bench/e2e/run.mjs --synthetic-50000 --runs 2 --artifacts target/bench/50k-chromium
FOGLINE_CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' \
  node bench/e2e/run.mjs --synthetic-50000 --runs 2 --artifacts target/bench/50k-metal
node bench/e2e/run.mjs --synthetic-7000 --runs 2 --artifacts target/bench/7k-chromium
```

The 50,000-file run requires at least 55 draws/s and a p95 interval of at most 33.4 ms in all three motion phases, using medians across the trials. The fixture also enforces 500 ms from data arrival to the first map frame. [Benchmark harness and protocol](../../../e2e/README.md)
