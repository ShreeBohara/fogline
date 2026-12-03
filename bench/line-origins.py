#!/usr/bin/env python3
"""Measure exact per-line commit agreement with Git on the Phase 1 corpus."""

import argparse
import concurrent.futures
import hashlib
import json
import os
import platform
from pathlib import Path
import re
import subprocess
import time
import tomllib

BENCH = Path(__file__).resolve().parent
TOTAL_FILES = 1000
HEADER = re.compile(rb"([0-9a-f]{40}|[0-9a-f]{64}) \d+ (\d+) (\d+)")


def git(repo, *args, attributes=None):
    # Capture metadata only in memory. Keep names, emails and source text
    # out of reports, including on errors.
    env = os.environ.copy()
    for variable in (
        "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE",
        "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES",
        "GIT_NAMESPACE", "GIT_ATTR_SOURCE", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS",
    ):
        env.pop(variable, None)
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_LAZY_FETCH="1", GIT_ATTR_NOSYSTEM="1")
    if attributes:
        env["GIT_ATTR_SOURCE"] = attributes
    result = subprocess.run(
        [
            "git", "--no-replace-objects", "-c", "core.bigFileThreshold=512m",
            "-c", "core.attributesFile=/dev/null", "-C", repo, *args,
        ],
        check=False,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        env=env,
    )
    if result.returncode:
        raise RuntimeError(f"{repo.name}: git {args[0]} exited {result.returncode}")
    return result.stdout


def eligible(repo, pin):
    if git(repo, "rev-parse", "HEAD").decode().strip() != pin:
        raise ValueError(f"{repo.name}: HEAD must be {pin}")
    if git(repo, "rev-parse", "--is-shallow-repository").strip() != b"false":
        raise ValueError(f"{repo.name}: full history is required")
    empty = git(repo, "hash-object", "-t", "tree", "--stdin").decode().strip()
    entries = git(repo, "ls-tree", "-rz", pin).split(b"\0")
    regular = {
        entry.split(b"\t", 1)[1]
        for entry in entries
        if entry.startswith((b"100644 blob ", b"100755 blob "))
    }
    counts = {}
    numstat = git(
        repo, "diff", "--numstat", "-z", "--no-renames",
        "--no-ext-diff", "--no-textconv", empty, pin, attributes=pin,
    )
    for entry in numstat.split(b"\0"):
        if not entry:
            continue
        added, _, path = entry.split(b"\t", 2)
        if path in regular and added != b"-" and int(added):
            counts[path.decode()] = int(added)
    return counts


def sample(candidates):
    # Round-robin allocation keeps repositories equally represented until
    # one runs out of eligible files. Hash ranking avoids filename order bias.
    ordered = {
        repo: iter(sorted(counts, key=lambda path: (hashlib.sha256(path.encode()).digest(), path)))
        for repo, counts in candidates.items()
    }
    result = {repo: [] for repo in candidates}
    remaining = TOTAL_FILES
    while remaining:
        before = remaining
        for repo, paths in ordered.items():
            path = next(paths, None)
            if path is not None:
                result[repo].append(path)
                remaining -= 1
                if not remaining:
                    break
        if before == remaining:
            raise ValueError(f"corpus has fewer than {TOTAL_FILES} eligible files")
    return result


def blame(repo, pin, path, count):
    output = git(
        repo, "-c", "blame.ignoreRevsFile=", "blame", "--incremental",
        "--no-textconv", pin, "--", path, attributes=pin,
    )
    lines = [None] * count
    for record in output.split(b"\n"):
        if match := HEADER.fullmatch(record):
            commit = match[1].decode()
            begin = int(match[2]) - 1
            end = begin + int(match[3])
            if not 0 <= begin < end <= count or any(lines[begin:end]):
                raise ValueError(f"{repo.name}: invalid range for {path!r}")
            lines[begin:end] = [commit] * (end - begin)
    if not all(lines):
        raise ValueError(f"{repo.name}: incomplete blame for {path!r}")
    return lines


def oracle(corpus, jobs, pins, candidates, sampled):
    records = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=jobs) as pool:
        for repo, paths in sampled.items():
            start = time.monotonic()
            futures = {
                path: pool.submit(blame, corpus / repo, pins[repo], path, candidates[repo][path])
                for path in paths
            }
            lines = {path: task.result() for path, task in futures.items()}
            records[repo] = {"pin": pins[repo], "lines": lines}
            print(f"{repo}: {len(paths)} files, {sum(map(len, lines.values()))} lines "
                  f"({time.monotonic() - start:.2f}s)", flush=True)
    return records


