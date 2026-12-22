//! The full sweep performs independent baseline, reachability, wrong and
//! correct runs. All four verdicts must agree. Generation failures count.
use super::super::{runner::Sandbox, snapshot::Snapshot};
use super::*;
use std::path::{Path, PathBuf};

struct Case(&'static str, &'static str, &'static str);
const REPOS: &[(&str, &str, &[Case])] = &[
    (
        "codebaseqa",
        "f857867f16f3cd2ca38a6f2d84b23b328bddae47",
        &[
            Case(
                "apps/api/src/core/github/repo_manager.py",
                "parse_github_url",
                "predict",
            ),
            Case(
                "apps/api/src/core/github/repo_manager.py",
                "parse_github_url",
                "parsons",
            ),
            Case(
                "apps/api/src/core/github/repo_manager.py",
                "get_file_content",
                "predict",
            ),
            Case(
                "apps/api/src/core/github/repo_manager.py",
                "get_file_content",
                "parsons",
            ),
        ],
    ),
    (
        "codegraph",
        "69bbb389780410f43de7b514b90b2f7ba6b12584",
        &[
            Case(
                "src/search/identifier-segments.ts",
                "normalizeProseWord",
                "predict",
            ),
            Case(
                "src/search/identifier-segments.ts",
                "segmentLookupVariants",
                "predict",
            ),
            Case(
                "src/search/query-paths.ts",
                "queryMightContainPaths",
                "predict",
            ),
            Case(
                "src/search/identifier-segments.ts",
                "splitIdentifierSegments",
                "predict",
            ),
            Case(
                "src/search/identifier-segments.ts",
                "splitIdentifierSegments",
                "parsons",
            ),
            Case(
                "src/search/identifier-segments.ts",
                "segmentLookupVariants",
                "refix",
            ),
        ],
    ),
    (
        "graphify",
        "f51d46c63d6280a5906277b29b118dc2dd119991",
        &[
            Case("graphify/paths.py", "write_text_atomic", "predict"),
            Case("graphify/paths.py", "write_json_atomic", "predict"),
            Case("graphify/paths.py", "write_json_atomic", "parsons"),
        ],
    ),
    (
        "django",
        "f24f38c6b2825f15628c07bf2892f1664eed9361",
        &[
            Case("django/utils/termcolors.py", "colorize", "predict"),
            Case("django/utils/lorem_ipsum.py", "words", "predict"),
            Case("django/utils/lorem_ipsum.py", "words", "parsons"),
            Case("django/utils/lorem_ipsum.py", "sentence", "predict"),
            Case("django/utils/lorem_ipsum.py", "paragraph", "predict"),
        ],
    ),
    (
        "viewer",
        "2791aa77cba9b8f1aea652135d21965c3fff393c",
        &[
            Case("packages/viewer/src/source.ts", "readSource", "predict"),
            Case("packages/viewer/src/source.ts", "originAt", "parsons"),
            Case("packages/viewer/src/map/route.ts", "readRoute", "predict"),
        ],
    ),
];

pub(super) fn pinned_repo(workspace: &Path, corpus: &Path, project: &str, pin: &str) -> Repository {
    let path = if project == "viewer" {
        workspace.to_owned()
    } else {
        corpus.join(project)
    };
    let mut repo = fogline_core::repo::discover(&path).expect("pinned repository");
    // All trees, source blobs, historical diffs and test snapshots below read
    // this object, even if a contributor advances the worktree's branch.
    repo.head = pin.to_owned();
    repo
}

fn sweep(execute: bool) {
    let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let corpus = std::env::var_os("FOGLINE_DRILL_CORPUS")
        .map_or_else(|| workspace.join("bench/repos"), PathBuf::from);
    let sandbox =
        execute.then(|| Sandbox::connect().expect("local grader image and Docker Engine"));
    if let Some(engine) = &sandbox {
        eprintln!("grader {}", engine.image_id());
    }
    let mut passed = 0;
    let mut total = 0;
    for &(name, pin, cases) in REPOS {
        let repo = pinned_repo(&workspace, &corpus, name, pin);
        let files = fogline_core::files::list(&repo).expect("pinned files");
        let snapshot = execute.then(|| Snapshot::new(&repo, &files).expect("pinned snapshot"));
        for &Case(path, symbol, kind) in cases {
            total += 1;
            let (id, entry) = files
                .entries
                .iter()
                .enumerate()
                .find(|(_, e)| e.path == path)
                .expect("tracked target");
            let text = source(&repo, entry).expect("read target");
            let fun = structure::callables(entry, &text)
                .into_iter()
                .find(|f| f.symbol.name == symbol)
                .expect("actual callable");
            let result = (|| -> Result<(), String> {
                let mission = generate(&repo, &files, id, fun.symbol.start, Some(kind))?;
                let correct = mission.attempt(&mission.solution())?;
                let base = mission.baseline();
                let bad = mission.control();
                if base.contents != correct.contents || correct.contents == bad.contents {
                    return Err("source edit did not round-trip".into());
                }
                if let (Some(sandbox), Some(snapshot)) = (&sandbox, &snapshot) {
                    let baseline = sandbox.run(snapshot, &mission.test, None)?;
                    if baseline.outcome != "passed"
                        || baseline.passed != 1
                        || baseline.case.is_none()
                    {
                        return Err(format!("baseline {:?}", baseline));
                    }
                    let probe =
                        sandbox.run(snapshot, &mission.test, Some(mission.coverage_control()))?;
                    if !probe.confirms_target(&baseline) {
                        return Err(format!("coverage {:?}", probe));
                    }
                    let wrong = sandbox.run(snapshot, &mission.test, Some(&bad))?;
                    if wrong.outcome != "failed" || wrong.failed != 1 || wrong.case != baseline.case
                    {
                        return Err(format!("wrong {:?}", wrong));
                    }
                    let good = sandbox.run(snapshot, &mission.test, Some(&correct))?;
                    if good.outcome != "passed" || good.passed != 1 || good.case != baseline.case {
                        return Err(format!("correct {:?}", good));
                    }
                    eprintln!(
                        "    test {} [{}] baseline={} probe={} wrong={} correct={}",
                        mission.test.path,
                        mission.test.selector.as_deref().unwrap_or(""),
                        baseline.passed,
                        probe.failed,
                        wrong.failed,
                        good.passed
                    );
                }
                Ok(())
            })();
            if result.is_ok() {
                passed += 1
            }
            eprintln!(
                "{name}\t{kind}\t{symbol}\t{}\t{}",
                repo.head,
                result.err().unwrap_or_else(|| "ok".into())
            );
        }
    }
    eprintln!(
        "{} {passed}/{total}",
        if execute {
            "runner-validated"
        } else {
            "generated"
        }
    );
    assert!(
        passed * 100 >= 95 * total,
        "fewer than 95% of benchmark missions succeeded"
    );
}

#[test]
#[ignore = "requires four pinned full-history benchmark repositories"]
fn corpus_generation() {
    sweep(false)
}

#[test]
#[ignore = "requires four pinned repositories and a local no-network grader image"]
fn corpus_grading() {
    sweep(true)
}

fn jest_fixture() -> (fogline_testkit::Fixture, Repository, Files, usize) {
    use fogline_testkit::{Identity, RepoBuilder};
    let r = RepoBuilder::new().expect("temporary repository");
    r.write(
        "package.json",
        r#"{"devDependencies":{"jest":"*"},"scripts":{"test":"jest"}}"#,
    )
    .expect("manifest");
    r.write("count.js","function remaining(total, used) {\n  const difference = total - used;\n  return Math.max(0, difference);\n}\nmodule.exports = { remaining };\n").expect("function");
    r.write("__tests__/count.cjs", "const {remaining}=require('../count');\ndescribe('inventory',()=>{\n  test('never negative',()=>{expect(remaining(19,2)).toBe(17);});\n});\ndescribe('separate',()=>{test('never negative',()=>{expect(1).toBe(1);});});\n").expect("ordinary Jest suite");
    r.commit(
        Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        },
        1700000000,
        "Add stock counter",
    )
    .expect("commit");
    let fixture = r.finish().expect("fixture");
    let repo = fogline_core::repo::discover(&fixture.path()).expect("repository");
    let files = fogline_core::files::list(&repo).expect("files");
    let id = files
        .entries
        .iter()
        .position(|e| e.path == "count.js")
        .expect("target");
    (fixture, repo, files, id)
}

