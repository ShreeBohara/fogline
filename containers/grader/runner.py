"""Unpack pinned regular Git blobs inside the container and run a selected test."""
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path("/work/tree")
PROBE = "FOGLINE_COVERAGE_PROBE"
WIRE = sys.stdin.buffer


def read_exact(size):
    result = WIRE.read(size)
    if len(result) != size:
        raise ValueError("incomplete snapshot")
    return result


def inside(name):
    path = Path(name)
    if path.is_absolute() or ".." in path.parts or "\\" in name or "\x00" in name:
        raise ValueError("invalid snapshot path")
    return ROOT / path


def unpack():
    # The stream starts with a bounded JSON invocation, followed by regular
    # file records. No filesystem links, device files or Git metadata cross.
    header = WIRE.readline(65537)
    if not header.endswith(b"\n") or len(header) > 65536:
        raise ValueError("invalid invocation")
    spec = json.loads(header)
    ROOT.mkdir()
    while True:
        n, size = struct.unpack(">IQ", read_exact(12))
        if n == 0:
            break
        if n > 8192 or size > 256 * 1024 * 1024:
            raise ValueError("invalid snapshot entry")
        path = inside(read_exact(n).decode("utf-8"))
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as out:
            remaining = size
            while remaining:
                chunk = read_exact(min(remaining, 65536))
                out.write(chunk)
                remaining -= len(chunk)
    # The selected edit replaces exactly one tracked regular file.
    if spec.get("edit") is not None:
        target = inside(spec["edit"])
        if not target.is_file():
            raise ValueError("edit target absent")
        with target.open("wb") as out:
            size = struct.unpack(">I", read_exact(4))[0]
            if size > 4 * 1024 * 1024:
                raise ValueError("oversized edit")
            out.write(read_exact(size))
    return spec


def unavailable(reason):
    return {"outcome": "unavailable", "reason": reason}


def setup_problem(text, fallback):
    # Only fixed messages cross the container boundary. Framework diagnostics
    # can contain local paths, test source, environment values and ANSI codes.
    text = text.lower()
    if any(marker in text for marker in ("modulenotfounderror", "cannot find module",
            "no module named", "cannot find package", "failed to resolve import")):
        return unavailable("A dependency is missing from the offline grader.")
    if any(marker in text for marker in ("improperlyconfigured", "settings are not configured",
            "apps aren't loaded", "validationerror", "connectionrefusederror")):
        return unavailable("The project requires additional test configuration or services.")
    return unavailable(fallback)


