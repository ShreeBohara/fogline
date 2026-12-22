//! The review queue consumes the original on-disk receipt format without
//! migration, and practice follows the code: across squash merges, amended
//! commits, linked worktrees and fresh clones of the same repository.
use fogline_testkit::{Identity, RepoBuilder};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[test]
fn existing_receipts_schedule_by_exact_function_and_distinct_utc_days() {
    let builder = RepoBuilder::new().unwrap();
    builder
        .write("parser.rs", "one\ntwo\nthree\nfour\nfive\n")
        .unwrap();
    let head = builder
        .commit(
            Identity {
                name: "Fixture",
                email: "fixture@example.invalid",
            },
            1_700_000_000,
            "root",
        )
        .unwrap();
    let fixture = builder.finish().unwrap();
    let blob = fixture.git(["rev-parse", "HEAD:parser.rs"]).unwrap();
    let local = tempfile::tempdir().unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let dir = local
        .path()
        .join("proofs")
        .join(
            Sha256::digest(root.as_os_str().as_encoded_bytes())
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>(),
        )
        .join(&head);
    fs::create_dir_all(&dir).unwrap();
    let today = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        / 86400;
    let old = 15_000;
    let record = |name: &str, first: usize, last: usize, recorded: u64, blob: &str| {
        let r = json!({"head":head,"path":"parser.rs","blob":blob,"symbol":"parse",
            "first":first,"last":last,"kind":"predict","test":"tests/parser.rs",
            "selector":null,"passed_tests":1,"recorded_at":recorded,"image":"sha256:fixture"});
        fs::write(dir.join(name), serde_json::to_vec(&r).unwrap()).unwrap();
    };
    record("old.json", 1, 3, old * 86400, &blob);
    record("same-day.json", 1, 3, old * 86400 + 100, &blob);
    record("next-day.json", 1, 3, (old + 5) * 86400, &blob);
    record("other-function.json", 3, 4, today * 86400, &blob);
    record("changed.json", 3, 4, today * 86400, "different-blob");
    record("past-end.json", 4, 6, today * 86400, &blob);
    let before = fixture.snapshot().unwrap();
    let run = |args: &[&str]| -> Value {
        let output = Command::new(env!("CARGO_BIN_EXE_fogline"))
            .args(args)
            .arg("--repo")
            .arg(&root)
            .env("FOGLINE_STATE_DIR", local.path())
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        serde_json::from_slice(&output.stdout).unwrap()
    };
    let due = run(&["reviews", "--json"]);
    let all = run(&["reviews", "--all", "--json"]);
    assert_eq!(due["head"], head);
    assert_eq!(due["scheduler"], "FSRS-7");
    assert_eq!(due["reviews"].as_array().unwrap().len(), 1);
    assert_eq!(due["reviews"][0]["reviewed_days"], 2);
    let fsrs = fsrs::FSRS::default();
    let first = fsrs.next_states(None, 0.9, 0).unwrap().good;
    let second = fsrs.next_states(Some(first.memory), 0.9, 5).unwrap().good;
    let next = old + 5 + second.interval.round().max(1.0) as u64;
    let (year, month, day) = fogline_core::bundle::utc_date((next * 86400) as i64);
    assert_eq!(
        due["reviews"][0]["due_date"],
        format!("{year:04}-{month:02}-{day:02}")
    );
    assert_eq!(all["reviews"].as_array().unwrap().len(), 2);
    assert_eq!(all["reviews"][1]["due"], false);
    let who = run(&["who", "parser.rs"]);
    // Valid evidence covers [1,3] and [3,4], including one shared line.
    assert_eq!(who["verified_lines"], 4);
    assert_eq!(who["evidence_score"], 0.8);
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 6);
    assert!(fixture.snapshot().unwrap() == before);
}

