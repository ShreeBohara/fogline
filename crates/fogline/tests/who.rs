//! Public command contract for records that predate a rename and line shift.
#![allow(clippy::unwrap_used)]

use std::process::Command;

use fogline_testkit::{Identity, RepoBuilder};
use serde_json::{Value, json};

#[test]
fn records_resolve_at_their_own_coordinates_and_keep_commit_evidence() {
    let builder = RepoBuilder::new().unwrap();
    let person = Identity {
        name: "Example",
        email: "private@example.invalid",
    };
    builder
        .write(
            "old.txt",
            "one old line\ntwo old lines\nthree old lines\nfour old lines\n",
        )
        .unwrap();
    let old = builder.commit(person, 1_700_000_000, "original").unwrap();
    builder.rename("old.txt", "latest.txt").unwrap();
    builder
        .write(
            "latest.txt",
            "inserted\none old line\ntwo old lines\nthree old lines\nfour old lines\n",
        )
        .unwrap();
    builder.write("neighbor", "changed together\n").unwrap();
    let head = builder
        .commit(
            person,
            1_700_100_000,
            "update\n\nCo-authored-by: Claude <noreply@anthropic.com>\n",
        )
        .unwrap();
    let fixture = builder.finish().unwrap();
    let note = format!(
        "old.txt\n  0123456789abcdef 1-2\n---\n{}",
        json!({
            "schema_version":"authorship/3.0.0", "base_commit_sha":old,
            "prompts":{"0123456789abcdef":{"human_author":"private@example.invalid"}}
        })
    );
    fixture
        .git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "notes",
            "--ref=refs/notes/ai",
            "add",
            "-m",
            &note,
            &old,
        ])
        .unwrap();
    let temp = tempfile::tempdir().unwrap();
    fixture
        .git([
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "notes",
            "--ref=refs/notes/ai",
            "add",
            "-m",
            "unsupported fixture note",
            &head,
        ])
        .unwrap();
    let trace = temp.path().join("trace.json");
    let mut record = json!({
        "version":"0.1.0","id":"99f980bf-b132-4502-9ee0-b373fb970e7f",
        "timestamp":"2026-11-20T10:00:00Z","vcs":{"type":"git","revision":old},
        "files":[{"path":"old.txt","conversations":[{"url":"https://unused.invalid/secret",
            "ranges":[{"start_line":1,"end_line":1,"contributor":{"type":"unknown"}},
                      {"start_line":2,"end_line":2,"contributor":{"type":"human"}},
                      {"start_line":3,"end_line":3,"contributor":{"type":"mixed"}}]}]}]
    });
    std::fs::write(&trace, record.to_string()).unwrap();
    let before = fixture.snapshot().unwrap();
    let run = |format: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_fogline"))
            .args(["who", "latest.txt", "--repo"])
            .arg(fixture.path())
            .arg("--agent-trace")
            .arg(&trace)
            .args(format)
            .output()
            .unwrap()
    };
    let output = run(&[]);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let bytes = String::from_utf8(output.stdout).unwrap();
    assert!(
        String::from_utf8_lossy(&output.stderr).contains(&format!("skipped Git AI note at {head}"))
    );
    assert!(!bytes.contains("private@example") && !bytes.contains("unused.invalid"));
    assert_eq!(run(&["--format", "json"]).stdout, bytes.as_bytes());
    for (format, heading) in [
        ("terminal", "Line origins"),
        ("markdown", "## Line origins"),
    ] {
        let rendered = run(&["--format", format]);
        assert!(rendered.status.success());
        let text = String::from_utf8(rendered.stdout).unwrap();
        assert!(text.lines().any(|line| line == heading));
        for expected in [
            "conflicting-records",
            "agent-trace",
            "5/5 lines",
            "neighbor",
            &head,
            &old,
        ] {
            assert!(text.contains(expected));
        }
        assert!(!text.contains("private@example") && !text.contains("unused.invalid"));
    }
    let report: Value = serde_json::from_str(&bytes).unwrap();
    assert_eq!(report["head"], head);
    assert_eq!(report["evidence_model"], "fogline.evidence/2");
    assert_eq!(report["evidence_score"], 0.0);
    assert_eq!(report["lines"], 5);
    for (i, (source, class, origin)) in [
        ("commit", "agent-attributed", &head),
        ("git-ai", "agent-attributed", &old),
        ("conflicting-records", "unknown", &old),
        ("agent-trace", "mixed", &old),
        ("commit", "unsigned", &old),
    ]
    .into_iter()
    .enumerate()
    {
        let range = &report["ranges"][i];
        assert_eq!(range["first_line"], i + 1);
        assert_eq!(range["last_line"], i + 1);
        assert_eq!(range["origin_commit"], origin.as_str());
        assert_eq!(
            range["attribution"],
            json!({"source":source,"class":class,"revision":origin})
        );
    }
    assert_eq!(
        report["metrics"]["ownership"]["largest_share"],
        json!({"numerator":5,"denominator":5})
    );
    assert_eq!(
        report["metrics"]["co_changes"],
        json!([{"path":"neighbor","commits":1}])
    );
    assert_eq!(report["metrics"]["age_days"], 0);
    // A positive HEAD statement overrides the older note. Unknown at HEAD
    // still permits a specific record at the original line coordinate.
    record["vcs"]["revision"] = json!(head);
    record["files"][0]["path"] = json!("latest.txt");
    record["files"][0]["conversations"][0]["ranges"] = json!([
        {"start_line":2, "end_line":2, "contributor":{"type":"human"}},
        {"start_line":3, "end_line":4, "contributor":{"type":"unknown"}}
    ]);
    std::fs::write(&trace, record.to_string()).unwrap();
    let current = run(&[]);
    assert!(current.status.success());
    let report: Value = serde_json::from_slice(&current.stdout).unwrap();
    let one_of_five_human = 0.55 / 5.0;
    assert!((report["evidence_score"].as_f64().unwrap() - one_of_five_human).abs() < 1e-12);
    assert_eq!(report["verified_lines"], 0);
    assert_eq!(
        report["ranges"][1]["attribution"],
        json!({"revision":head,"source":"agent-trace","class":"human"})
    );
    assert_eq!(
        report["ranges"][2]["attribution"],
        json!({"revision":old,"source":"git-ai","class":"agent-attributed"})
    );
    assert_eq!(
        report["ranges"][3]["attribution"],
        json!({"revision":head,"source":"agent-trace","class":"unknown"})
    );
    record["vcs"]["revision"] = json!("f".repeat(40));
    std::fs::write(trace.as_path(), record.to_string()).unwrap();
    let invalid = run(&[]);
    assert!(!invalid.status.success());
    assert!(invalid.stdout.is_empty());
    assert_eq!(before, fixture.snapshot().unwrap());
}

