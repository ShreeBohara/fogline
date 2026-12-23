#!/usr/bin/env python3
"""How much Django's list of reformatting commits moves the age of its lines.

Kenmap counts a commit that only reformats as a change. This compares that
with git blame when it skips the commits in .git-blame-ignore-revs. It prints
shares only, never a name or a path.
"""

import argparse
import collections
import concurrent.futures
import subprocess
import tempfile
from pathlib import Path

BEFORE = 1_624_924_800  # 2021-06-29T00:00:00Z, as in crates/kenmap-core/src/land.rs


def git(repo, *args):
    command = ["git", "--no-replace-objects", "-C", repo, "-c", "blame.ignoreRevsFile=", *args]
    return subprocess.run(command, check=True, stdout=subprocess.PIPE).stdout


def blame(repo, path, *options):
    """The number of lines of a file, and how many are from before the date."""
    output = git(repo, "blame", "--line-porcelain", *options, "HEAD", "--", path)
    # A line of the file itself starts with a tab, so it cannot be taken for
    # one of these.
    dates = [int(line.split()[1]) for line in output.split(b"\n")
             if line.startswith(b"committer-time ")]
    return collections.Counter(lines=len(dates), before=sum(at < BEFORE for at in dates))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path, help="a full clone of Django")
    parser.add_argument("--files", type=int, default=70)
    args = parser.parse_args()
    # Python files of the framework itself, spread evenly over the listing:
    # the commits in the list reformat Python.
    listing = git(args.repo, "ls-tree", "-r", "-z", "--name-only", "HEAD").decode().split("\0")
    paths = [path for path in listing if path.startswith("django/") and path.endswith(".py")]
    sample = [paths[i * len(paths) // args.files] for i in range(args.files)]
    with tempfile.NamedTemporaryFile() as ignored, concurrent.futures.ThreadPoolExecutor(8) as pool:
        ignored.write(git(args.repo, "show", "HEAD:.git-blame-ignore-revs"))
        ignored.flush()
        skip = f"--ignore-revs-file={ignored.name}"
        for label, options in [("as Kenmap counts", []), ("without reformatting", [skip])]:
            total = sum(pool.map(lambda path: blame(args.repo, path, *options), sample),
                        collections.Counter())
            print(f"{label}: {100 * total['before'] / total['lines']:.1f}% of {total['lines']} "
                  f"lines in {len(sample)} files are from before 2021-06-29")


if __name__ == "__main__":
    main()
