#!/usr/bin/env python3
"""Audit Fogline's source-free import and outline data against pinned Git trees."""
import argparse
import ast
from collections import Counter, defaultdict
from functools import lru_cache
import hashlib
from importlib.machinery import FileFinder, SourceFileLoader
from importlib.util import resolve_name
import json
import os
from pathlib import Path
import platform
import re
import subprocess
import tempfile
import tomllib
import warnings

BENCH = Path(__file__).resolve().parent
LANGUAGES = ("JavaScript", "TypeScript", "Python", "Go", "Rust", "Java")
SAMPLE_SIZE = 128  # per repository, per Python / JavaScript / TypeScript stratum


def run(args, **kwargs):
    """Capture subprocess output. A compiler diagnostic can contain source."""
    result = subprocess.run(args, capture_output=True, **kwargs)
    if result.returncode:
        raise RuntimeError(f"{Path(args[0]).name} exited {result.returncode}")
    return result.stdout


def git(repo, *args):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_OPTIONAL_LOCKS="0", GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="")
    return run(["git", "--no-replace-objects", "-C", repo, *args], env=env)


def inventory(repo, pin):
    if git(repo, "rev-parse", "HEAD").decode().strip() != pin:
        raise ValueError(f"{repo.name} must be at the revision in bench/corpus.toml")
    blobs = {}
    for record in git(repo, "ls-tree", "-r", "-z", pin).split(b"\0"):
        if record.startswith((b"100644 blob ", b"100755 blob ")):
            meta, path = record.split(b"\t", 1)
            blobs[path.decode()] = meta.split()[2].decode()
    return blobs


def sample(files, pin, language):
    eligible = [i for i in range(files["n"])
                if language_of(files, i) == language and not files["flags"][i]
                and files["bytes"][i] <= 1024 * 1024]
    def rank(i):
        return hashlib.sha256(f"{pin}:{files['path'][i]}".encode()).digest()
    return sorted(eligible, key=rank)[:SAMPLE_SIZE]


def language_of(files, i):
    lang = files["lang"][i]
    return files["langs"][lang] if lang >= 0 else None


def coverage(files, index):
    result = defaultdict(Counter)
    for i in range(files["n"]):
        language = language_of(files, i)
        if language not in LANGUAGES:
            continue
        totals = result[language]
        totals["inventory"] += 1
        if i not in index:
            totals["excluded"] += 1
            continue
        row = index[i]
        totals["indexed"] += 1
        totals["partial"] += int(row["partial"])
        totals["symbols"] += len(row["symbols"])
        for site in row["imports"]:
            n = len(site["targets"])
            totals["sites"] += 1
            totals["no_target" if not n else "one_target" if n == 1 else "multiple_targets"] += 1
    return dict(sorted(result.items()))


def fixture_files(tmp, files):
    """Inert source and JSON filenames for the native module resolvers."""
    for i, name in enumerate(files["path"]):
        path = Path(name)
        data = path.suffix == ".json" and path.name not in ("package.json", "tsconfig.json")
        if files["flags"][i] or (language_of(files, i) not in LANGUAGES and not data):
            continue
        if path.is_absolute() or any(part in (".", "..", ".git") for part in path.parts):
            raise ValueError("unsafe corpus path")
        dest = tmp / path
        dest.parent.mkdir(parents=True, exist_ok=True)
        if data:
            dest.write_bytes(b"{}")
        else:
            dest.touch()


def compare(counter, actual, expected):
    counter["both"] += len(actual & expected)
    counter["fogline_only"] += len(actual - expected)
    counter["native_only"] += len(expected - actual)


