//! Coverage observations record project behavior without granting learner credit.
use fogline_testkit::{Fixture, Identity, RepoBuilder};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    io::Write,
    path::Path,
    process::{Command, Stdio},
};

fn digest(input: &[u8]) -> String {
    Sha256::digest(input)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn fixture() -> (Fixture, String, String) {
    let builder = RepoBuilder::new().expect("initialize coverage fixture");
    let identity = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    builder
        .write(
            "inventory.py",
            "def balance(stock):\n    remaining = stock - 1\n    return max(0, remaining)\n",
        )
        .expect("write inventory implementation");
    // A prediction never hides a whole number from -9 to 9, so expect a larger one.
    builder
        .write(
            "test_stock.py",
            "from inventory import balance\ndef test_balance():\n    assert balance(40) == 39\n",
        )
        .expect("write stock test");
    let first = builder
        .commit(identity, 1700000000, "Add inventory")
        .expect("commit initial source");
    builder
        .write("README.md", "Stock balances\n")
        .expect("write independent documentation");
    let later = builder
        .commit(identity, 1700000010, "Document inventory")
        .expect("commit later revision");
    (
        builder.finish().expect("finish coverage fixture"),
        first,
        later,
    )
}

fn command(repo: &Fixture, state: &Path, args: &[&str]) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_fogline"));
    cmd.current_dir(repo.path())
        .env("FOGLINE_STATE_DIR", state)
        .args(args);
    cmd
}

fn report(repo: &Fixture, state: &Path, args: &[&str]) -> Value {
    let result = command(repo, state, args)
        .output()
        .expect("run Fogline command");
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    serde_json::from_slice(&result.stdout).expect("read Fogline JSON")
}

fn no_credit(repo: &Fixture, state: &Path) {
    let who = report(repo, state, &["who", "inventory.py"]);
    assert_eq!(who["verified_lines"], 0);
    let queue = report(repo, state, &["reviews", "--all", "--json"]);
    assert_eq!(
        queue["reviews"]
            .as_array()
            .expect("review queue is an array")
            .len(),
        0
    );
}

fn edge(repo: &Fixture, head: &str) -> Value {
    json!({
        "head": head,
        "path": "inventory.py",
        "blob": repo.git(["rev-parse", "HEAD:inventory.py"]).expect("read source blob ID"),
        "symbol": "balance",
        "first": 1,
        "last": 3,
        "test": "test_stock.py",
        "test_blob": repo.git(["rev-parse", "HEAD:test_stock.py"]).expect("read test blob ID"),
        "selector": "test_balance",
        "runner": "pytest",
        "case": "1".repeat(64),
        "image": format!("sha256:{}", "2".repeat(64)),
        "guide_selectable": true
    })
}

#[test]
fn coverage_is_private_exact_revision_data_and_confers_no_score() {
    let (repo, first, later) = fixture();
    let local = tempfile::tempdir().unwrap();
    let state = local.path();
    repo.git(["checkout", "--quiet", "--detach", &first])
        .unwrap();
    let root = repo.path().canonicalize().unwrap();
    let key = digest(root.as_os_str().as_encoded_bytes());
    let family = state.join("coverage").join(key);
    let dir = family.join(&first);
    fs::create_dir_all(&dir).unwrap();
    let edge = edge(&repo, &first);
    let raw = serde_json::to_vec(&edge).unwrap();
    let filename = format!("{}.json", digest(&raw));
    fs::write(dir.join(&filename), &raw).unwrap();
    fs::write(dir.join("damaged.json"), &raw).unwrap();
    let mut stale = edge.clone();
    stale["test_blob"] = json!("0".repeat(40));
    let stale_bytes = serde_json::to_vec(&stale).unwrap();
    fs::write(
        dir.join(format!("{}.json", digest(&stale_bytes))),
        stale_bytes,
    )
    .unwrap();
    let before = repo.snapshot().unwrap();
    assert_eq!(
        report(&repo, state, &["coverage", "--json"])["edges"],
        json!([edge])
    );
    no_credit(&repo, state);
    let denied = command(&repo, &repo.path(), &["coverage", "--json"])
        .output()
        .unwrap();
    assert!(!denied.status.success());
    assert_eq!(repo.snapshot().unwrap(), before);
    repo.git(["checkout", "--quiet", "--detach", &later])
        .unwrap();
    fs::create_dir_all(family.join(&later)).unwrap();
    fs::write(family.join(&later).join(filename), raw).unwrap();
    assert_eq!(
        report(&repo, state, &["coverage", "--json"]),
        json!({"head":later,"edges":[]})
    );
    no_credit(&repo, state);
}