#[test]
fn replacement_refs_cannot_substitute_a_different_tree_under_a_recorded_sha() {
    let b = RepoBuilder::new().unwrap();
    let person = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    b.write("file", "original line\n").unwrap();
    let original = b.commit(person, 1_700_000_000, "original").unwrap();
    b.write("file", "some other tree\nwith two lines\n")
        .unwrap();
    let other = b.commit(person, 1_700_000_100, "other").unwrap();
    let f = b.finish().unwrap();
    f.git(["checkout", "--detach", &original]).unwrap();
    f.git(["replace", &original, &other]).unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_fogline"))
        .args(["who", "file", "--repo"])
        .arg(f.path())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let report: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(report["head"], original);
    assert_eq!(report["lines"], 1);
    assert_eq!(report["ranges"][0]["origin_commit"], original);
}

#[test]
fn shallow_history_only_credits_lines_with_an_observed_change() {
    let builder = RepoBuilder::new().unwrap();
    let author = Identity {
        name: "Fixture",
        email: "fixture@example.invalid",
    };
    let agent = "edit\n\nCo-authored-by: Claude <noreply@anthropic.com>";
    builder.write("file", "older\n").unwrap();
    builder.commit(author, 1_700_000_000, "root").unwrap();
    builder.write("file", "older\nboundary edit\n").unwrap();
    let boundary = builder.commit(author, 1_700_000_100, agent).unwrap();
    builder
        .write("file", "older\nboundary edit\nvisible edit\n")
        .unwrap();
    let head = builder.commit(author, 1_700_000_200, agent).unwrap();
    let shallow = builder
        .finish()
        .unwrap()
        .git_clone(&["--depth", "2", "--no-local"])
        .unwrap();
    let before = shallow.snapshot().unwrap();

    let out = Command::new(env!("CARGO_BIN_EXE_fogline"))
        .args(["who", "file", "--repo"])
        .arg(shallow.path())
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let report: Value = serde_json::from_slice(&out.stdout).unwrap();
    let older = &report["ranges"][0];
    assert_eq!(older["last_line"], 2);
    assert_eq!(older["origin_class"], "unknown");
    assert_eq!(
        older["attribution"],
        json!({"class":"unknown","revision":boundary,"source":"shallow-boundary"})
    );
    assert_eq!(
        report["ranges"][1]["attribution"],
        json!({"class":"agent-attributed","revision":head,"source":"commit"})
    );
    assert_eq!(report["metrics"]["ownership"]["unidentified_lines"], 2);

    let temp = tempfile::tempdir().unwrap();
    let bundle = temp.path().join("map");
    let out = Command::new(env!("CARGO_BIN_EXE_fogline"))
        .arg("scan")
        .arg(shallow.path())
        .arg("--out")
        .arg(&bundle)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let files: Value =
        serde_json::from_slice(&std::fs::read(bundle.join("files.json")).unwrap()).unwrap();
    assert!(files.get("surviving_agent").is_none());
    assert!(files.get("surviving_automation").is_none());
    assert_eq!(files["added"], json!([1]));
    assert!(shallow.snapshot().unwrap() == before);
}
