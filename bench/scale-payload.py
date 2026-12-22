"""Measure a real 100,000-file bundle without checking out 100,000 files."""

import argparse
import gzip
import json
import pathlib
import subprocess
import tempfile
import time


def fixture(root, count):
    repo = root / "fixture.git"
    subprocess.run(["git", "init", "--bare", "--quiet", str(repo)], check=True)
    subprocess.run(["git", "-C", str(repo), "symbolic-ref", "HEAD", "refs/heads/main"], check=True)
    function = b"def count(value):\n    result = value + 1\n    return result\n"
    with subprocess.Popen(
        ["git", "-C", str(repo), "fast-import", "--quiet"], stdin=subprocess.PIPE
    ) as proc:
        stream = proc.stdin
        stream.write(f"blob\nmark :1\ndata {len(function)}\n".encode() + function + b"\n")
        stream.write(b"commit refs/heads/main\ncommitter Fixture <fixture@example.invalid> "
                     b"1735689600 +0000\ndata 8\nInitial.\n")
        for i in range(count):
            stream.write(f"M 100644 :1 src/group{i // 100:04}/file{i % 100:03}.py\n".encode())
        stream.write(b"\ndone\n")
    if proc.returncode:
        raise RuntimeError("Git fast-import failed.")
    return repo


def measure(binary, count):
    with tempfile.TemporaryDirectory(prefix="fogline-payload-") as directory:
        root = pathlib.Path(directory)
        repo = fixture(root, count)
        start = time.monotonic()
        subprocess.run([binary, "export", str(repo), "--out", str(root/"export")],
                       stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=True)
        elapsed = round(time.monotonic() - start, 3)
        bundle = root/"export"/"bundle"
        samples = {}
        for name in ["manifest", "files", "timeline", "structure"]:
            raw = (bundle/f"{name}.json").read_bytes()
            samples[name] = {"bytes": len(raw),
                             "gzip_reference_bytes": len(gzip.compress(raw, compresslevel=6, mtime=0))}
        manifest = json.loads((bundle/"manifest.json").read_bytes())
        assert manifest["totals"]["files"] == count
        assert manifest["totals"]["lines"] == count * 3
        return {"files": count, "lines": count * 3, "head": manifest["repo"]["head"]["sha"],
                "export_seconds": elapsed, "json": samples,
                "before_first_paint_bytes": sum(samples[k]["bytes"] for k in ("manifest", "files", "timeline")),
                "after_first_paint_structure_bytes": samples["structure"]["bytes"]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--bin", default="target/release/fogline")
    parser.add_argument("--files", type=int, default=100_000)
    args = parser.parse_args()
    print(json.dumps(measure(str(pathlib.Path(args.bin).resolve()), args.files), indent=2))