def check_python(repo, pin, tmp, blobs, files, index):
    counts = Counter()
    outlines = Counter()
    paths = files["path"]
    py_projects = [tmp / Path(p).parent for p in blobs if Path(p).name in ("pyproject.toml", "setup.py")]
    # Use FileFinder with .py only. find_spec() receives explicit directories;
    # no sys.path lookup, module import, repository hook or __init__ execution.
    @lru_cache(maxsize=None)
    def locate(root, module):
        directory = root
        for part in module.split("."):
            if directory is None or not part.isidentifier():
                return None
            spec = FileFinder(str(directory), (SourceFileLoader, [".py"])).find_spec(part)
            if spec is None:
                return None
            locations = list(spec.submodule_search_locations or ())
            directory = locations[0] if locations else None
        return Path(spec.origin) if spec.origin else None

    for i in sample(files, pin, "Python"):
        counts["sample_files"] += 1
        path = tmp / paths[i]
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore", SyntaxWarning)
                tree = ast.parse(git(repo, "cat-file", "blob", blobs[paths[i]]))
        except (SyntaxError, ValueError, RecursionError):
            counts["syntax_skipped_files"] += 1
            continue
        native_symbols = {(n.name, n.lineno, n.end_lineno) for n in ast.walk(tree)
                          if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef))}
        row = index.get(i, {"symbols": [], "imports": []})
        emitted = {(s["name"], s["start"], s["end"]) for s in row["symbols"]}
        compare(outlines, emitted, native_symbols)

        project = max((p for p in py_projects if path.is_relative_to(p)),
                      key=lambda p: len(p.parts), default=tmp)
        roots = [project, project / "src"]
        # A regular package root also supplies the name for relative imports.
        folder = path.parent
        while (folder / "__init__.py").is_file():
            folder = folder.parent
        package = ".".join(path.parent.relative_to(folder).parts)
        if package:
            roots.append(folder)
        expected, excluded_lines, ambiguous = set(), set(), set()
        for node in ast.walk(tree):
            if not isinstance(node, (ast.Import, ast.ImportFrom)):
                continue
            if isinstance(node, ast.Import):
                imports = [(n.name, ()) for n in node.names]
            else:
                module = node.module or ""
                if node.level:
                    if not package:
                        counts["relative_without_package"] += 1
                        excluded_lines.add(node.lineno)
                        continue
                    try:
                        module = resolve_name("." * node.level + module, package)
                    except ImportError:
                        counts["invalid_relative_level"] += 1
                        continue
                imports = [(module, [n.name for n in node.names if n.name != "*"])]
            for module, members in imports:
                counts["import_spellings"] += 1
                destinations = set()
                for candidate in [module, *(f"{module}.{n}" for n in members)]:
                    # An explicit relative import has exactly one package anchor.
                    search = [folder] if isinstance(node, ast.ImportFrom) and node.level else roots
                    found = {p for r in search if (p := locate(r, candidate))}
                    if len(found) > 1:
                        ambiguous.add(node.lineno)
                        excluded_lines.add(node.lineno)
                    destinations.update(found)
                if not destinations:
                    counts["without_local_module"] += 1
                expected.update((node.lineno, dest.relative_to(tmp).as_posix())
                                for dest in destinations if dest != path)
        actual = {(site["line"], paths[j]) for site in row["imports"] for j in site["targets"]}
        counts["ambiguous_root_lines"] += len(ambiguous)
        counts["unscored_lines"] += len(excluded_lines)
        compare(counts, {x for x in actual if x[0] not in excluded_lines},
                {x for x in expected if x[0] not in excluded_lines})
    return {"sites": dict(counts), "symbols": dict(outlines)}


def ts_paths(repo, blobs, directory):
    """Accept only data for literal local path substitutions from the nearest tsconfig."""
    key = (directory / "tsconfig.json").as_posix()
    if key not in blobs:
        return {}
    try:
        config = json.loads(git(repo, "cat-file", "blob", blobs[key]))
    except (ValueError, UnicodeDecodeError):
        return {}
    options = config.get("compilerOptions", {})
    base = directory / options.get("baseUrl", ".")
    aliases = {}
    for pattern, substitutions in options.get("paths", {}).items():
        values = [base / s for s in substitutions]
        if values and all(not p.is_absolute() and ".." not in p.parts for p in values):
            aliases[pattern] = ["./" + p.as_posix() for p in values]
    return aliases