#[test]
fn identical_source_and_test_carry_practice_to_any_revision() {
    let builder = RepoBuilder::new().unwrap();
    let author = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    builder
        .write("total.py", "def total(a, b):\n    return a + b\n")
        .unwrap();
    builder
        .write("test_total.py", "assert total(2, 3) == 5\n")
        .unwrap();
    let first = builder.commit(author, 1700000000, "Add total").unwrap();
    builder.write("README.md", "How to add\n").unwrap();
    let docs = builder
        .commit(author, 1700000010, "Document addition")
        .unwrap();
    builder
        .write("test_total.py", "assert total(1, 3) == 4\n")
        .unwrap();
    let new_test = builder
        .commit(author, 1700000020, "Change the assertions")
        .unwrap();
    builder
        .write("test_total.py", "assert total(2, 3) == 5\n")
        .unwrap();
    builder
        .write("total.py", "def total(a, b):\n    return b + a\n")
        .unwrap();
    let new_source = builder
        .commit(author, 1700000030, "Change implementation")
        .unwrap();
    let fixture = builder.finish().unwrap();
    let root = fixture.path().canonicalize().unwrap();
    let local = tempfile::tempdir().unwrap();
    let repo_key = Sha256::digest(root.as_os_str().as_encoded_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    let state = local.path().join("proofs").join(repo_key);
    let emit = |revision: &str| {
        let dir = state.join(revision);
        fs::create_dir_all(&dir).unwrap();
        let record = json!({
            "head":revision, "path":"total.py", "symbol":"total", "first":1, "last":2,
            "blob":fixture.git(["rev-parse", &format!("{first}:total.py")]).unwrap(),
            "test":"test_total.py", "test_blob":fixture.git(["rev-parse", &format!("{first}:test_total.py")]).unwrap(),
            "kind":"parsons", "selector":"test_add", "passed_tests":1, "recorded_at":1700000040, "image":"fixture"
        });
        fs::write(dir.join("pass.json"), serde_json::to_vec(&record).unwrap()).unwrap();
    };
    let lines_at = |revision: &str| {
        fixture
            .git(["checkout", "--quiet", "--detach", revision])
            .unwrap();
        let before = fixture.snapshot().unwrap();
        let report = Command::new(env!("CARGO_BIN_EXE_fogline"))
            .current_dir(&root)
            .env("FOGLINE_STATE_DIR", local.path())
            .args(["who", "total.py"])
            .output()
            .unwrap();
        assert!(
            report.status.success(),
            "{}",
            String::from_utf8_lossy(&report.stderr)
        );
        assert_eq!(before, fixture.snapshot().unwrap());
        serde_json::from_slice::<Value>(&report.stdout).unwrap()["verified_lines"]
            .as_u64()
            .unwrap()
    };
    emit(&docs);
    // Practice belongs to the code and the test that graded it, not to a
    // place in history: an earlier commit with the same bytes counts too.
    assert_eq!(
        lines_at(&first),
        2,
        "identical code and test count on an earlier revision"
    );
    fs::remove_file(state.join(&docs).join("pass.json")).unwrap();
    emit(&first);
    assert_eq!(
        lines_at(&docs),
        2,
        "editing a README preserves the learned source and test"
    );
    assert_eq!(
        lines_at(&new_test),
        0,
        "the altered test has not graded this learner"
    );
    assert_eq!(
        lines_at(&new_source),
        0,
        "the altered source requires fresh practice"
    );
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The folder that holds one revision's receipts: the repository is named by
/// the first commit of its main line, so every checkout and clone shares it.
/// This layout is a stored format, kept readable by later versions.
fn receipts_for(state: &Path, first_commit: &str, revision: &str) -> PathBuf {
    state
        .join("proofs")
        .join(hex(format!("first-commit\0{first_commit}").as_bytes()))
        .join(revision)
}

fn verified_lines(dir: &Path, state: &Path) -> u64 {
    let report = Command::new(env!("CARGO_BIN_EXE_fogline"))
        .current_dir(dir)
        .env("FOGLINE_STATE_DIR", state)
        .args(["who", "total.py"])
        .output()
        .expect("run fogline who");
    assert!(
        report.status.success(),
        "{}",
        String::from_utf8_lossy(&report.stderr)
    );
    serde_json::from_slice::<Value>(&report.stdout).expect("a JSON report")["verified_lines"]
        .as_u64()
        .expect("a count of verified lines")
}

#[test]
fn practice_survives_squash_merges_amended_commits_worktrees_and_clones() {
    let author = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    let builder = RepoBuilder::new().unwrap();
    builder.write("README.md", "Adds numbers\n").unwrap();
    let root = builder.commit(author, 1_700_000_000, "Start").unwrap();
    builder.start_branch("feature").unwrap();
    builder
        .write("total.py", "def total(a, b):\n    return a + b\n")
        .unwrap();
    builder
        .write(
            "test_total.py",
            "def test_total():\n    assert total(2, 3) == 5\n",
        )
        .unwrap();
    let practised = builder.commit(author, 1_700_000_100, "Add total").unwrap();
    builder.switch("main").unwrap();
    builder.write("NOTES.md", "Unrelated work\n").unwrap();
    builder.commit(author, 1_700_000_200, "Other work").unwrap();
    let fixture = builder.finish().unwrap();
    let state = tempfile::tempdir().unwrap();
    let dir = receipts_for(state.path(), &root, &practised);
    fs::create_dir_all(&dir).unwrap();
    let blob = |path: &str| {
        fixture
            .git(["rev-parse", &format!("{practised}:{path}")])
            .unwrap()
    };
    let receipt = json!({
        "session_id": "a".repeat(32), "first_commit": root, "head": practised,
        "path": "total.py", "blob": blob("total.py"), "symbol": "total", "first": 1, "last": 2,
        "kind": "predict", "test": "test_total.py", "test_blob": blob("test_total.py"),
        "selector": "test_total", "test_line": 2, "passed_tests": 1,
        "recorded_at": 1_700_000_300, "image": "sha256:fixture"
    });
    fs::write(dir.join("pass.json"), serde_json::to_vec(&receipt).unwrap()).unwrap();
    let checkout = fixture.path();
    let check = |at: &Path, expected: u64, why: &str| {
        let before = fixture.snapshot().unwrap();
        assert_eq!(verified_lines(at, state.path()), expected, "{why}");
        assert!(
            before == fixture.snapshot().unwrap(),
            "the scan wrote into {why}"
        );
    };

    // A squash merge makes a new commit that does not descend from the
    // practised one. Before the fix it showed nothing.
    fixture
        .git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "merge",
            "--quiet",
            "--squash",
            "feature",
        ])
        .unwrap();
    fixture
        .git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "--quiet",
            "-m",
            "Add total (squashed)",
        ])
        .unwrap();
    check(&checkout, 2, "a squash merge");

    // Amending the practised commit replaces it with a sibling.
    fixture.git(["checkout", "--quiet", "feature"]).unwrap();
    fixture
        .git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "--quiet",
            "--amend",
            "-m",
            "Add total, reworded",
        ])
        .unwrap();
    assert_ne!(fixture.git(["rev-parse", "HEAD"]).unwrap(), practised);
    check(&checkout, 2, "an amended commit");

    // A linked worktree is another folder of the same repository.
    let elsewhere = tempfile::tempdir().unwrap();
    let linked = elsewhere.path().join("linked");
    fixture
        .git([
            "worktree",
            "add",
            "--quiet",
            "--detach",
            linked.to_str().unwrap(),
            "main",
        ])
        .unwrap();
    check(&linked, 2, "a linked worktree");

    // A fresh clone shares the history, and so the practice.
    let clone = fixture.git_clone(&[]).unwrap();
    assert_eq!(
        verified_lines(&clone.path(), state.path()),
        2,
        "a fresh clone"
    );

    // A separate repository with byte-identical files is not the same
    // repository: it starts with no practice.
    let other = RepoBuilder::new().unwrap();
    other
        .write("total.py", "def total(a, b):\n    return a + b\n")
        .unwrap();
    other
        .write(
            "test_total.py",
            "def test_total():\n    assert total(2, 3) == 5\n",
        )
        .unwrap();
    other.commit(author, 1_700_000_400, "Copy").unwrap();
    let other = other.finish().unwrap();
    assert_eq!(
        verified_lines(&other.path(), state.path()),
        0,
        "another repository"
    );

    // A changed test needs new practice, wherever it is checked out.
    fs::write(
        linked.join("test_total.py"),
        "def test_total():\n    assert total(1, 3) == 4\n",
    )
    .unwrap();
    fixture
        .git([
            "-C",
            linked.to_str().unwrap(),
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "--quiet",
            "-am",
            "Change",
        ])
        .unwrap();
    assert_eq!(verified_lines(&linked, state.path()), 0, "a changed test");
}

