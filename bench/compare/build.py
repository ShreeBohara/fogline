#!/usr/bin/env python3
"""Compare two Git trees and build two source-free, revision-pinned Fogline maps."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
# Each invocation chooses its own repository explicitly, including the temporary mirror.
ENV = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
ENV.update(GIT_OPTIONAL_LOCKS="0", GIT_TERMINAL_PROMPT="0", GIT_NO_REPLACE_OBJECTS="1",
           GIT_NO_LAZY_FETCH="1")


def run(args):
    process = subprocess.run(args, capture_output=True, env=ENV)
    if process.returncode:
        # Git diagnostics can quote paths, remote URLs, names or commit messages.
        raise ValueError(f"{Path(args[0]).name} {args[1]} failed (exit {process.returncode})")
    return process.stdout


def git(repo, *args):
    return run(["git", "-C", str(repo), *args])


def commit(repo, ref):
    if not ref or ref.startswith("-"):
        raise ValueError("expected a revision, branch or tag")
    return git(repo, "rev-parse", "--verify", f"{ref}^{{commit}}").strip().decode("ascii")


def git_path(repo, flag):
    return (repo / os.fsdecode(git(repo, "rev-parse", flag).rstrip(b"\n"))).resolve()


def changed_paths(repo, base, head):
    # NUL records preserve tabs, newlines and the two names of a rename.
    options = ["--no-ext-diff", "--no-textconv", "--ignore-submodules=none",
               "--find-renames=50%", "-l0", "-z", base, head, "--"]
    status_records = iter(git(repo, "diff", "--name-status", *options).split(b"\0")[:-1])
    pairs = {}
    for record in status_records:
        kind = chr(record[0])
        path = next(status_records)
        dest = next(status_records) if kind == "R" else path
        pairs[path, dest] = (kind, path if kind != "A" else None, dest if kind != "D" else None)
    result = []
    records = iter(git(repo, "diff", "--numstat", *options).split(b"\0")[:-1])
    for record in records:
        plus, minus, path = record.split(b"\t", 2)
        old, new = (path, path) if path else (next(records), next(records))
        kind, before, after = pairs.pop((old, new))
        result.append({
            "kind": kind,
            "before": before.decode("utf8") if before is not None else None,
            "after": after.decode("utf8") if after is not None else None,
            "added": None if plus == b"-" else int(plus),
            "removed": None if minus == b"-" else int(minus),
        })
    if pairs:
        raise ValueError("Git returned inconsistent path and change counts")
    return result


def snapshot(mirror, sha, binary, out):
    git(mirror, "update-ref", "--no-deref", "HEAD", sha)
    run([binary, "export", str(mirror), "--out", str(out)])
    bundle = out / "bundle"
    manifest = json.loads((bundle / "manifest.json").read_bytes())
    if manifest["repo"]["head"]["sha"] != sha:
        raise ValueError("export does not match requested revision")
    if manifest["options"].get("source", False) or (bundle / "source").exists():
        raise ValueError("expected a source-free export")
    files = json.loads((bundle / "files.json").read_bytes())
    index = {}
    for i, path in enumerate(files["path"]):
        if path in index:
            raise ValueError("paths collide after UTF-8 conversion")
        flags = files["flags"][i]
        text = not flags & (1 | 8)
        index[path] = {
            "flags": flags,
            "lines": files["lines"][i] if text else None,
            "agent": files["surviving_agent"][i] if text else None,
            "bot": files["surviving_automation"][i] if text else None,
        }
    return index


def publish(stage, output):
    # Claim the directory exclusively. POSIX rename can replace an empty
    # destination created by another process while the two exports are built.
    output.mkdir()
    moved = []
    try:
        for entry in sorted(stage.iterdir(), key=lambda entry: entry.name == "index.html"):
            entry.rename(output / entry.name)
            moved.append(entry.name)
    except OSError:
        for name in reversed(moved):
            (output / name).rename(stage / name)
        output.rmdir()
        raise


def build(repo, from_ref, to_ref, output, binary, merge_base=False):
    repo = Path(repo).resolve(strict=True)
    # Reject a dangling destination symlink as well as an existing directory.
    output = Path(output).absolute()
    if os.path.lexists(output):
        raise ValueError("output must be a new directory")
    output = output.resolve()
    if not output.parent.is_dir():
        raise ValueError("output parent directory must exist")
    bare = git(repo, "rev-parse", "--is-bare-repository").strip() == b"true"
    common = git_path(repo, "--git-common-dir")
    root = git_path(repo, "--absolute-git-dir") if bare else git_path(repo, "--show-toplevel")
    protected = {root, common, git_path(repo, "--absolute-git-dir")}
    if common.name == ".git":
        protected.add(common.parent)
    # samefile also catches case aliases on case-insensitive volumes.
    if any(parent.samefile(folder) for folder in protected for parent in output.parents):
        raise ValueError("choose an output directory outside the scanned repository")
    # A sibling linked worktree can live outside the paths above.
    try:
        destination_common = git_path(output.parent, "--git-common-dir")
    except ValueError:
        destination_common = None
    if destination_common and destination_common.samefile(common):
        raise ValueError("choose an output directory outside this repository's worktrees")
    if git(repo, "rev-parse", "--is-shallow-repository").strip() == b"true":
        raise ValueError("comparing line origins requires a full local history")
    requested_base, head = commit(repo, from_ref), commit(repo, to_ref)
    base = requested_base
    if merge_base:
        bases = git(repo, "merge-base", "--all", base, head).splitlines()
        if len(bases) != 1:
            raise ValueError("choose an explicit base for histories without one unique merge base")
        base = bases[0].decode("ascii")
    changes = changed_paths(repo, base, head)
    # All writes, including HEAD changes, happen outside the repository being scanned.
    with tempfile.TemporaryDirectory(prefix="fogline-compare-", dir=output.parent) as tmp:
        stage = Path(tmp) / "site"
        stage.mkdir()
        mirror = Path(tmp) / "mirror" / (root.name.removesuffix(".git") + ".git")
        mirror.parent.mkdir()
        run(["git", "clone", "--mirror", "--shared", "--quiet", "--", str(root), str(mirror)])
        before = snapshot(mirror, base, binary, stage / "base")
        after = snapshot(mirror, head, binary, stage / "head")
        # Divergent histories can introduce the very same blob in different commit classes.
        touched = {path for row in changes for path in (row["before"], row["after"])}
        for path in sorted((before.keys() & after.keys()) - touched):
            if any(before[path][key] != after[path][key] for key in ("agent", "bot")):
                changes.append({"kind": "P", "before": path, "after": path, "added": 0, "removed": 0})
        for row in changes:
            row["base"] = before.get(row["before"])
            row["head"] = after.get(row["after"])
        changes.sort(key=lambda row: (-(row["added"] or 0) - (row["removed"] or 0),
                                      row["after"] or row["before"]))
        data = {"name": root.name.removesuffix(".git"), "base": base, "requestedBase": requested_base,
                "head": head, "mergeBase": merge_base, "changes": changes}
        for name in ["index.html", "compare.css", "compare.js"]:
            shutil.copyfile(HERE / name, stage / name)
        (stage / "comparison.json").write_text(json.dumps(data, ensure_ascii=True,
                                                        separators=(",", ":")) + "\n")
        publish(stage, output)
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("repo", type=Path)
    parser.add_argument("base")
    parser.add_argument("head")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--merge-base", action="store_true",
                        help="compare the unique common ancestor with head, as in a pull request")
    parser.add_argument("--fogline", default="fogline", help="path to a built Fogline CLI")
    args = parser.parse_args()
    try:
        data = build(args.repo, args.base, args.head, args.out, args.fogline, args.merge_base)
    except (ValueError, OSError) as exc:
        parser.exit(1, f"comparison failed: {exc}\n")
    print(f"{len(data['changes'])} changed paths from {data['base'][:10]} to {data['head'][:10]}")


if __name__ == "__main__":
    main()