#[test]
fn selects_jest_for_project_globals_and_qualifies_the_suite() {
    let (_fixture, repo, files, id) = jest_fixture();
    let mission = generate(&repo, &files, id, 1, Some("predict")).expect("Jest exercise");
    assert_eq!(mission.test.runner, Runner::Jest);
    assert_eq!(
        mission.test.selector.as_deref(),
        Some("^inventory never negative$")
    );
    assert_eq!(
        mission
            .attempt(&mission.solution())
            .expect("answer")
            .contents,
        mission.baseline().contents
    );
}

#[test]
fn source_excerpt_preserves_complete_lines_and_the_focused_expression() {
    let lines = (1..=50)
        .map(|i| format!("const field{i} = readField({i});"))
        .collect::<Vec<_>>();
    let excerpt = excerpt("src/reader.ts", 101, &lines.join("\n"), 34, 10);
    assert!(excerpt.starts_with("src/reader.ts:101–150\n"));
    assert!(excerpt.contains("\n… lines "));
    assert!(excerpt.lines().any(|line| line == lines[34]));
    assert!(excerpt.lines().skip(1).all(|line| {
        line.starts_with("… ") || lines.iter().any(|source_line| source_line == line)
    }));
}

#[test]
fn finds_a_project_test_beyond_the_filename_search_window() {
    use fogline_testkit::{Identity, RepoBuilder};
    let r = RepoBuilder::new().expect("temporary repository");
    r.write(
        "library.py",
        "def remaining(total, used):\n    return max(0, total - used)\n",
    )
    .expect("function");
    for i in 0..50 {
        r.write(
            &format!("tests/test_a{i:02}.py"),
            "def test_empty_list():\n    assert len([]) == 0\n",
        )
        .expect("other project test");
    }
    r.write(
        "tests/test_stock.py",
        "from library import remaining\ndef test_never_negative():\n    assert remaining(19, 2) == 17\n",
    )
    .expect("related project test");
    r.commit(
        Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        },
        1700000000,
        "Add inventory tests",
    )
    .expect("commit");
    let fixture = r.finish().expect("fixture");
    let repo = fogline_core::repo::discover(&fixture.path()).expect("repository");
    let files = fogline_core::files::list(&repo).expect("files");
    let id = files
        .entries
        .iter()
        .position(|e| e.path == "library.py")
        .unwrap();
    let m = generate(&repo, &files, id, 1, Some("predict")).expect("distant test");
    assert_eq!(m.test.path, "tests/test_stock.py");
    assert_eq!(m.test.selector.as_deref(), Some("test_never_negative"));
}

