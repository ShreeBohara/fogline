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
When recording a result, include the Fogline revision, processor and Git
version. Keep the clone layout and machine load comparable between runs.

## November 30 measurements

These samples predate this review slice. On macOS arm64 with Git 2.52.0,
codegraph took 2.579 s median and Graphify took 0.615 s in an earlier local
benchmark checkout. On the integrated Phase 1 candidate, Django took 6.812 s
median under heavy load and 4.767 s on the lower-load repeat with the same
binary. These measurements leave the 5 s target sensitive to machine load.
[codegraph and Graphify samples](results/2026-11-30/warm-scan.json) · [Django samples](results/2026-11-30/django-warm-scan.json)
