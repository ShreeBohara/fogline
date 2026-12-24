# The facts per line: `land.json`

The map draws every line of a repository as a piece of ground. For each line, `land.json` says which kind of commit last changed it, on which day, and where the text of the line starts and ends. The viewer decides what is fog, haze or clear ground. That rule is not in the engine. [ADR-0011](../adr/0011-four-kinds-of-ground.md) · [The map drawn from it](land-map.md)

## The file

```ts
interface Land {
  schema: "kenmap.land/0";
  /** 2021-06-29T00:00:00Z in seconds since 1970: the preview of GitHub Copilot. */
  before: number;
  /** One entry for each day and class of the commits that still own a line, oldest first. */
  commits: {
    at: number[];    // the start of the committer's day in UTC, in seconds since 1970, 0 when git cannot read the date
    class: number[]; // 0 no mark, 1 bot, 2 agent-attributed, 3 unknown
  };
  /** One entry per file, in the order of files.json. null: nothing to draw. */
  files: Array<null | {
    spans: number[]; // pairs: how many lines, index into commits
    shape?: string;  // base64, two bytes per line
  }>;
}
```

- **Commits.** They have no ids, names, addresses, messages or times of day, because an export can be published and times would show when people work. Commits of one class on one day share an entry. Within a day the entries are in the order of their class.
- **Spans.** The line counts of a file add up to its `lines` in `files.json`. Two neighbouring spans never have the same entry. A binary file, an empty file and a symbolic link are `null`.
- **Shape.** The first byte is the first column with text, the second is the column after the last one. A tab counts as 4 columns wherever it stands, and every other character as 1. So does a byte that is not valid UTF-8. Both numbers stop at 255. A line that is empty or only white space is 0, 0. A line break is white space, so Windows line ends change nothing.
- **Files without a shape.** Generated files, vendored files and files with more than 20,000 lines have spans and no shape. So has every file of an export without `--include-source`, because the outline of the text is made from the source.

The Rust types are in `crates/kenmap-core/src/land.rs`. The schema is `schemas/bundle-v0/land.json`.

## Where it comes from

The manifest has `options.land: true` when the file exists, which is whenever history was read.

- `kenmap open` makes it on the first request for `bundle/land.json`. It shares one trace with `surviving.json`, so asking for both costs one trace.
- `kenmap export` writes `bundle/land.json` next to the other files.

The trace is the one described in [Phase 2](phase-2.md). Its diffs are read by several git processes, and the commits are then walked in one fixed order, so the number of processes changes the speed and never the result. What the processes read ahead of the walk is limited, however large the repository is ([how](../engine-guide.md#two-ways-to-read-the-past)).

A finished trace is kept in the user's cache folder, one file per checkout. It is `land.json` without shapes: no path, no commit id and nothing of the source. A new commit, another git version or a changed diff setting makes a new trace. Shallow and partial clones are always traced again.

## What the numbers do not say

- **A date before 2021-06-29 is not proof of a human author.** It says that the line has not changed since that day. Code could be generated before then too.
- **No mark is not proof of a human author either.** An agent that leaves no mark in its commit is not seen.
- **A commit that only reformats counts as a change.** Django lists such commits in `.git-blame-ignore-revs`, and Kenmap does not read that list. In a sample of 70 Python files, 61.4% of the lines are from before the date. With the list it would be 79.4% (`python3 bench/reformat-commits.py bench/repos/django`). Accepted for now.
- **The date is the committer's.** A rebase or a merged patch gives old text a new date. It is the date on which the line reached this history. It is earlier than the text itself only when a clock was wrong or someone set the date, as `git rebase --committer-date-is-author-date` does.
- **A date of 0 means that nobody can tell.** Git could not read the commit's date. The viewer must not take 0 for a day before 2021-06-29: without an agent's mark such a line is haze, not clear ground. A commit really dated 1970-01-01 is treated the same.
- **Generated files lose more than their shape.** A file with the generated label is hidden at first and has no import connections, because the [parsers](structure.md) skip it. A few tools mark their output only in the first lines, and [a rule](phase-1.md#52-what-the-scan-computes) decides which of these marks count.
- **In a shallow clone, class 3 means that the commit is unknown.** Git shows every line older than the clone's history as if it came from the oldest commit it holds. The date of that commit is only the latest one possible.
- **Copied and moved lines** belong to the commit that put them where they are now. A renamed file is followed. When one file is replaced by two, only one of them is paired with the old file. The lines of the other look new, although `git blame` finds their old commit.

## Checks

```sh
# Small repositories with known answers.
cargo test -p kenmap-core --test land
# The four benchmark repositories against git blame, and against surviving.json.
KENMAP_LAND_CORPUS=bench/repos cargo test --release -p kenmap-core --test land -- --ignored --nocapture
# The live server against an export, and what an export must not hold.
node scripts/map-smoke.mjs target/release/kenmap
# Time and size.
python3 bench/scale-open.py --repo bench/repos/django
```

On 2026-12-22 the class and the day of all 116,863 sampled lines in 371 files matched `git blame` (git 2.52.0), and so did the counts per file. [Time and size](../../bench/README.md#time-and-size-of-the-facts-per-line)