def compare(corpus, replay, expected, report):
    total_lines = total_matches = 0
    git_version = git(corpus, "--version").decode().strip()
    print(f"{git_version} on {platform.system()} {platform.machine()}", flush=True)
    results = {}
    mismatches = []
    for repo, record in expected.items():
        files = record["lines"]
        run = subprocess.run(
            [replay.resolve(), corpus / repo, record["pin"]],
            input=json.dumps(list(files)).encode(),
            stdout=subprocess.PIPE,
            check=True,
        )
        actual_files = json.loads(run.stdout)
        matches = count = exact_files = 0
        for (path, expected_lines), actual in zip(files.items(), actual_files, strict=True):
            if len(actual) != len(expected_lines):
                raise ValueError(f"{repo}: line count disagreement for {path!r}")
            count += len(expected_lines)
            exact_files += actual == expected_lines
            for line, (left, right) in enumerate(zip(expected_lines, actual), start=1):
                if left == right:
                    matches += 1
                else:
                    mismatches.append({
                        "repo": repo, "path": path, "line": line, "git": left, "replay": right,
                    })
        results[repo] = {
            "pin": record["pin"], "files": len(files), "exact_files": exact_files,
            "lines": count, "matching_lines": matches,
        }
        total_lines += count
        total_matches += matches
        print(f"{repo}: {matches}/{count} lines ({100 * matches / count:.4f}%), "
              f"{exact_files}/{len(files)} exact files", flush=True)
    percent = 100 * total_matches / total_lines
    print(f"Overall: {total_matches}/{total_lines} lines ({percent:.4f}%)")
    if report:
        data = {
            "git": git_version,
            "platform": f"{platform.system()} {platform.machine()}",
            "results": results,
            "mismatches": mismatches,
        }
        report.write_text(json.dumps(data, indent=2) + "\n")
    return percent >= 99


def validate_output_paths(args, pins):
    if args.report and args.oracle.resolve() == args.report.resolve():
        raise ValueError("oracle and report paths must differ")
    outputs = [args.oracle] if not args.reuse_oracle else []
    if args.report:
        outputs.append(args.report)
    if not outputs:
        return
    for repo in pins:
        root = (args.corpus_dir / repo).resolve()
        common = Path(os.fsdecode(git(root, "rev-parse", "--git-common-dir").rstrip(b"\n")))
        git_dir = Path(os.fsdecode(git(root, "rev-parse", "--absolute-git-dir").rstrip(b"\n")))
        for output in outputs:
            if any(output.resolve().is_relative_to(folder) for folder in
                   (root, (root / common).resolve(), git_dir.resolve())):
                raise ValueError(f"cannot write benchmark output inside corpus repository {repo}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus-dir", type=Path, default=BENCH / "repos")
    parser.add_argument("--jobs", type=int, default=8)
    parser.add_argument("--oracle", type=Path, required=True)
    parser.add_argument("--reuse-oracle", action="store_true")
    parser.add_argument("--replay", type=Path, help="path to the release line_origins example")
    parser.add_argument("--report", type=Path, help="write per-repo counts and mismatched line SHAs")
    args = parser.parse_args()
    if args.report and not args.replay:
        parser.error("--report requires --replay")
    pins = tomllib.loads((BENCH / "corpus.toml").read_text())
    validate_output_paths(args, pins)
    candidates = {repo: eligible(args.corpus_dir / repo, pin) for repo, pin in pins.items()}
    sampled = sample(candidates)
    if args.reuse_oracle:
        expected = json.loads(args.oracle.read_text())
        if list(expected) != list(pins) or any(
            expected[repo]["pin"] != pin
            or list(expected[repo]["lines"]) != sampled[repo]
            or any(len(lines) != candidates[repo][path]
                   for path, lines in expected[repo]["lines"].items())
            for repo, pin in pins.items()
        ):
            raise ValueError("cached oracle does not match the pinned corpus and sample")
    else:
        expected = oracle(args.corpus_dir, args.jobs, pins, candidates, sampled)
        args.oracle.write_text(json.dumps(expected, separators=(",", ":")) + "\n")
    if args.replay and not compare(args.corpus_dir, args.replay, expected, args.report):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
