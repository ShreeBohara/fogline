# Compare two revisions

Compare two releases, or inspect a local pull-request branch from its merge base. The report shows additions, removals and the change in surviving agent-attributed lines. Expand a path to compare its two line-origin distributions. Both endpoints link into complete, source-free directory atlases at the corresponding Git commits. The browser address preserves the selected file, filters and page.

Build the release CLI with its embedded viewer first. From the Fogline project, run

```sh
pnpm --filter @fogline/viewer run build
FOGLINE_REQUIRE_VIEWER=1 cargo build --locked --release -p fogline

python3 bench/compare/build.py /path/to/project v1.0 v1.1 \
  --fogline target/release/fogline --out /tmp/release-comparison
python3 -m http.server --bind 127.0.0.1 --directory /tmp/release-comparison 8080
```

Open [the local comparison](http://127.0.0.1:8080/). Use a new directory outside the scanned checkout. The builder uses Python 3.9 or newer and an existing full local Git history. Python serves the finished static files. An earlier output directory is preserved if a new run names the same destination.

For a pull request, use locally available refs and add `--merge-base`.

```sh
python3 bench/compare/build.py /path/to/project main feature-branch --merge-base \
  --fogline target/release/fogline --out /tmp/pr-comparison
```

The builder resolves both revisions to commit IDs before scanning. Pull-request mode uses their unique best common ancestor as the base. An ambiguous or missing merge base requires an explicit pair of revisions. A temporary local mirror shares existing objects, preserves reachable attribution notes and pins each export in turn. The original checkout, refs, index and uncommitted edits are left alone. The output includes relative paths, symbol and import metadata and line counts. It contains neither source documents nor contributor identities. [Git merge-base](https://git-scm.com/docs/git-merge-base) · [Map export boundary](../../docs/specs/phase-4.md#export-boundary)

## Read the numbers

Git supplies file status and line counts from the two trees, including rename detection at 50% similarity. A rename is one row. It belongs to the destination directory, and a deletion belongs to its former directory. Search accepts either name. Binary files have no diff line counts. A mode-only change has zero lines added and removed. Git can count a symlink target or a submodule pointer as a diff line. The atlas tracks source lines only in text blobs.

Fogline traces surviving lines at each endpoint. The net agent-attributed count subtracts the base count from the head count across included files. An independently introduced identical blob can have a different mix of origin classes on two branches. The comparison includes such files as “Provenance” when their class totals differ. It does not compare individual line positions when the totals agree. Unsigned commits can contain agent work, and marked commits can contain human work. [Line-origin method](../../docs/specs/phase-2.md) · [Git diff](https://git-scm.com/docs/git-diff)

The initial scope excludes any changed path flagged as generated or vendored at either endpoint. The top totals follow that scope. Directory, change type and path filters narrow the file list. The directory chart shows up to six directories ordered by total line changes. The selector includes every directory. Changed paths require UTF-8 names. Submodules appear as Git changes, with no atlas file entry.

## Reproduce the checks

```sh
python3 bench/compare/test.py
python3 bench/compare/build.py bench/repos/graphify \
  f4d660ccb104c1658946e958bdcddceee0ed9849 f51d46c63d6280a5906277b29b118dc2dd119991 \
  --fogline target/release/fogline --out /tmp/graphify-comparison
node bench/compare/check.mjs /tmp/graphify-comparison
```

The Git fixture exercises a rename containing tabs and newlines, deletion, binary data, mixed provenance, a divergent history with identical file content, merge-base selection, a dirty worktree and failed output. It scans the full export for fixture text and identity markers. Set `FOGLINE_BIN` to test another release binary.

The pinned Graphify pair changed 31 paths, of which 30 appear in the initial scope. Git counted 1,450 additions and 163 removals there. The browser check uses a desktop light view and 320-pixel dark view in Chromium, Firefox and WebKit. It follows both links from a changed file to the pinned atlas, returns with Back, reopens a deep link, queries a missing path and checks for source requests. Pass a screenshot directory as its second argument to retain the overview and expanded-file frames.