def ts_trace(tmp, tsc, names, aliases):
    config = tmp / "fogline-audit.json"
    config.write_text(json.dumps({"files": sorted(names), "compilerOptions": {
        "module": "preserve", "moduleResolution": "bundler", "allowJs": True,
        "noLib": True, "types": [], "noEmit": True, "jsx": "preserve",
        "allowImportingTsExtensions": True, "traceResolution": True, "paths": aliases,
    }}))
    result = subprocess.run([tsc, "--singleThreaded", "--listFilesOnly", "--pretty", "false", "-p", config],
                            cwd=tmp, capture_output=True)
    trace = result.stdout.decode()
    invalid = set()
    for diagnostic in trace.splitlines():
        if "error TS" not in diagnostic:
            continue
        match = re.fullmatch(r"(.+)\(\d+,\d+\): error TS1\d{3}: .*", diagnostic)
        if not match or match[1] not in names:
            raise RuntimeError("unexpected TypeScript compiler diagnostic")
        invalid.add(match[1])
    if result.returncode and not invalid:
        raise RuntimeError("TypeScript failed without a matched input syntax diagnostic")
    start = re.compile(r"^======== Resolving module '(.*)' from '(.*)'\. ========$")
    end = re.compile(r"^======== Module name '(.*)' was successfully resolved to '(.*?)'(?: with Package ID '.*')?\. ========$")
    failed = re.compile(r"^======== Module name '(.*)' was not resolved\. ========$")
    module, source = None, None
    native = defaultdict(set)
    queries = set()
    unresolved = set()
    for line in trace.splitlines():
        if m := start.match(line):
            module, src = m.groups()
            path = Path(src)
            source = path.relative_to(tmp).as_posix() if path.is_relative_to(tmp) else None
        elif source in names and (m := end.match(line)):
            if m[1] != module:
                raise ValueError("unpaired compiler trace")
            queries.add((source, module))
            dest = Path(m[2])
            if dest.is_relative_to(tmp):
                target = dest.relative_to(tmp).as_posix()
                if target != source:
                    native[source].add(target)
            source = None
        elif source in names and (m := failed.match(line)):
            queries.add((source, module))
            unresolved.add((source, module))
            source = None
    return native, queries, unresolved, invalid


def check_ts(repo, pin, tmp, blobs, files, index, tsc):
    paths = files["path"]
    selected = [i for lang in ("TypeScript", "JavaScript") for i in sample(files, pin, lang)]
    groups = defaultdict(set)
    for i in selected:
        name = paths[i]
        (tmp / name).write_bytes(git(repo, "cat-file", "blob", blobs[name]))
        config_root = next((p for p in Path(name).parents if (p / "tsconfig.json").as_posix() in blobs), Path("."))
        groups[config_root].add(name)
    native, queries, unresolved, invalid = {}, set(), set(), set()
    for directory, names in groups.items():
        edges, probes, missing, rejected = ts_trace(tmp, tsc, names, ts_paths(repo, blobs, directory))
        native.update(edges)
        queries.update(probes)
        unresolved.update(missing)
        invalid.update(rejected)
    if selected and not queries:
        raise ValueError("compiler did not report any module resolution queries")
    languages = {p: language_of(files, i) for i, p in enumerate(paths)}
    by_language = {}
    for lang in ("TypeScript", "JavaScript"):
        counts = Counter()
        for i in selected:
            if language_of(files, i) != lang:
                continue
            name = paths[i]
            counts["sample_files"] += 1
            if name in invalid:
                counts["syntax_skipped_files"] += 1
                continue
            actual = {paths[j] for site in index.get(i, {}).get("imports", []) for j in site["targets"]}
            expected = native.get(name, set())
            assets = {p for p in actual - expected if languages.get(p) not in LANGUAGES}
            counts["fogline_only_assets"] += len(assets)
            compare(counts, actual - assets, expected)
        counts["probes"] = sum(1 for p, _ in queries if p not in invalid and languages[p] == lang)
        counts["unresolved"] = sum(1 for p, _ in unresolved if p not in invalid and languages[p] == lang)
        by_language[lang] = dict(counts)
    return by_language


def check_rust_modules(repo, tmp, blobs, files, index, rustfmt):
    # These filenames have the same module parent as a standalone rustfmt input.
    # Each pass exposes one real root. All other module files remain empty, so
    # the native parser can only discover *direct* file-module destinations.
    counts = Counter()
    paths = files["path"]
    config = tmp / "fogline-rustfmt.toml"
    config.write_text("")
    for i, row in index.items():
        name = paths[i]
        if language_of(files, i) != "Rust" or Path(name).name not in ("lib.rs", "main.rs", "mod.rs"):
            continue
        path = tmp / name
        body = git(repo, "cat-file", "blob", blobs[name])
        lines = body.decode().splitlines()
        path.write_bytes(body)
        result = subprocess.run([rustfmt, "--edition", "2024", "--emit", "stdout", "--config-path", config, path],
                                capture_output=True, cwd=tmp)
        path.write_bytes(b"")
        counts["sample_files"] += 1
        if result.returncode:
            counts["native_skipped_files"] += 1
            continue
        prefix = str(tmp) + os.sep
        visited = {line[len(prefix):-1] for line in result.stdout.decode().splitlines()
                   if line.startswith(prefix) and line.endswith(".rs:")}
        if name not in visited:
            raise ValueError("rustfmt did not identify its input file")
        visited.remove(name)
        # Simple out-of-line declarations have their own physical line. This
        # keeps use/import sites out of the comparison even on the same file.
        declarations = {line for line, text in enumerate(lines, 1)
                        if re.fullmatch(r"\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(?:r#)?\w+\s*;\s*(?://.*)?", text)}
        actual = {paths[j] for site in row["imports"] if site["line"] in declarations for j in site["targets"]}
        counts["declarations"] += len(declarations)
        compare(counts, actual, visited)
    return dict(counts)