def run(spec):
    cwd = inside(spec["cwd"])
    target = spec["path"]
    selector = spec.get("selector")
    test_path = inside(str(Path(spec["cwd"]) / target))
    if not test_path.is_file() or target.startswith("-"):
        raise ValueError("test file absent")
    out = Path("/tmp/result")
    if spec["runner"] in ("jest", "vitest"):
        modules = ROOT / "node_modules"
        if not modules.exists():
            modules.symlink_to("/opt/fogline/node_modules", target_is_directory=True)
    if spec["runner"] == "pytest":
        args = ["/usr/local/bin/python3", "-m", "pytest", "-q", "--disable-warnings",
                "-o", "addopts=", "--junitxml=" + str(out), target + ("::" + selector if selector else "")]
        # Use the selected project's conftest by default. A validated profile
        # may isolate self-contained unit tests from unrelated service setup.
        if spec.get("isolated"):
            args.insert(3, "--noconftest")
        elif (cwd == ROOT and selector and target.startswith("tests/")
              and all((ROOT / name).is_file() for name in
                      ("tests/runtests.py", "tests/test_sqlite.py", "django/__init__.py"))):
            args = ["/usr/local/bin/python3", "-I", "/opt/fogline/django_tests.py", target, selector]
    elif spec["runner"] == "vitest":
        # Vite writes a compiled copy beside its input config. Keep this in tmpfs.
        config = Path("/tmp/fogline-vitest.config.mjs")
        config.write_bytes(Path("/opt/fogline/vitest.config.mjs").read_bytes())
        args = ["/usr/local/bin/node", "/opt/fogline/node_modules/vitest/vitest.mjs",
                "run", "--config", str(config), "--reporter=json",
                "--outputFile=" + str(out)]
        if selector:
            args.extend(["-t", selector])
        args.append("./" + target)
    elif spec["runner"] == "jest":
        config = {"rootDir": str(cwd), "cacheDirectory": "/tmp/fogline-jest",
                  "testEnvironment": "node",
                  "transform": {r"^.+\.[cm]?[jt]sx?$": "/opt/fogline/jest-transform.cjs"}}
        args = ["/usr/local/bin/node", "/opt/fogline/node_modules/jest/bin/jest.js",
                "--config", json.dumps(config), "--runInBand", "--runTestsByPath",
                "--json", "--outputFile=" + str(out)]
        if selector:
            args.extend(["--testNamePattern", selector])
        args.append(str(test_path))
    else:
        raise ValueError("unknown test runner")
    env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/tmp", "CI": "1",
           "PYTHONPATH": str(cwd) + os.pathsep + str(ROOT), "PYTHONDONTWRITEBYTECODE": "1",
           "REPOS_DIR": "/tmp/repos", "TZ": "UTC"}
    with tempfile.TemporaryFile() as diagnostic:
        completed = subprocess.run(args, cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                   stdout=diagnostic, stderr=diagnostic, timeout=30)
        diagnostic.seek(0)
        excerpt = diagnostic.read(65536).decode(errors="replace")
    if not out.is_file() or out.stat().st_size > 4 * 1024 * 1024:
        return setup_problem(excerpt, "The test framework stopped before producing its report.")
    if spec["runner"] == "pytest":
        cases = ET.parse(out).findall(".//testcase")
        names = [(c.get("classname"), c.get("name")) for c in cases if c.find("skipped") is None]
        errors = any(c.find("error") is not None for c in cases)
        failures = [c.find("failure") for c in cases if c.find("failure") is not None]
        failed = len(failures)
        passed = sum(all(c.find(tag) is None for tag in ("failure", "skipped", "error")) for c in cases)
        probe = any(PROBE in (f.get("message") or "") for f in failures)
    else:
        report = json.loads(out.read_text())
        suites = report["testResults"]
        assertions = [a for suite in suites for a in suite.get("assertionResults", [])]
        names = [(suite.get("name"), a.get("fullName") or [a.get("ancestorTitles"), a.get("title")])
                 for suite in suites for a in suite.get("assertionResults", [])
                 if a.get("status") in ("passed", "failed")]
        failures = [a for a in assertions if a["status"] == "failed"]
        passed = sum(a["status"] == "passed" for a in assertions)
        failed = len(failures)
        errors = any(s["status"] == "failed" and not any(a["status"] == "failed"
                     for a in s.get("assertionResults", [])) for s in suites)
        probe = any(PROBE in msg for a in failures for msg in a.get("failureMessages", []))
    if errors:
        return setup_problem(excerpt, "The project test failed during collection or setup.")
    if not names:
        return unavailable("The selected project test did not run or was skipped.")
    if len(names) != 1:
        return {"outcome": "unavailable", "reason": "The selector did not identify one executed project test."}
    identity = hashlib.sha256(json.dumps(names[0], sort_keys=True).encode()).hexdigest()
    if not errors and completed.returncode == 0 and passed and not failed:
        outcome = "passed"
    elif not errors and completed.returncode == 1 and failed:
        outcome = "failed"
    else:
        outcome = "unavailable"
    return {"outcome": outcome, "passed": passed, "failed": failed, "probe": probe, "case": identity}


if __name__ == "__main__":
    try:
        verdict = run(unpack())
    except subprocess.TimeoutExpired:
        verdict = {"outcome": "unavailable", "reason": "The selected test exceeded 30 seconds."}
    except (OSError, ValueError, KeyError, ET.ParseError):
        verdict = {"outcome": "unavailable", "reason": "The selected test could not produce a usable report."}
    print(json.dumps(verdict))