// Fingerprint every output file, including optional source and nested viewer assets.
// Only the scan's clock readings may vary between these two invocations.
fn output_files(dir: &Path) -> BTreeMap<std::path::PathBuf, String> {
    let mut files = BTreeMap::new();
    for item in fs::read_dir(dir).expect("list exported files") {
        let item = item.expect("read exported entry");
        let name = std::path::PathBuf::from(item.file_name());
        if item.file_type().expect("read exported file type").is_dir() {
            for (child, hash) in output_files(&item.path()) {
                files.insert(name.join(child), hash);
            }
        } else {
            let mut bytes = fs::read(item.path()).expect("read exported bytes");
            if name == Path::new("run.json") {
                let mut run: Value =
                    serde_json::from_slice(&bytes).expect("decode exported run metadata");
                let fields = run.as_object_mut().expect("run metadata is an object");
                fields.remove("started_at");
                fields.remove("timings_ms");
                bytes = serde_json::to_vec(&run).expect("encode normalized run metadata");
            }
            files.insert(name, digest(&bytes));
        }
    }
    files
}

#[test]
fn portable_outputs_do_not_depend_on_local_coverage_or_learner_receipts() {
    let (repo, _, head) = fixture();
    let local = tempfile::tempdir().unwrap();
    let empty = local.path().join("empty");
    let populated = local.path().join("populated");
    let key = digest(
        repo.path()
            .canonicalize()
            .unwrap()
            .as_os_str()
            .as_encoded_bytes(),
    );
    let coverage = populated.join("coverage").join(&key).join(&head);
    let proofs = populated.join("proofs").join(&key).join(&head);
    fs::create_dir_all(&coverage).unwrap();
    fs::create_dir_all(&proofs).unwrap();
    let observed = edge(&repo, &head);
    let bytes = serde_json::to_vec(&observed).unwrap();
    fs::write(coverage.join(format!("{}.json", digest(&bytes))), bytes).unwrap();
    let mut receipt = observed;
    for (field, value) in json!({
        "session_id": "local-fixture-session", "kind": "predict", "test_line": 3,
        "assertion": "assert private_receipt_fixture", "passed_tests": 1,
        "recorded_at": 1700000020
    })
    .as_object()
    .unwrap()
    {
        receipt[field] = value.clone();
    }
    fs::write(
        proofs.join(format!("{}.json", digest(b"local-fixture-session"))),
        serde_json::to_vec(&receipt).unwrap(),
    )
    .unwrap();
    assert_eq!(
        report(&repo, &populated, &["coverage", "--json"])["edges"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        report(&repo, &populated, &["who", "inventory.py"])["verified_lines"],
        3
    );
    no_credit(&repo, &empty);
    for args in [
        &["scan"][..],
        &["export"][..],
        &["export", "--include-source"][..],
    ] {
        let mut outputs = Vec::new();
        for state in [&empty, &populated] {
            let dest = tempfile::tempdir().unwrap();
            let output = command(&repo, state, args)
                .arg("--out")
                .arg(dest.path())
                .output()
                .unwrap();
            let stderr = String::from_utf8_lossy(&output.stderr);
            // A Rust-only checkout can build and test the CLI without installing the viewer.
            if args[0] == "export"
                && !output.status.success()
                && stderr.contains("This build has no viewer.")
            {
                assert!(fs::read_dir(dest.path()).unwrap().next().is_none());
                continue;
            }
            assert!(output.status.success(), "{stderr}");
            let files = output_files(dest.path());
            assert!(!files.is_empty());
            outputs.push(files);
        }
        if !outputs.is_empty() {
            assert_eq!(outputs.len(), 2);
            assert_eq!(outputs[0], outputs[1], "{args:?}");
        }
    }
}

#[test]
#[ignore = "runs network-disabled project tests in a local Docker grader"]
fn quitting_a_real_exercise_saves_only_the_confirmed_edge() {
    let (repo, first, later) = fixture();
    let local = tempfile::tempdir().unwrap();
    let state = local.path();
    repo.git(["checkout", "--quiet", "--detach", &first])
        .unwrap();
    let before = repo.snapshot().unwrap();
    for _ in 0..2 {
        let mut child = command(
            &repo,
            state,
            &[
                "drill",
                "inventory.py",
                "--line",
                "1",
                "--kind",
                "predict",
                "--json",
            ],
        )
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
        child.stdin.take().unwrap().write_all(b"quit\n").unwrap();
        let out = child.wait_with_output().unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let prompt: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(prompt["prompt"]["symbol"], "balance");
    }
    let map = report(&repo, state, &["coverage", "--json"]);
    let edges = map["edges"].as_array().unwrap();
    assert_eq!(edges.len(), 1);
    assert_eq!(edges[0]["test"], "test_stock.py");
    assert_eq!(edges[0]["selector"], "test_balance");
    assert_eq!(edges[0]["symbol"], "balance");
    assert_eq!(edges[0]["guide_selectable"], true);
    assert_eq!(edges[0]["case"].as_str().unwrap().len(), 64);
    assert!(!state.join("proofs").exists());
    no_credit(&repo, state);
    assert_eq!(repo.snapshot().unwrap(), before);
    repo.git(["checkout", "--quiet", "--detach", &later])
        .unwrap();
    assert_eq!(
        report(&repo, state, &["coverage", "--json"])["edges"],
        json!([])
    );
}