#[test]
#[ignore = "requires the local network-disabled grader image with Jest installed"]
fn real_jest_grading() {
    let (_fixture, repo, files, id) = jest_fixture();
    let m = generate(&repo, &files, id, 1, Some("predict")).expect("Jest exercise");
    let sandbox = Sandbox::connect().expect("grader");
    let snapshot = Snapshot::new(&repo, &files).expect("snapshot");
    let base = sandbox.run(&snapshot, &m.test, None).expect("baseline");
    assert_eq!(base.passed, 1, "{base:?}");
    assert!(base.case.is_some());
    for (edit, ok, probe) in [
        (m.coverage_control().clone(), false, true),
        (m.control(), false, false),
        (m.attempt(&m.solution()).expect("answer"), true, false),
    ] {
        let v = sandbox
            .run(&snapshot, &m.test, Some(&edit))
            .expect("verdict");
        assert_eq!(v.case, base.case, "{v:?}");
        assert_eq!(v.passed, u32::from(ok), "{v:?}");
        assert_eq!(v.failed, u32::from(!ok), "{v:?}");
        assert_eq!(v.probe, probe, "{v:?}");
    }
}

fn wrapper_fixture() -> (fogline_testkit::Fixture, Repository, Files, usize) {
    use fogline_testkit::{Identity, RepoBuilder};
    let r = RepoBuilder::new().expect("temporary repository");
    r.write("inventory.py", "def _remaining(count):\n    available = count - 1\n    floor = max(0, available)\n    whole = int(floor)\n    return whole\n\ndef balance(count):\n    if count == 0:\n        return 0\n    return _remaining(count)\n").unwrap();
    r.write("tests/test_stock.py", "from inventory import balance\n\ndef test_empty():\n    assert balance(0) == 0\n\ndef test_stocked():\n    assert balance(4) == 3\n\ndef test_decoy():\n    # balance(4) appears only in prose.\n    assert 1 == 1\n").unwrap();
    r.commit(
        Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        },
        1700000000,
        "Add stock balances",
    )
    .unwrap();
    let fixture = r.finish().unwrap();
    let repo = fogline_core::repo::discover(&fixture.path()).unwrap();
    let files = fogline_core::files::list(&repo).unwrap();
    let id = files
        .entries
        .iter()
        .position(|e| e.path == "inventory.py")
        .unwrap();
    (fixture, repo, files, id)
}

