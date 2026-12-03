# Django map startup

Five fresh Fogline processes opened the full pinned Django repository with Chromium 159.0.8154.6 on an Apple M3 Pro. Each sample used a fresh browser context at 1400 × 900 CSS pixels. The run used Git 2.52.0, a release build, and the frozen executable of the viewer at `c9bf4dc`, which includes the focused-range and keyboard return-path fixes. No Fogline result cache was used. The OS file cache was uncontrolled.

| Measured interval | Median | Slowest |
|---|---:|---:|
| Command start to map ready event | 3,799 ms | 5,999 ms |
| Last core bundle response to first painted map | 100 ms | 103 ms |
| Command start to selected surviving-line layer painted | 3,897 ms | 6,097 ms |
| Command start to attributed code visible at `django/db/models/base.py:382` | 4,695 ms | 6,895 ms |
| Command start to distinct commit-author colours visible at that line | 4,728 ms | 6,930 ms |

The initial map shows understanding evidence. The harness selects the surviving-line layer as soon as the columns arrive and waits two animation frames. It then follows a deep link to line 382 and waits for its real source row and class to paint. It switches to commit-author mode, waits for a painted frame, and checks that visible rows have distinct computed gutter colours. All measurements use the actual browser running the embedded release. The command fails if any Django trial exceeds 500 ms from data arrival to first paint or 10 s from spawn to any of the three provenance frames. [Per-run values, corpus pin and JS size](django.json)

The scan found no recognized agent or bot signatures anywhere in the reachable history at this Django revision. All surviving lines therefore belong to unsigned commits. Each file’s share can be computed exactly from the inventory and the complete set of commit classes, without enumerating each line’s origin. Opening a text file still traces each line to its actual origin commit. Repositories with mixed signature classes take the full replay for overview counts. The Django numbers measure the uniform-class case.

An earlier five-process run on the same hardware and corpus measured median 89 ms to paint, 2.830 s to surviving colours and 3.662 s to the commit-author frame. The trials ran at different times with other work on the host. [Earlier raw measurements at `c7d1070`](django-field6.json)

Five fresh launches of `0823958`, which also displays the evidence reference date, measured 89 ms from data arrival to paint at the median and 99 ms at the slowest. Surviving colours painted in 3.234 s at the median and 3.780 s at the slowest. The commit-author gutter painted in 4.067 s and 4.612 s respectively. [Final release confirmation](django-evidence-date.json)

The [reader-link release at `54398a2`](django-reader-link.json) repeated all five launches, including direct navigation to Django line 382, with the same budgets enforced.

## Reproduce

From the checkout, with the pinned Django objects in `bench/repos/django` and the project’s toolchains installed, run

```sh
pnpm --filter @fogline/viewer run build
FOGLINE_REQUIRE_VIEWER=1 cargo build --locked --release -p fogline
cargo xtask bench e2e --django bench/repos/django --runs 5 --artifacts target/bench/fog-map-django
```

Each invocation reports all samples, including its first. Building the binary and launching the shared Chromium process precede the measured intervals. The earlier Phase 2 comparison and its single Django sample remain in the [previous report](../viewer-startup.md).

[Measured motion on the 50,000-file and 7,000-file fixtures](motion.md).

## Mixed-signature repositories

The other three pinned repositories require the full replay for overview colours. Each row gives the median of three fresh processes, using the same Apple M3 Pro and packaged Chromium. These earlier trials used the build under the third visitor review.

| Repository | Start to map | Data to paint | Start to surviving colours |
|---|---:|---:|---:|
| [codegraph](codegraph.json) | 2,540 ms | 72 ms | 8,651 ms |
| [graphify](graphify.json) | 650 ms | 71 ms | 2,315 ms |
| [codebaseqa](codebaseqa.json) | 206 ms | 57 ms | 410 ms |

To repeat one row, run `node bench/e2e/run.mjs --repo bench/repos/codegraph --measure-origins --runs 3`, substituting the repository directory.

## Generated parsers in Codegraph

At the pinned Codegraph revision, the four largest generated `parser.c` files account for **81.11%** of the area of a raw line-count treemap. The inventory recognizes five generated parsers in total, with 2,737,985 lines between them. The opening map excludes all five. If the visitor chooses to include generated and vendored files, the five parsers together receive **10.56%** of the layout weight under square-root sizing. Folder headers, padding and borders also use pixels on the rendered map.

| Repository | Tracked entries | Mapped by default | Mapped including generated and vendor |
|---|---:|---:|---:|
| CodebaseQA | 244 | 224 | 229 |
| Codegraph | 1,942 | 1,868 | 1,903 |
| Django | 7,102 | 5,006 | 5,086 |
| Graphify | 1,272 | 1,255 | 1,263 |

Run `node bench/map-scope.mjs` after building the release CLI. It reads each pinned inventory and uses the production viewer’s directory weights. Empty, binary and linked entries remain available in the file list or search.
