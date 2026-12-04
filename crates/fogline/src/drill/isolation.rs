//! Reads the process's own Linux status from an ordinary project test. This
//! exercises the same Snapshot and Sandbox code that the web request uses.
use super::{
    mission::{Runner, TestRun},
    runner::Sandbox,
    snapshot::Snapshot,
};
use fogline_testkit::{Identity, RepoBuilder};

#[test]
#[ignore = "requires the local offline grader image"]
fn container_reports_its_isolation_and_preserves_the_checkout() {
    let builder = RepoBuilder::new().expect("fixture");
    builder
        .write(
            "test_runtime.py",
            r#"import os
from pathlib import Path

def test_local_runtime():
    assert os.getuid() == 65534
    status = dict(line.split(":", 1) for line in Path("/proc/self/status").read_text().splitlines())
    assert int(status["CapEff"].strip(), 16) == 0
    assert status["NoNewPrivs"].strip() == "1"
    # Docker Desktop can expose dormant tunnel devices in an isolated netns.
    interfaces = [p for p in Path("/sys/class/net").iterdir() if (p / "flags").is_file()]
    assert {p.name for p in interfaces if int((p / "flags").read_text(), 16) & 1} == {"lo"}
    assert not Path("/proc/net/route").read_text().splitlines()[1:]
    assert os.statvfs("/").f_flag & os.ST_RDONLY
    assert not Path("/work/tree/.git").exists()
    assert not Path("/var/run/docker.sock").exists()
    assert not Path("untracked.txt").exists()
    Path("scratch.txt").write_text("created only in tmpfs")
"#,
        )
        .expect("test");
    builder
        .commit(
            Identity {
                name: "Fixture",
                email: "fixture@example.invalid",
            },
            1_700_000_000,
            "Add runtime test",
        )
        .expect("commit");
    let f = builder.finish().expect("fixture");
    std::fs::write(f.path().join("untracked.txt"), "working tree only").expect("untracked");
    let before = f.snapshot().expect("before");
    let repo = fogline_core::repo::discover(&f.path()).expect("repo");
    let files = fogline_core::files::list(&repo).expect("files");
    let input = Snapshot::new(&repo, &files).expect("snapshot");
    let run = TestRun {
        runner: Runner::Pytest,
        cwd: ".".into(),
        path: "test_runtime.py".into(),
        selector: Some("test_local_runtime".into()),
        isolated: false,
    };
    let verdict = Sandbox::connect()
        .expect("local image")
        .run(&input, &run, None)
        .expect("run");
    assert_eq!(verdict.passed, 1, "{verdict:?}");
    assert_eq!(before, f.snapshot().expect("after"));
}