/// Where receipts were filed before 2026-12-19: under the checkout's folder,
/// so practice in one repository was spread over its worktrees and clones.
fn old_receipts_for(state: &Path, checkout: &Path, revision: &str) -> PathBuf {
    let folder = checkout.canonicalize().expect("the checkout exists");
    state
        .join("proofs")
        .join(hex(folder.as_os_str().as_encoded_bytes()))
        .join(revision)
}

#[test]
fn old_receipts_from_other_folders_count_where_source_and_test_are_identical() {
    let author = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    let source = "def total(a, b):\n    return a + b\n\n\ndef double(a):\n    return total(a, a)\n\n\ndef half(a):\n    return a / 2\n";
    let test = "def test_total():\n    assert total(2, 3) == 5\n";
    let builder = RepoBuilder::new().unwrap();
    builder.write("total.py", source).unwrap();
    builder.write("test_total.py", test).unwrap();
    let practised = builder.commit(author, 1_700_000_000, "Add total").unwrap();
    builder.write("README.md", "Adds numbers\n").unwrap();
    let newest = builder.commit(author, 1_700_000_100, "Document").unwrap();
    let fixture = builder.finish().unwrap();
    let main = fixture.path();
    let clone = fixture.git_clone(&[]).unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    let linked = elsewhere.path().join("linked");
    fixture
        .git([
            "worktree",
            "add",
            "--quiet",
            "--detach",
            linked.to_str().unwrap(),
        ])
        .unwrap();

    let state = tempfile::tempdir().unwrap();
    let blob = |path: &str| fixture.git(["rev-parse", &format!("{practised}:{path}")]);
    let day = 86_400;
    let record = |checkout: &Path, symbol: &str, first: u32, recorded: u64, names_test: bool| {
        let dir = old_receipts_for(state.path(), checkout, &practised);
        fs::create_dir_all(&dir).unwrap();
        let mut receipt = json!({
            "session_id": hex(format!("{symbol}{recorded}").as_bytes()), "head": practised,
            "path": "total.py", "blob": blob("total.py").unwrap(), "symbol": symbol,
            "first": first, "last": first + 1, "kind": "predict", "test": "test_total.py",
            "test_blob": blob("test_total.py").unwrap(), "selector": "test_total",
            "passed_tests": 1, "recorded_at": recorded, "image": "sha256:fixture"
        });
        if !names_test {
            receipt.as_object_mut().unwrap().remove("test_blob");
        }
        let name = format!("{symbol}-{recorded}.json");
        fs::write(dir.join(name), serde_json::to_vec(&receipt).unwrap()).unwrap();
    };
    record(&linked, "total", 1, 20_000 * day, true);
    record(&clone.path(), "total", 1, 20_005 * day, true);
    record(&clone.path(), "double", 5, 20_005 * day, true);
    // The first receipts did not say which version of the test they passed.
    record(&clone.path(), "half", 9, 20_005 * day, false);
    // The worktree is gone, and nobody can tell what its folder was.
    fixture
        .git(["worktree", "remove", linked.to_str().unwrap()])
        .unwrap();

    let before = fixture.snapshot().unwrap();
    assert_eq!(
        verified_lines(&main, state.path()),
        4,
        "practice from a worktree and from a clone"
    );
    let queue = Command::new(env!("CARGO_BIN_EXE_fogline"))
        .args(["reviews", "--all", "--json", "--repo"])
        .arg(&main)
        .env("FOGLINE_STATE_DIR", state.path())
        .output()
        .unwrap();
    let queue: Value = serde_json::from_slice(&queue.stdout).unwrap();
    let days: Vec<_> = queue["reviews"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| (r["symbol"].as_str().unwrap(), r["reviewed_days"].as_u64()))
        .collect();
    // One schedule for `total`, from both folders.
    assert_eq!(days.len(), 2, "{days:?}");
    assert!(days.contains(&("total", Some(2))), "{days:?}");
    assert!(days.contains(&("double", Some(1))), "{days:?}");
    assert!(before == fixture.snapshot().unwrap(), "written into");

    // At the practised commit itself, the test can only be the same one.
    fixture
        .git(["checkout", "--quiet", "--detach", &practised])
        .unwrap();
    assert_eq!(verified_lines(&main, state.path()), 6, "the same commit");
    fixture
        .git(["checkout", "--quiet", "--detach", &newest])
        .unwrap();

    // These receipts do not say which repository they belong to, so identical
    // files are all there is to go by, even in a repository of its own.
    let other = RepoBuilder::new().unwrap();
    other.write("total.py", source).unwrap();
    other.write("test_total.py", test).unwrap();
    other.commit(author, 1_700_000_400, "Copy").unwrap();
    other
        .write("test_total.py", &(test.to_owned() + "\n"))
        .unwrap();
    other.commit(author, 1_700_000_500, "Change test").unwrap();
    other.write("test_total.py", test).unwrap();
    other
        .write("total.py", &source.replace("a + b", "b + a"))
        .unwrap();
    other.commit(author, 1_700_000_600, "Change code").unwrap();
    let other = other.finish().unwrap();
    for (revision, expected, why) in [
        ("main~2", 4, "identical files"),
        ("main~1", 0, "a changed test"),
        ("main", 0, "changed code"),
    ] {
        other
            .git(["checkout", "--quiet", "--detach", revision])
            .unwrap();
        let found = verified_lines(&other.path(), state.path());
        assert_eq!(found, expected, "{why}");
    }
}

