"""Time fresh loopback processes and verify the negotiated map bytes."""
import argparse
import gzip
import hashlib
import json
import os
import pathlib
import subprocess
import tempfile
import time
import urllib.request


def get(url, coding, method="GET"):
    req = urllib.request.Request(url, headers={"Accept-Encoding": coding}, method=method)
    with urllib.request.urlopen(req, timeout=240) as resp:
        return resp.read(), resp.headers


def sample(binary, repo, cache, payload):
    env = {**os.environ, "KENMAP_CACHE_DIR": str(cache)}
    begin = time.monotonic()
    proc = subprocess.Popen([binary, "open", str(repo), "--no-browser", "--json", "--port", "0"],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env)
    try:
        ready = proc.stdout.readline()
        if not ready:
            raise RuntimeError(proc.stderr.read().strip())
        url = json.loads(ready)["url"] + "bundle/"
        start = time.monotonic()
        result = {"listen_ms": round((start - begin) * 1000)}
        names = ("manifest", "files", "timeline", "structure", "surviving", "land") if payload else ("surviving", "land")
        result["json"] = {}
        for name in names:
            href = url + name + ".json"
            then = time.monotonic()
            body, response = get(href, "gzip")
            elapsed = round((time.monotonic() - then) * 1000)
            ready_ms = round((time.monotonic() - begin) * 1000)
            coding = response.get("Content-Encoding", "identity")
            raw = gzip.decompress(body) if coding == "gzip" else body
            digest = hashlib.sha256(raw).hexdigest()
            if payload:
                original, identity = get(href, "identity")
                assert original == raw and identity.get("Content-Encoding") is None
                empty, headers = get(href, "gzip", "HEAD")
                assert not empty and int(headers["Content-Length"]) == len(body)
                if name != "manifest":
                    assert response.get("Vary") == "Accept-Encoding"
                assert response.get("Cache-Control") == "no-store"
            # ready_ms counts from the start of the command, which is what a
            # person waits for. Surviving is asked first, so on a repository
            # with marks its request runs the trace that land then reuses.
            result["json"][name] = {"ms": elapsed, "ready_ms": ready_ms, "coding": coding, "wire_bytes": len(body),
                                    "decoded_bytes": len(raw), "sha256": digest}
        result["cache_bytes"] = sum(p.stat().st_size for p in cache.rglob("*") if p.is_file())
        return result
    finally:
        proc.terminate()
        proc.wait(timeout=10)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--bin", default="target/release/kenmap")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--repo", type=pathlib.Path)
    group.add_argument("--synthetic-files", type=int)
    parser.add_argument("--runs", default=2, type=int)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="kenmap-scale-open-") as directory:
        root = pathlib.Path(directory)
        if args.repo is None:
            import runpy
            fixture = runpy.run_path(str(pathlib.Path(__file__).with_name("scale-payload.py")))["fixture"]
            repo = fixture(root, args.synthetic_files)
        else:
            repo = args.repo.resolve()
        binary = str(pathlib.Path(args.bin).resolve())
        samples = [sample(binary, repo, root/"cache", args.synthetic_files is not None)
                   for _ in range(args.runs)]
        for name in ("surviving", "land"):
            assert len({s["json"][name]["sha256"] for s in samples}) == 1
        print(json.dumps({"head": subprocess.check_output(["git", "-C", str(repo), "rev-parse", "HEAD"],
                                                         text=True).strip(), "samples": samples}, indent=2))