#[test]
fn wrapper_calls_locate_tests_without_inventing_prediction_provenance() {
    let (_fixture, repo, files, id) = wrapper_fixture();
    let found: Vec<_> = candidates(&repo, &files, id, 1, Some("parsons"))
        .unwrap()
        .map(|m| m.unwrap().test.selector.unwrap())
        .collect();
    assert_eq!(found, ["test_empty", "test_stocked"]);
    assert!(
        candidates(&repo, &files, id, 1, Some("predict"))
            .unwrap()
            .all(|m| m.is_err())
    );
}

#[test]
#[ignore = "runs the selected project tests in the offline grader"]
fn real_wrapper_grading() {
    let (_fixture, repo, files, id) = wrapper_fixture();
    let sandbox = Sandbox::connect().unwrap();
    let snapshot = Snapshot::new(&repo, &files).unwrap();
    let mut checked = Vec::new();
    for m in candidates(&repo, &files, id, 1, Some("parsons")).unwrap() {
        let m = m.unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(90);
        let result = super::super::validate(
            &sandbox,
            &snapshot,
            &m,
            deadline,
            &super::super::Stop::default(),
        )
        .unwrap();
        let selector = m.test.selector.as_deref().unwrap();
        match selector {
            "test_empty" => assert!(result.is_err(), "the wrapper skipped the selected helper"),
            "test_stocked" => {
                let expected_case =
                    result.expect("project test reaches the helper and rejects a wrong edit");
                let correct = m.attempt(&m.solution()).unwrap();
                let verdict = sandbox.run(&snapshot, &m.test, Some(&correct)).unwrap();
                assert_eq!(verdict.passed, 1);
                assert_eq!(verdict.case.as_deref(), Some(expected_case.as_str()));
            }
            _ => panic!("unexpected project test"),
        }
        checked.push(selector.to_owned());
    }
    assert_eq!(checked, ["test_empty", "test_stocked"]);
}

#[test]
#[ignore = "requires the installed local Docker grader"]
fn real_constructor_prediction() {
    use fogline_testkit::{Identity, RepoBuilder};
    let r = RepoBuilder::new().unwrap();
    r.write("billing.py", "class Invoice:\n    def __init__(self, value):\n        self.total = value * 2\n\nclass Credit:\n    def __init__(self):\n        self.total = 0\n").unwrap();
    r.write("tests/test_payment.py", "from billing import Invoice, Credit\n\ndef test_sale():\n    bill = Invoice(7)\n    assert bill.total == 14\n\ndef test_other():\n    assert Credit().total == 0\n").unwrap();
    r.commit(
        Identity {
            name: "Fixture",
            email: "fixture@example.invalid",
        },
        1700000000,
        "Test invoice totals",
    )
    .unwrap();
    let fixture = r.finish().unwrap();
    let repo = fogline_core::repo::discover(&fixture.path()).unwrap();
    let files = fogline_core::files::list(&repo).unwrap();
    let file = files
        .entries
        .iter()
        .position(|e| e.path == "billing.py")
        .unwrap();
    let m = generate(&repo, &files, file, 2, Some("predict")).unwrap();
    assert_eq!(m.prompt.symbol, "__init__");
    assert_eq!(m.test.selector.as_deref(), Some("test_sale"));
    let sandbox = Sandbox::connect().unwrap();
    let snapshot = Snapshot::new(&repo, &files).unwrap();
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(90);
    let id = super::super::validate(
        &sandbox,
        &snapshot,
        &m,
        deadline,
        &super::super::Stop::default(),
    )
    .unwrap()
    .unwrap();
    let v = sandbox
        .run(&snapshot, &m.test, Some(&m.attempt(&m.solution()).unwrap()))
        .unwrap();
    assert_eq!(v.case.as_ref(), Some(&id));
    assert_eq!(v.passed, 1);
}

#[path = "availability.rs"]
mod availability;