def go_toolchain(go, scratch):
    """Compile only our standard-library helper. Keep every Go cache temporary."""
    if not go:
        return None
    env = {k: v for k, v in os.environ.items() if not k.startswith(("GO", "CGO"))}
    env.update(GOPROXY="off", GOSUMDB="off", GOENV="off", GOWORK="off", GOTOOLCHAIN="local",
               GO111MODULE="off", CGO_ENABLED="0", GOCACHE=str(scratch / "cache"), GOPATH=str(scratch / "gopath"))
    telemetry = scratch / "telemetry"
    telemetry.mkdir()
    (telemetry / "mode").write_text("off\n")
    env["TEST_TELEMETRY_DIR"] = str(telemetry)
    helper = scratch / "go-structure-audit"
    run([go, "build", "-o", helper, BENCH / "GoStructureAudit.go"], cwd=scratch, env=env)
    return go, helper, env


def check_go(repo, tmp, blobs, files, index, toolchain):
    if not toolchain:
        return {"status": "not run (pass --go)"}
    go, helper, env = toolchain
    paths = files["path"]
    selected = [i for i in range(files["n"]) if language_of(files, i) == "Go" and not files["flags"][i]]
    if not selected:
        return {"sites": {"sample_files": 0}, "symbols": {}}
    gopath = tmp / "go-fixture"
    modules = {}
    for name, blob in blobs.items():
        if Path(name).name != "go.mod":
            continue
        # Let the Go command read the module directive from a pinned manifest.
        # Only -json is requested; repo tools, dependencies and hooks never run.
        manifest = tmp / "fogline-audit.mod"
        manifest.write_bytes(git(repo, "cat-file", "blob", blob))
        module = json.loads(run([go, "mod", "edit", "-json", manifest], cwd=tmp, env=env))["Module"]["Path"]
        prefix = Path(module)
        if prefix.is_absolute() or not prefix.parts or ".." in prefix.parts:
            raise ValueError("invalid Go module path")
        modules[Path(name).parent] = prefix
    inputs = {}
    for i in selected:
        path = Path(paths[i])
        root = next((r for r in path.parents if r in modules), None)
        dest = gopath / "src" / modules[root] / path.relative_to(root) if root is not None else tmp / "loose-go" / path
        if str(dest) in inputs:
            raise ValueError("Go module paths collide in the corpus")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(git(repo, "cat-file", "blob", blobs[paths[i]]))
        inputs[str(dest)] = i
    result = json.loads(run([helper, gopath], input=json.dumps(inputs).encode(), cwd=tmp, env=env))
    counts = Counter(sample_files=len(selected), modules=len(modules))
    outlines = Counter()
    for i in selected:
        row = result[str(i)]
        counts[row["Status"] + "_files"] += 1
        if row["Status"] != "active":
            continue
        expected = set()
        for site in row["Sites"] or []:
            counts["sites"] += 1
            counts[site["Kind"] + "_sites"] += 1
            expected.update((site["Line"], target) for target in site["Targets"] or [])
        indexed = index.get(i, {"symbols": [], "imports": []})
        actual = {(site["line"], target) for site in indexed["imports"] for target in site["targets"]}
        compare(counts, actual, expected)
        compare(outlines, {(s["name"], s["start"], s["end"]) for s in indexed["symbols"]},
                {(s["Name"], s["Start"], s["End"]) for s in row["Symbols"] or []})
    return {"sites": dict(counts), "symbols": dict(outlines)}


