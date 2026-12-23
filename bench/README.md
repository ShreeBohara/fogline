# Scan benchmark

Use full local copies of the four repositories in [corpus.toml](corpus.toml),
with HEAD at the exact commit shown there. Place them in `bench/repos`, named
after the keys in the file, or pass `--corpus-dir` to use another directory.
Bare repositories and work trees both work. Use dedicated copies so HEAD and
Git configuration stay fixed during the benchmark.

For example, to use an existing CodebaseQA repository with the pinned commit:

```sh
git init --bare bench/repos/codebaseqa
git -C bench/repos/codebaseqa fetch --no-tags /path/to/codebaseqa f857867f16f3cd2ca38a6f2d84b23b328bddae47
git -C bench/repos/codebaseqa update-ref --no-deref HEAD f857867f16f3cd2ca38a6f2d84b23b328bddae47
```

For the other entries, use the corresponding upstream URL or a full local
copy as the fetch source, and the commit from the table. Fetching an exact
commit this way gets its full ancestry without fetching unrelated refs.

```sh
cargo xtask bench scan
cargo xtask bench scan --corpus-dir /path/to/local/copies codebaseqa
```

The command checks the inputs, builds the release executable once, and scans
each repository once to warm the disk cache. It then runs five scans in order
and reports each elapsed time and the median. Each measurement includes CLI
process startup, the full history scan with the usual worker count, and
capturing the summary. Input checks, compilation and the warmup are outside
the measurement. The command uses local objects and leaves the copies alone.

