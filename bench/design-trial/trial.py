"""Prepare and serve the three designs compared in ADR-0007. Python 3.11+."""
import argparse
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import subprocess
import tempfile
import tomllib
from urllib.parse import parse_qs, urlsplit

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
DATA = ROOT / "target/design-trial/data"
CHECKOUTS = ROOT / "bench/repos"
PINS = tomllib.loads((ROOT / "bench/corpus.toml").read_text())
D3 = ROOT / "packages/viewer/spike/node_modules/d3-hierarchy/dist/d3-hierarchy.min.js"
COLUMNS = ("path", "lines", "commits", "last_at", "surviving_agent", "surviving_automation")
GENERATED_GRAMMAR = re.compile(r"(?:^|/)grammars/[^/]+/(?:src/)?(?:parser\.c|node-types\.json|grammar\.json)$")
# The trial omits binary, generated, vendored, and symlink entries (bundle v0).
EXCLUDED_FLAGS = 0b1111
PREVIEW_LINES = 180
PREVIEW_BYTES = 2 * 1024 * 1024


def prepare():
    DATA.mkdir(parents=True, exist_ok=True)
    binary = ROOT / "target/release/fogline"
    for name, expected_sha in PINS.items():
        repo = CHECKOUTS / name
        with tempfile.TemporaryDirectory(dir=DATA.parent) as directory:
            output = Path(directory) / "bundle"
            subprocess.run([binary, "scan", repo, "--out", output], check=True)
            manifest = json.loads((output / "manifest.json").read_text())
            if manifest["repo"]["head"]["sha"] != expected_sha:
                raise SystemExit(f"{name}: scan is not at the commit in bench/corpus.toml")
            files = json.loads((output / "files.json").read_text())
            visible = [
                i for i, path in enumerate(files["path"])
                if not files["flags"][i] & EXCLUDED_FLAGS and not GENERATED_GRAMMAR.search(path)
            ]
            data = {k: [files[k][i] for i in visible] for k in COLUMNS}
            data.update(head=expected_sha, repo=name, hidden=len(files["path"]) - len(visible))
            snapshot = Path(directory) / "snapshot.json"
            snapshot.write_text(json.dumps(data, separators=(",", ":")))
            snapshot.replace(DATA / f"{name}.json")
            print(f"{name} · {expected_sha[:8]} · {len(visible):,} visible files", flush=True)


class TrialHandler(BaseHTTPRequestHandler):
    def __init__(self, *args, assets, visible, **kwargs):
        self.assets = assets
        self.visible = visible
        super().__init__(*args, **kwargs)

    def do_GET(self):
        if self.headers.get("Host") not in {
            f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}"
        }:
            self.send_error(403)
            return
        url = urlsplit(self.path)
        if url.path == "/source":
            if self.headers.get("X-Fogline-Read") != "preview":
                self.send_error(403)
                return
            params = parse_qs(url.query)
            repo = params.get("repo", [""])[0]
            path = params.get("path", [""])[0]
            if repo not in self.visible or path not in self.visible[repo]:
                self.send_error(404)
                return
            blob = f"{PINS[repo]}:{path}"
            command = ["git", "--no-replace-objects", "-C", str(CHECKOUTS / repo), "cat-file"]
            try:
                size = int(subprocess.check_output([*command, "-s", blob], stderr=subprocess.DEVNULL))
                if size > PREVIEW_BYTES:
                    self.send_error(413, "File exceeds the local preview size limit")
                    return
                source = subprocess.check_output([*command, "blob", blob], stderr=subprocess.DEVNULL)
            except subprocess.CalledProcessError:
                self.send_error(404)
                return
            lines = source.decode("utf8", "replace").splitlines()
            content = json.dumps({"text": "\n".join(lines[:PREVIEW_LINES]), "total": len(lines)}).encode()
            kind = "application/json"
        elif url.path in self.assets:
            asset, kind = self.assets[url.path]
            content = asset.read_bytes()
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(content)


def serve(port):
    assets = {
        "/": (HERE / "index.html", "text/html"),
        "/app.js": (HERE / "app.js", "text/javascript"),
        "/design.css": (HERE / "design.css", "text/css"),
        "/d3.js": (D3, "text/javascript"),
    }
    if not D3.is_file():
        raise SystemExit("Install the workspace's pnpm dependencies first.")
    visible = {}
    for name, expected_sha in PINS.items():
        path = DATA / f"{name}.json"
        if not path.is_file():
            raise SystemExit("Run trial.py prepare first.")
        data = json.loads(path.read_text())
        if (data["repo"], data["head"]) != (name, expected_sha):
            raise SystemExit(f"Stale {name} metadata. Run trial.py prepare again.")
        visible[name] = set(data["path"])
        assets[f"/data/{name}.json"] = (path, "application/json")
    handler = partial(TrialHandler, assets=assets, visible=visible)
    with ThreadingHTTPServer(("127.0.0.1", port), handler) as server:
        print(f"Design trial at http://127.0.0.1:{server.server_port}/", flush=True)
        server.serve_forever()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    command = parser.add_subparsers(dest="command", required=True)
    command.add_parser("prepare", help="Generate metadata for the pinned checkouts")
    command.add_parser("serve", help="Open a loopback server").add_argument("--port", type=int, default=4797)
    args = parser.parse_args()
    if args.command == "prepare":
        prepare()
    else:
        serve(args.port)
