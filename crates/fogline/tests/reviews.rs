//! The review queue consumes the original on-disk receipt format without migration.
use fogline_testkit::{Identity, RepoBuilder};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::fs;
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
fn later_commits_reuse_only_the_same_source_and_test_from_an_ancestor() {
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
    assert_eq!(
        lines_at(&first),
        0,
        "a future observation must not appear on its parent"
    );
    emit(&first);
    assert_eq!(lines_at(&docs), 2);
    // Only the ancestor has a receipt when checking the carry-forward path.
    fs::remove_file(state.join(&docs).join("pass.json")).unwrap();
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