Django's median is compared with the 5 s warm-cache target in the
[Phase 1 spec](../docs/specs/phase-1.md#11-measurements-and-budgets).
When recording a result, include the Kenmap revision, processor and Git
version. Keep the clone layout and machine load comparable between runs.

Results recorded before the rename to Kenmap
([ADR-0010](../docs/adr/0010-rename-to-kenmap.md)) use the old name, and their
commands and links to source files belong to the commit they were measured at.

## November 30 measurements

These samples predate this review slice. On macOS arm64 with Git 2.52.0,
codegraph took 2.579 s median and Graphify took 0.615 s in an earlier local
benchmark checkout. On the integrated Phase 1 candidate, Django took 6.812 s
median under heavy load and 4.767 s on the lower-load repeat with the same
binary. These measurements leave the 5 s target sensitive to machine load.
[codegraph and Graphify samples](results/2026-11-30/warm-scan.json) · [Django samples](results/2026-11-30/django-warm-scan.json)

## Time and size of the facts per line

```sh
python3 bench/scale-open.py --repo bench/repos/django
python3 bench/scale-open.py --repo bench/repos/codegraph
```

Each command starts `kenmap open` twice with one empty cache folder, so the
first start traces every line and the second reuses the result. `ready_ms` is
the time from the start of the command until `land.json` has arrived.

Measured on 2026-12-22, three times each, on an Apple Silicon Mac with 11
cores that was busy with other work: its load average was between 32 and 80.
On an idle machine the times should be shorter. That was not measured.

| `land.json` is ready after | First start | Second start |
| --- | ---: | ---: |
| Django | 9.6 s, 20.7 s, 23.9 s | 6.5 s, 10.2 s, 10.4 s |
| codegraph | 7.7 s, 9.8 s, 21.3 s | 3.6 s, 4.8 s, 5.9 s |

Most of a second start is the scan itself. Django's target is 10 s, and at
this load a first start met it once in three times.

| `land.json` | Commits | Bytes | Bytes sent with gzip |
| --- | ---: | ---: | ---: |
| Django, with shapes | 21,631 | 6,444,244 | 2,634,014 |
| Django, without | 21,631 | 3,455,538 | 913,609 |
| codegraph, with shapes | 1,750 | 3,697,325 | 1,227,150 |
| codegraph, without | 1,750 | 2,159,933 | 267,132 |

The rows without shapes are what `kenmap export` writes, compressed with
`gzip -1`.

## Line-origin accuracy

Use the same four pinned, full-history copies and Python 3.11 or newer.

```sh
cargo build --release -p kenmap-core --example line_origins
python3 bench/line-origins.py --oracle /tmp/kenmap-line-oracle.json \
  --replay target/release/examples/line_origins \
  --report /tmp/kenmap-line-origin-report.json
```

The sample covers 1,000 nonempty regular text files at the four pinned commits.
The script orders each repository's eligible paths by SHA-256 of the UTF-8
path, with the path itself breaking ties. It allocates one file per repository
in corpus order, cycling while there are files left to choose. That gives a
small repository its full eligible set without leaving any of the larger
repositories out.

The oracle expands [Git's incremental blame ranges](https://git-scm.com/docs/git-blame.html#_incremental_output)
into one full commit ID per line. Git follows whole-file renames and uses the
default behavior for moved and copied lines. The script disables text
conversion and clears any configured ignored revisions. The Rust example runs
one replay per repository for the sampled paths. A missing line, duplicate
oracle range, or length disagreement fails the run. The agreement score is
the proportion of matching commit IDs across every sampled line. The command
exits unsuccessfully below 99%.

The optional report includes per-repository totals and each mismatched
path, line number, and pair of commit IDs. Raw Git output stays in memory.
Pass `--reuse-oracle` with the same oracle file when iterating on the engine.
The script verifies the pins and sample again before using the file.

### December 2 exact-SHA result

The Phase 2 replay built on Phase 1 commit `9248dcd` matched Git 2.52.0
on all 284,722 sampled lines on macOS arm64.

| Repository | Exact files | Matching lines |
| --- | ---: | ---: |
| CodebaseQA | 229 / 229 | 53,352 / 53,352 |
| codegraph | 257 / 257 | 100,588 / 100,588 |
| Graphify | 257 / 257 | 80,558 / 80,558 |
| Django | 257 / 257 | 50,224 / 50,224 |
| Total | 1,000 / 1,000 | 284,722 / 284,722 |

The sample contained no disagreements. A separate two-commit fixture
demonstrated a difference when deleting `original.sh` and adding two
identical files, `alpha.sh` and `beta.sh`, in the same commit. Git blame
credits the first commit for both files because it searches for a rename
one destination at a time. The whole-parent diff reports a rename to
`alpha.sh` and an addition of `beta.sh`, so replay credits the second
commit for `beta.sh`.
[Recorded result](results/2026-12-02/line-origins.json) · [Git's rename lookup](https://github.com/git/git/blob/v2.52.0/blame.c#L1333-L1372)

The [scale measurements](results/2026-12-03/scaling/README.md) compare cold and warm line tracing in fresh processes and count the actual wire bytes for 100,000 three-line files.

The Phase 4 map benchmark measures first paint and the surviving-line layer across five fresh process launches on pinned Django. [Measured intervals and reproduction command](results/2026-12-02/fog-map/README.md)

The [current evidence audit](results/2026-12-03/evidence/README.md) compares the Rust score, the fallback for older maps and the live CLI across four pinned repositories and Kenmap. The [earlier sensitivity analysis](results/2026-12-02/fog-map/evidence.md) documents the unsigned-edit model that preceded it.

The [offline exercise benchmark](results/2026-12-03/drills/README.md) grades correct answers and controls against real project tests. Its [stratified availability sample](results/2026-12-03/drills/availability.md) also counts functions where Kenmap cannot issue an exercise. Both predate the rules against guessing and copying; the [replay of 2026-12-19](results/2026-12-19/practice/README.md) measures what those rules cost and records four browser journeys under them. The [replay of 2026-12-21](results/2026-12-21/orderings/README.md) measures how many more orderings Kenmap can offer when it starts from statements that build on each other.

## Structure coverage and import resolution

The pinned map audit counts declarations and import sites for every supported language and checks destinations with CPython, the TypeScript compiler, the Go standard library, rustfmt and the JDK. [Corpus results and reproduction](results/2026-12-02/fog-map/structure.md)

## Gallery and revision comparison

The [gallery builder](showcase/README.md) exports ten pinned maps with fingerprints, social cards and README badges. The [comparison builder](compare/README.md) reads two revisions from local Git, follows renamed paths and links to both atlases. Each builder includes a reproducible privacy and navigation check.