/// Git stops with an error on a path that leads out of the repository. One
/// such receipt, in any folder, must not hide the others.
#[test]
fn a_receipt_with_a_path_outside_the_repository_is_skipped() {
    let builder = RepoBuilder::new().unwrap();
    builder
        .write("total.py", "def total(a, b):\n    return a + b\n")
        .unwrap();
    builder
        .write(
            "test_total.py",
            "def test_total():\n    assert total(2, 3) == 5\n",
        )
        .unwrap();
    let author = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    let head = builder.commit(author, 1_700_000_000, "Add total").unwrap();
    let fixture = builder.finish().unwrap();
    let blob = |path: &str| fixture.git(["rev-parse", &format!("HEAD:{path}")]).unwrap();
    let state = tempfile::tempdir().unwrap();
    let write = |folder: &Path, receipt: &Value| {
        fs::create_dir_all(folder).unwrap();
        fs::write(
            folder.join("receipt.json"),
            serde_json::to_vec(receipt).unwrap(),
        )
        .unwrap();
    };
    let good = json!({
        "session_id": "a".repeat(32), "first_commit": head, "head": head,
        "path": "total.py", "blob": blob("total.py"), "symbol": "total", "first": 1, "last": 2,
        "kind": "predict", "test": "test_total.py", "test_blob": blob("test_total.py"),
        "selector": "test_total", "passed_tests": 1, "recorded_at": 1_700_000_300,
        "image": "sha256:fixture"
    });
    write(&receipts_for(state.path(), &head, &head), &good);
    for field in ["path", "test"] {
        // The last one leads out on Windows only.
        for path in ["/etc/passwd", "../total.py", "", "a\0b.py", "C:/total.py"] {
            let mut odd = good.clone();
            odd["session_id"] = json!("b".repeat(32));
            odd["symbol"] = json!("odd");
            odd[field] = json!(path);
            write(&receipts_for(state.path(), "another", &head), &odd);
            let output = Command::new(env!("CARGO_BIN_EXE_fogline"))
                .args(["reviews", "--all", "--json", "--repo"])
                .arg(fixture.path())
                .env("FOGLINE_STATE_DIR", state.path())
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{field} {path:?}: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            let queue: Value = serde_json::from_slice(&output.stdout).unwrap();
            let reviews = queue["reviews"].as_array().unwrap();
            assert!(
                reviews.iter().any(|review| review["symbol"] == "total"),
                "{field} {path:?}: {queue}"
            );
        }
    }
}