def check_java(repo, pin, tmp, blobs, files, index):
    ids = sample(files, pin, "Java")
    # The corpus has only three Java files. Local attribution requires all
    # their declarations, so refuse a partial index for a future larger pin.
    if len(ids) != sum(language_of(files, i) == "Java" and not files["flags"][i] for i in range(files["n"])):
        raise ValueError("Java check requires all eligible source files")
    if not ids:
        return {}
    paths = files["path"]
    for i in ids:
        (tmp / paths[i]).write_bytes(git(repo, "cat-file", "blob", blobs[paths[i]]))
    args = ["java", "--class-path", str(tmp), BENCH / "StructureAudit.java", *(paths[i] for i in ids)]
    output = run(args, cwd=tmp).decode()
    symbols, edges, sites, invalid = defaultdict(set), defaultdict(set), defaultdict(set), set()
    for line in output.splitlines():
        kind, path, *rest = line.split("\t")
        if kind == "symbol":
            symbols[path].add((rest[0], int(rest[1]), int(rest[2])))
        elif kind == "edge":
            edges[path].add((int(rest[0]), rest[1]))
        elif kind == "site":
            sites[path].add(int(rest[0]))
        elif kind == "invalid":
            invalid.add(path)
        else:
            raise ValueError("unexpected Java audit output")
    counts, outlines = Counter(), Counter()
    for i in ids:
        path = paths[i]
        counts["sample_files"] += 1
        if path in invalid:
            counts["syntax_skipped_files"] += 1
            continue
        row = index.get(i, {"symbols": [], "imports": []})
        actual = {(site["line"], paths[j]) for site in row["imports"] for j in site["targets"]}
        compare(counts, actual, edges[path])
        compare(outlines, {(s["name"], s["start"], s["end"]) for s in row["symbols"]}, symbols[path])
        counts["sites"] += len(sites[path])
        counts["without_local_type"] += len(sites[path] - {line for line, _ in edges[path]})
    return {"sites": dict(counts), "symbols": dict(outlines)}


def audit(name, pin, corpus, binary, tsc, rustfmt, go):
    repo = corpus / name
    blobs = inventory(repo, pin)
    with tempfile.TemporaryDirectory(prefix="fogline-map-audit-") as tmp:
        tmp = Path(tmp).resolve()
        out = tmp / "map"
        run([binary, "export", "--history", "none", "--out", out, repo])
        bundle = out / "bundle"
        files = json.loads((bundle / "files.json").read_bytes())
        structure = json.loads((bundle / "structure.json").read_bytes())
        if structure["head"] != pin:
            raise ValueError("stale sidecar")
        index = {row["id"]: row for row in structure["files"]}
        tree = tmp / "inputs"
        tree.mkdir()
        fixture_files(tree, files)
        return {
            "pin": pin, "inventory": files["n"], "coverage": coverage(files, index),
            "python": check_python(repo, pin, tree, blobs, files, index),
            "go_build": check_go(repo, tree, blobs, files, index, go),
            "rust_modules": check_rust_modules(repo, tree, blobs, files, index, rustfmt),
            "jdk": check_java(repo, pin, tree, blobs, files, index),
            "typescript_compiler": check_ts(repo, pin, tree, blobs, files, index, tsc),
        }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--corpus", type=Path, default=BENCH / "repos")
    parser.add_argument("--bin", type=Path, default=BENCH.parent / "target/release/fogline")
    parser.add_argument("--tsc", type=Path, default=BENCH.parent / "packages/viewer/node_modules/.bin/tsc")
    parser.add_argument("--rustfmt", default="rustfmt")
    parser.add_argument("--go", type=Path, help="optional path to a Go SDK binary for native package resolution")
    args = parser.parse_args()
    pins = tomllib.loads((BENCH / "corpus.toml").read_text())
    tsc = args.tsc.resolve()
    with tempfile.TemporaryDirectory(prefix="fogline-go-audit-") as scratch:
        go = go_toolchain(args.go.resolve() if args.go else None, Path(scratch).resolve())
        print(json.dumps({
            "rustfmt": run([args.rustfmt, "--version"]).decode().strip(),
            "jdk": run(["java", "--version"]).decode().splitlines()[0],
            "go": run([go[0], "env", "GOVERSION"], env=go[2]).decode().strip() if go else None,
            "python": platform.python_version(), "typescript": run([tsc, "--version"]).decode().strip(),
            "sample_limit_per_repo_language": SAMPLE_SIZE,
            "repositories": {name: audit(name, pin, args.corpus.resolve(), args.bin.resolve(), tsc, args.rustfmt, go)
                             for name, pin in sorted(pins.items())},
        }, indent=2))
