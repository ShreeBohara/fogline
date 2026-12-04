//! Equal-size repository-stratified sample, independent of the exercise catalog.
use super::*;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};

#[derive(Default, Serialize)]
struct Row {
    repo: String,
    head: String,
    path: String,
    symbol: String,
    start: usize,
    end: usize,
    language: String,
    supported: bool,
    discovered: bool,
    generated: bool,
    baseline: bool,
    reached: bool,
    issued: bool,
    wrong_rejected: bool,
    correct_passed: bool,
    candidate_count: u32,
    tests: Vec<TestRun>,
    notes: Vec<String>,
}

fn eligible(project: &str, file: &FileEntry) -> bool {
    if project == "viewer" && !file.path.starts_with("packages/viewer/src/") {
        return false;
    }
    if file
        .path
        .split('/')
        .any(|p| matches!(p, "tests" | "test" | "spec" | "specs" | "__tests__"))
    {
        return false;
    }
    let basename = file.path.rsplit('/').next().unwrap_or(&file.path);
    !(discovery::is_test(&file.path, Runner::Pytest)
        || discovery::is_test(&file.path, Runner::Vitest)
        || basename.ends_with("_test.go")
        || basename.ends_with("Test.java")
        || basename.ends_with("Tests.java"))
}

fn sample(project: &str, repo: &Repository, files: &Files, skip: usize) -> Vec<(usize, Row)> {
    let index = structure::index(repo, files).expect("pinned source outlines");
    let mut pool = Vec::new();
    for item in index.files {
        let entry = &files.entries[item.id];
        if !eligible(project, entry) {
            continue;
        }
        for symbol in item.symbols {
            if !matches!(symbol.kind, "function" | "method") {
                continue;
            }
            let key = [
                "fogline-availability-v1",
                &repo.head,
                &entry.path,
                &symbol.name,
                &symbol.start.to_string(),
                &symbol.end.to_string(),
            ]
            .join("\0");
            let language = entry.language.unwrap_or("Unknown");
            let row = Row {
                repo: project.into(),
                head: repo.head.clone(),
                path: entry.path.clone(),
                symbol: symbol.name,
                start: symbol.start,
                end: symbol.end,
                language: language.into(),
                supported: matches!(language, "Python" | "TypeScript" | "JavaScript"),
                ..Row::default()
            };
            pool.push((Sha256::digest(key), item.id, row));
        }
    }
    pool.sort_by_key(|candidate| candidate.0);
    eprintln!("{project}: {} eligible callable declarations", pool.len());
    assert!(pool.len() >= skip + 10);
    pool.into_iter()
        .skip(skip)
        .take(10)
        .map(|(_, id, r)| (id, r))
        .collect()
}

fn distinguish(
    sandbox: &Sandbox,
    snapshot: &Snapshot,
    m: &Mission,
    row: &mut Row,
    deadline: Instant,
) -> Result<(), String> {
    let baseline = sandbox.run_before(snapshot, &m.test, None, deadline)?;
    if baseline.passed != 1 || baseline.case.is_none() || baseline.outcome != "passed" {
        return Err(format!("baseline {:?}", baseline));
    }
    row.baseline = true;
    let probe = sandbox.run_before(snapshot, &m.test, Some(m.coverage_control()), deadline)?;
    if !probe.confirms_target(&baseline) {
        return Err(format!("reachability {:?}", probe));
    }
    row.reached = true;
    let wrong = m.control();
    let check = sandbox.run_before(snapshot, &m.test, Some(&wrong), deadline)?;
    if check.outcome != "failed" || check.failed != 1 || check.case != baseline.case {
        return Err(format!("wrong-control {:?}", check));
    }
    row.issued = true;
    let wrong_answer = sandbox.run(snapshot, &m.test, Some(&wrong))?;
    row.wrong_rejected = wrong_answer.outcome == "failed"
        && wrong_answer.failed == 1
        && wrong_answer.case == baseline.case;
    let correct = m.attempt(m.solution())?;
    let answer = sandbox.run(snapshot, &m.test, Some(&correct))?;
    row.correct_passed =
        answer.outcome == "passed" && answer.passed == 1 && answer.case == baseline.case;
    Ok(())
}

