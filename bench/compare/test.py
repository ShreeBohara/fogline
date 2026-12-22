#!/usr/bin/env python3
"""Exercise the comparison against real Git and the packaged export command."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
from build import build, publish

BINARY = str(Path(os.environ.get("FOGLINE_BIN", "target/release/fogline")).resolve())
SOURCE = "private_fixture_leaf_d8027e49"
IDENTITY = "fixture-person@fogline.invalid"


def inventory(repo):
    return {p.relative_to(repo): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in repo.rglob("*") if p.is_file()}


class Comparison(unittest.TestCase):
    def test_concurrent_destination_claim_preserves_even_an_empty_directory(self):
        stage = self.root / "stage"
        stage.mkdir()
        (stage / "index.html").write_text("complete")
        output = self.root / "claimed"
        output.mkdir()
        with self.assertRaises(FileExistsError):
            publish(stage, output)
        self.assertEqual(list(output.iterdir()), [])
        self.assertTrue((stage / "index.html").is_file())

    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.repo = self.root / "project"
        self.repo.mkdir()
        self.git("init", "-q")
        self.git("config", "user.name", "Fixture identity")
        self.git("config", "user.email", IDENTITY)
        self.git("config", "commit.gpgsign", "false")
        self.git("config", "core.autocrlf", "false")
        # No background maintenance: since git 2.55 its lock file can outlive the
        # commit that started it, and go while two inventories are compared.
        self.git("config", "maintenance.auto", "false")
        self.git("config", "core.hooksPath", str(self.root / "no-hooks"))
        self.old = "original\tname.txt"
        self.new = "new\nname.txt"
        (self.repo / self.old).write_text("\n".join([SOURCE + "1", SOURCE + "2", SOURCE + "3"]) + "\n")
        (self.repo / "gone.txt").write_text("removed_line\n")
        self.git("add", ".")
        self.git("commit", "-qm", "Initial")
        self.base = self.git("rev-parse", "HEAD")
        self.git("mv", self.old, self.new)
        with (self.repo / self.new).open("a") as f:
            f.write(SOURCE + "4\n")
        self.git("rm", "--quiet", "gone.txt")
        (self.repo / "new.txt").write_text("first\nsecond\n")
        (self.repo / "blob.bin").write_bytes(b"x\0y")
        self.git("add", ".")
        self.git("commit", "-qm", "Change\n\nCo-authored-by: Claude <noreply@anthropic.com>")
        self.head = self.git("rev-parse", "HEAD")

    def git(self, *args):
        return subprocess.check_output(["git", "-C", str(self.repo), *args]).decode().strip()

    def test_renamed_file_retains_its_mixed_origins(self):
        # A dirty checkout must affect neither endpoint.
        (self.repo / self.new).write_text("working tree marker")
        (self.repo / "untracked.txt").write_text("untracked marker")
        before = inventory(self.repo)
        out = self.root / "out"
        data = build(self.repo, self.base, self.head, out, BINARY)
        self.assertEqual(json.loads((out / "comparison.json").read_bytes()), data)
        rows = {r["after"] or r["before"]: r for r in data["changes"]}
        self.assertEqual(len(rows), 4)
        moved = rows[self.new]
        self.assertEqual((moved["kind"], moved["before"], moved["added"], moved["removed"]),
                         ("R", self.old, 1, 0))
        self.assertEqual((moved["base"]["lines"], moved["base"]["agent"]), (3, 0))
        self.assertEqual((moved["head"]["lines"], moved["head"]["agent"]), (4, 1))
        self.assertEqual(rows["gone.txt"]["kind"], "D")
        self.assertIsNone(rows["gone.txt"]["head"])
        self.assertEqual(rows["new.txt"]["head"]["agent"], 2)
        self.assertIsNone(rows["blob.bin"]["added"])
        self.assertIsNone(rows["blob.bin"]["head"]["lines"])
        self.assertEqual(inventory(self.repo), before)
        for which, sha in [("base", self.base), ("head", self.head)]:
            manifest = json.loads((out / which / "bundle/manifest.json").read_bytes())
            self.assertEqual(manifest["repo"]["head"]["sha"], sha)
            self.assertFalse(manifest["options"].get("source", False))
            self.assertFalse((out / which / "bundle/source").exists())
        for file in out.rglob("*"):
            if file.is_file():
                for marker in [SOURCE, IDENTITY, "Fixture identity", "working tree marker", "untracked marker"]:
                    self.assertNotIn(marker.encode(), file.read_bytes(), str(file))

    def test_branch_comparison_resolves_the_merge_base(self):
        self.git("checkout", "-qb", "other", self.base)
        (self.repo / "only-in-other.txt").write_text("one\n")
        self.git("add", ".")
        self.git("commit", "-qm", "Other side")
        requested = self.git("rev-parse", "HEAD")
        data = build(self.repo, "other", self.head, self.root / "pr", BINARY, merge_base=True)
        self.assertEqual((data["requestedBase"], data["base"]), (requested, self.base))
        self.assertFalse(any(row["before"] == "only-in-other.txt" for row in data["changes"]))
        empty = build(self.repo, self.head, self.head, self.root / "empty", BINARY)
        self.assertEqual(empty["changes"], [])

    def test_identical_blob_from_divergent_histories_changes_provenance(self):
        self.git("checkout", "-qb", "alternate", self.base)
        (self.repo / "new.txt").write_text("first\nsecond\n")
        self.git("add", ".")
        self.git("commit", "-qm", "Independent addition")
        data = build(self.repo, "alternate", self.head, self.root / "divergent", BINARY)
        row = next(r for r in data["changes"] if r["after"] == "new.txt")
        self.assertEqual((row["kind"], row["added"], row["removed"]), ("P", 0, 0))
        self.assertEqual((row["base"]["agent"], row["head"]["agent"]), (0, 2))

    def test_destination_and_failure_are_safe(self):
        outside = self.root / "outside"
        outside.mkdir()
        existing = outside / "exists"
        existing.mkdir()
        (existing / "keep").write_text("a")
        with self.assertRaisesRegex(ValueError, "new directory"):
            build(self.repo, self.base, self.head, existing, BINARY)
        self.assertEqual((existing / "keep").read_text(), "a")
        with self.assertRaisesRegex(ValueError, "outside"):
            build(self.repo, self.base, self.head, self.repo / "out", BINARY)
        with self.assertRaises(ValueError):
            build(self.repo, self.base, "no-such-ref", outside / "out", BINARY)
        with self.assertRaises(OSError):
            build(self.repo, self.base, self.head, outside / "out", str(self.root / "no-fogline"))
        self.assertEqual(list(outside.iterdir()), [existing])
        linked = self.root / "linked"
        self.git("worktree", "add", "--quiet", "--detach", str(linked), self.base)
        with self.assertRaisesRegex(ValueError, "outside"):
            build(self.repo, self.base, self.head, linked / "out", BINARY)


if __name__ == "__main__":
    unittest.main()
