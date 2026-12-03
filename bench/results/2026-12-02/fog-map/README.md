# Django map startup

Five fresh Fogline processes opened the full pinned Django repository with Chromium 159.0.8154.6 on an Apple M3 Pro. Each sample used a fresh browser context at 1400 × 900 CSS pixels. The run used Git 2.52.0, a release build, and the local checkout of `codex/fog-map` based on `349d8c7`. No Fogline result cache was used. The OS file cache was uncontrolled.

| Measured interval | Median | Slowest |
|---|---:|---:|
| Command start to map ready event | 2,769 ms | 2,983 ms |
| Last core bundle response to first painted map | 73 ms | 90 ms |
| Command start to selected surviving-line layer painted | 2,842 ms | 3,068 ms |
| Command start to attributed code visible at `django/db/models/base.py:382` | 3,641 ms | 3,867 ms |

The initial map shows understanding evidence. The harness selects the surviving-line layer as soon as the columns arrive and waits two animation frames. It then follows a deep link to line 382 and waits for its real source row and class to paint. All measurements use the actual browser running the embedded release. The command fails if any Django trial exceeds 500 ms from data arrival to first paint or 10 s from spawn to either provenance frame. [Per-run values, corpus pin and JS size](django.json)

The scan found no recognized agent or bot signatures anywhere in the reachable history at this Django revision. All surviving lines therefore belong to unsigned commits. Each file’s share can be computed exactly from the inventory and the complete set of commit classes, without enumerating each line’s origin. Opening a text file still traces each line to its actual origin commit. Repositories with mixed signature classes take the full replay for overview counts. The Django numbers measure the uniform-class case.

## Reproduce

From the checkout, with the pinned Django objects in `bench/repos/django` and the project’s toolchains installed, run

```sh
pnpm --filter @fogline/viewer run build
FOGLINE_REQUIRE_VIEWER=1 cargo build --locked --release -p fogline
cargo xtask bench e2e --django bench/repos/django --runs 5 --artifacts target/bench/fog-map-django
```

Each invocation reports all samples, including its first. Building the binary and launching the shared Chromium process precede the measured intervals. The earlier Phase 2 comparison and its single Django sample remain in the [previous report](../viewer-startup.md).

[Measured motion on the 50,000-file and 7,000-file fixtures](motion.md).