#[test]
#[ignore = "requires the pinned corpus, its local grader image and Docker"]
fn blind_availability() {
    run_sample(0, true);
}

#[test]
#[ignore = "reserved held-out sample; requires the pinned corpus and local Docker grader"]
fn heldout_availability() {
    run_sample(10, true);
}

#[test]
#[ignore = "lists Git-derived test profiles for diagnosing the first benchmark sample"]
fn inspect_sample_tests() {
    run_sample(0, false);
}

fn run_sample(skip: usize, execute: bool) {
    let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let corpus = std::env::var_os("FOGLINE_DRILL_CORPUS")
        .map_or_else(|| workspace.join("bench/repos"), PathBuf::from);
    let sandbox = execute.then(|| Sandbox::connect().expect("local grader"));
    let mut results = vec![];
    if let Some(sandbox) = &sandbox {
        eprintln!("grader {}", sandbox.image_id());
    }
    for &(project, pin, _) in REPOS {
        let repo = pinned_repo(&workspace, &corpus, project, pin);
        let files = fogline_core::files::list(&repo).expect("files");
        let mut snapshot = None;
        for (id, mut row) in sample(project, &repo, &files, skip) {
            if row.supported {
                let deadline = Instant::now() + Duration::from_secs(90);
                match candidates(&repo, &files, id, row.start, None) {
                    Err(e) => row.notes.push(e),
                    Ok(candidates) => {
                        for candidate in candidates {
                            if Instant::now() >= deadline {
                                row.notes.push("candidate deadline".into());
                                break;
                            }
                            row.discovered = true;
                            row.candidate_count += 1;
                            let m = match candidate {
                                Ok(m) => m,
                                Err(e) => {
                                    row.notes.push(e);
                                    continue;
                                }
                            };
                            if m.prompt.symbol != row.symbol
                                || m.prompt.start != row.start
                                || m.prompt.end != row.end
                            {
                                row.notes.push("ambiguous callable at selected line".into());
                                continue;
                            }
                            row.generated = true;
                            row.tests.push(m.test.clone());
                            let Some(sandbox) = &sandbox else { continue };
                            let snapshot = snapshot.get_or_insert_with(|| {
                                Snapshot::new(&repo, &files).expect("pinned snapshot")
                            });
                            match distinguish(sandbox, snapshot, &m, &mut row, deadline) {
                                Ok(()) => break,
                                Err(e) => {
                                    row.notes.push(e);
                                    if row.issued {
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
            let stage = if execute { "SAMPLE" } else { "PROFILE" };
            eprintln!(
                "{stage} {}",
                serde_json::to_string(&row).expect("serialize sample row")
            );
            results.push(row);
        }
    }
    assert_eq!(results.len(), 50);
    if !execute {
        return;
    }
    for &(project, _, _) in REPOS {
        let count = |stage: fn(&Row) -> bool| {
            results
                .iter()
                .filter(|r| r.repo == project && stage(r))
                .count()
        };
        eprintln!(
            "{project}: sampled={} supported={} discovered={} generated={} baseline={} reached={} issued={} wrong_rejected={} correct_passed={}",
            count(|_| true),
            count(|r| r.supported),
            count(|r| r.discovered),
            count(|r| r.generated),
            count(|r| r.baseline),
            count(|r| r.reached),
            count(|r| r.issued),
            count(|r| r.wrong_rejected),
            count(|r| r.correct_passed)
        );
    }
    let issued = results.iter().filter(|r| r.issued).count();
    let correct = results.iter().filter(|r| r.correct_passed).count();
    let wrong = results.iter().filter(|r| r.wrong_rejected).count();
    eprintln!(
        "issued {issued}/50, correct passed {correct}/{issued}, wrong rejected {wrong}/{issued}"
    );
}
