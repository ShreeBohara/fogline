# Phase 2 viewer startup

The live map paints the history layers while Fogline traces surviving lines.
The benchmark records the first map and the first surviving-line frame
separately. It runs both embedded releases against the same corpus checkout
and Chromium process, in a fresh browser context per sample. It alternates
which release runs first.

Apple silicon, Darwin 27.2.0, Chromium 159.0.8154.6, Node 26.13.1,
Git 2.52.0 and Rust 1.100.0. The Phase 1 binary was saved before the Phase 2
changes from the local release build at `9248dcd`. The Phase 2 binary included
the live provenance loader, before the final wording adjustments.

| Scenario | Samples per build | Phase 1 spawn to ready | Phase 2 spawn to ready | Phase 1 bundle to paint | Phase 2 bundle to paint | Phase 2 spawn to surviving-line paint |
|---|---:|---:|---:|---:|---:|---:|
| Pinned CodebaseQA | 7 | 432.9 ms | 400.3 ms | 142.7 ms | 150.4 ms | 853.7 ms |
| Synthetic 7,000 files | 3 | 2,524.5 ms | 2,525.0 ms | 1,140.9 ms | 850.6 ms | 3,555.2 ms |
| Pinned Django | 1 | 9,411.4 ms | 6,916.6 ms | 757.2 ms | 732.5 ms | 30,534.9 ms |

Timings are medians from this machine. Local workloads varied enough to move
the unpaired baseline materially, so use the alternating results for the
comparison. The CodebaseQA fixture contained 224 drawable cells at
`f857867f16f3cd2ca38a6f2d84b23b328bddae47`. The 7,000-file fixture at
`d719abba88f12bde11685e9cdd1ae2e7e8dc07bd` used Chromium’s software WebGL
backend. Both builds exceeded the 500 ms first-frame target on that run.
The Phase 2 benchmark consequently returned a failing status and retained
the measurements. The pinned Django run at
`f24f38c6b2825f15628c07bf2892f1664eed9361` used one untimed pass before one
measured pass per build. Both builds opened the first map within the 15 s ceiling and exceeded the
500 ms target from bundle to paint. One measured pass cannot establish
a distribution for Django.

## Reproduce

Build the two releases with their own viewer assets and save the Phase 1
binary as `/path/to/phase1/fogline`. From the Phase 2 checkout:

```sh
pnpm --filter @fogline/viewer build
FOGLINE_REQUIRE_VIEWER=1 cargo build --locked --release -p fogline
cargo xtask bench e2e --repo bench/repos/codebaseqa \
  --bin target/release/fogline --baseline-bin /path/to/phase1/fogline \
  --measure-origins --runs 7 --artifacts target/bench/phase2-viewer/matched-codebaseqa
cargo xtask bench e2e --synthetic-7000 \
  --bin target/release/fogline --baseline-bin /path/to/phase1/fogline \
  --measure-origins --runs 3 --artifacts target/bench/phase2-viewer/matched-7000
cargo xtask bench e2e --django bench/repos/django \
  --bin target/release/fogline --baseline-bin /path/to/phase1/fogline \
  --measure-origins --runs 1 --artifacts target/bench/phase2-viewer/matched-django
```

The harness writes the individual times and medians to `measurements.json` in
the artifacts directory.
