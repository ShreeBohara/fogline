//! The stdout and stderr contract of scan's JSON and timing flags.

use std::fs;
use std::path::Path;
use std::process::{Command, Output};

use fogline_testkit::f1;
use serde_json::Value;

fn fogline(dir: &Path) -> Command {
    let mut command = Command::new(
        std::env::var_os("FOGLINE_BIN").unwrap_or_else(|| env!("CARGO_BIN_EXE_fogline").into()),
    );
    command.current_dir(dir);
    command
}

fn success(output: &Output) -> &str {
    assert!(output.status.success(), "{output:?}");
    std::str::from_utf8(&output.stderr).expect("scan writes UTF-8 to stderr")
}

#[test]
fn json_is_the_same_manifest_for_defaults_subdirectories_and_worker_counts() {
    let fixture = f1::build().unwrap();
    let repo = fixture.path();
    let original = fixture.snapshot().unwrap();

    let first = fogline(&repo).args(["scan", "--json"]).output().unwrap();
    let stderr = success(&first);
    assert!(stderr.starts_with("fogline "));
    assert!(!stderr.contains("  timings"));
    assert!(first.stdout.ends_with(b"\n"));
    assert_eq!(
        first.stdout.iter().filter(|&&byte| byte == b'\n').count(),
        1
    );
    let manifest: Value = serde_json::from_slice(&first.stdout).unwrap();
    assert_eq!(manifest["schema"], "fogline.bundle/0");
    assert_eq!(manifest["repo"]["head"]["sha"], f1::HEAD);

    let other = fogline(&repo)
        .args(["scan", "src", "--jobs", "1", "--json"])
        .output()
        .unwrap();
    assert_eq!(success(&other), stderr);
    assert_eq!(other.stdout, first.stdout);
    assert_eq!(fixture.snapshot().unwrap(), original);
}

#[test]
fn json_out_and_timings_share_manifest_and_run_measurements() {
    let fixture = f1::build().unwrap();
    let temp = tempfile::tempdir().unwrap();
    let destination = temp.path().join("bundle");
    let output = fogline(&fixture.path())
        .args(["scan", "--json", "--timings", "--jobs", "64", "--out"])
        .arg(&destination)
        .output()
        .unwrap();
    let stderr = success(&output);
    assert_eq!(
        output.stdout,
        fs::read(destination.join("manifest.json")).unwrap()
    );

    let run: Value =
        serde_json::from_slice(&fs::read(destination.join("run.json")).unwrap()).unwrap();
    assert_eq!(run["jobs"], 64);
    assert_eq!(run["processes"], f1::COMMITS);
    let ms = &run["timings_ms"];
    let expected = format!(
        "  timings   discover {} ms, files {} ms, history {} ms, bundle {} ms, total {} ms ({} git processes for history)",
        ms["discover"], ms["files"], ms["history"], ms["bundle"], ms["total"], run["processes"],
    );
    assert!(stderr.lines().any(|line| line == expected), "{stderr}");
    assert!(
        stderr
            .lines()
            .last()
            .unwrap()
            .starts_with("  bundle    written to ")
    );
}

#[test]
fn global_timings_without_json_or_history_leave_stdout_empty() {
    let fixture = f1::build().unwrap();
    let output = fogline(&fixture.path())
        .args(["--timings", "scan", "--history", "none"])
        .output()
        .unwrap();

    let stderr = success(&output);
    assert!(output.stdout.is_empty());
    assert!(stderr.contains("history 0 ms, bundle 0 ms"), "{stderr}");
    assert!(stderr.contains("(0 git processes for history)"), "{stderr}");
}

#[test]
fn json_without_history_reports_the_scan_option() {
    let fixture = f1::build().unwrap();
    let output = fogline(&fixture.path())
        .args(["scan", "--json", "--history", "none"])
        .output()
        .unwrap();
    assert!(success(&output).contains("history   not read"));
    let manifest: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(manifest["options"]["history"], "none");
    assert_eq!(manifest["totals"]["commits"], 0);
}

#[test]
fn failure_leaves_stdout_empty_even_with_json_and_timings() {
    let fixture = f1::build().unwrap();
    for args in [
        ["scan", "--json", "--timings", "--jobs", "0"],
        ["scan", "--json", "--timings", "--out", "."],
    ] {
        let output = fogline(&fixture.path()).args(args).output().unwrap();
        assert_eq!(output.status.code(), Some(2), "{output:?}");
        assert!(output.stdout.is_empty());
        assert!(!output.stderr.is_empty());
    }
}
