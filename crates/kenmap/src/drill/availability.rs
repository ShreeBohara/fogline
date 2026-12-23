//! Equal-size repository-stratified sample, independent of the exercise catalog.
use super::super::super::Stop;
use super::*;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::cell::OnceCell;
use std::time::{Duration, Instant};

#[derive(Default, Serialize)]
struct Row {
    repo: String,
    head: String,
    rank: usize,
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
    issued_kind: Option<String>,
    issued_case: Option<String>,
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
                // This keeps the name from before the rename (ADR-0010) on
                // purpose. It goes into the hash that orders the pool, so a
                // new value would pick other functions, and the committed
                // availability numbers could not be repeated.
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
        .enumerate()
        .map(|(i, (_, id, mut row))| {
            row.rank = skip + i + 1;
            (id, row)
        })
        .collect()
}

fn distinguish(
    checks: &mut Preflight<'_>,
    m: &Mission,
    row: &mut Row,
    run_deadline: Instant,
) -> Result<(), String> {
    let baseline = checks.run(&m.test, None)?;
    if baseline.passed != 1 || baseline.case.is_none() || baseline.outcome != "passed" {
        return Err(format!("baseline {:?}", baseline));
    }
    row.baseline = true;
    let probe = checks.run(&m.test, Some(m.coverage_control()))?;
    if !probe.confirms_target(&baseline) {
        return Err(format!("reachability {:?}", probe));
    }
    row.reached = true;
    // As the map does: every wrong answer it can name has to fail.
    for wrong in m.controls() {
        let check = checks.run(&m.test, Some(&wrong))?;
        if check.outcome != "failed" || check.failed != 1 || check.case != baseline.case {
            return Err(format!("wrong-control {:?}", check));
        }
    }
    let (sandbox, snapshot) = (checks.sandbox, checks.snapshot);
    let wrong = m.control();
    row.issued = true;
    row.issued_kind = Some(m.prompt.kind.clone());
    row.issued_case = baseline.case.clone();
    match sandbox.run_before(snapshot, &m.test, Some(&wrong), run_deadline) {
        Ok(v) if v.outcome == "failed" && v.failed == 1 && v.case == baseline.case => {
            row.wrong_rejected = true;
        }
        Ok(v) => row.notes.push(format!("fresh wrong answer {v:?}")),
        Err(e) => row.notes.push(format!("fresh wrong answer: {e}")),
    }
    let correct = m.attempt(&m.solution())?;
    match sandbox.run_before(snapshot, &m.test, Some(&correct), run_deadline) {
        Ok(v) if v.outcome == "passed" && v.passed == 1 && v.case == baseline.case => {
            row.correct_passed = true;
        }
        Ok(v) => row.notes.push(format!("fresh correct answer {v:?}")),
        Err(e) => row.notes.push(format!("fresh correct answer: {e}")),
    }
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
    let sandbox = execute.then(|| Sandbox::connect().expect("local grader"));
    if let Some(sandbox) = &sandbox {
        eprintln!("grader {}", sandbox.image_id());
    }
    let deadline = Instant::now() + Duration::from_secs(7200);
    let results = sample_round(skip, sandbox.as_ref(), deadline);
    assert_eq!(results.len(), 50);
    if execute {
        report(&results);
    }
}

#[test]
#[ignore = "preregistered sequential 60-issue audit, at most 550 sampled and two hours"]
fn extended_reliability() {
    let seconds = std::env::var("KENMAP_DRILL_RELIABILITY_SECONDS").map_or(7200, |s| {
        s.parse().expect("positive whole number of seconds")
    });
    assert!((1..=7200).contains(&seconds));
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let sandbox = Sandbox::connect().expect("local grader");
    eprintln!("grader {}; wall cap {seconds}s", sandbox.image_id());
    let mut results = Vec::new();
    for round in 0..11 {
        let skip = 20 + 10 * round;
        eprintln!(
            "starting round {}: ranks {} through {} per repository",
            round + 1,
            skip + 1,
            skip + 10
        );
        let batch = sample_round(skip, Some(&sandbox), deadline);
        let partial = batch.len() != 50;
        results.extend(batch);
        eprintln!(
            "round {} complete={} sampled_so_far={} issued_so_far={}",
            round + 1,
            !partial,
            results.len(),
            results.iter().filter(|r| r.issued).count()
        );
        if partial
            || Instant::now() >= deadline
            || results.iter().filter(|r| r.issued).count() >= 60
        {
            break;
        }
    }
    let distinct: std::collections::HashSet<_> = results
        .iter()
        .map(|r| (&r.repo, &r.head, &r.path, &r.symbol, r.start, r.end))
        .collect();
    assert_eq!(
        distinct.len(),
        results.len(),
        "every sampled declaration is distinct"
    );
    report(&results);
}

fn sample_round(skip: usize, sandbox: Option<&Sandbox>, run_deadline: Instant) -> Vec<Row> {
    let workspace = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let corpus = std::env::var_os("KENMAP_DRILL_CORPUS")
        .map_or_else(|| workspace.join("bench/repos"), PathBuf::from);
    let mut results = vec![];
    'projects: for &(project, pin, _) in REPOS {
        if Instant::now() >= run_deadline {
            break;
        }
        let repo = pinned_repo(&workspace, &corpus, project, pin);
        let files = kenmap_core::files::list(&repo).expect("files");
        let snapshot = OnceCell::new();
        for (id, mut row) in sample(project, &repo, &files, skip) {
            if Instant::now() >= run_deadline {
                break 'projects;
            }
            if row.supported {
                let deadline = run_deadline.min(Instant::now() + PREPARATION);
                let stop = Stop::default();
                match candidates(&repo, &files, id, row.start, None) {
                    Err(e) => row.notes.push(e),
                    Ok(candidates) => {
                        let mut checks = None;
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
                            let Some(sandbox) = sandbox else { continue };
                            if snapshot.get().is_none() {
                                match Snapshot::new(&repo, &files) {
                                    Ok(new) => drop(snapshot.set(new)),
                                    Err(e) => {
                                        row.notes.push(e);
                                        break;
                                    }
                                }
                            }
                            // One set of checks for all candidates, as in the
                            // map, so they share what the grader has said.
                            let checks = checks.get_or_insert_with(|| {
                                let snapshot = snapshot.get().expect("initialized snapshot");
                                Preflight::new(sandbox, snapshot, deadline, &stop)
                            });
                            match distinguish(checks, &m, &mut row, run_deadline) {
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
            let stage = if sandbox.is_some() {
                "SAMPLE"
            } else {
                "PROFILE"
            };
            eprintln!(
                "{stage} {}",
                serde_json::to_string(&row).expect("serialize sample row")
            );
            results.push(row);
        }
    }
    results
}

fn report(results: &[Row]) {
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
    let both = results
        .iter()
        .filter(|r| r.wrong_rejected && r.correct_passed)
        .count();
    eprintln!(
        "issued {issued}/{}, correct passed {correct}/{issued}, wrong rejected {wrong}/{issued}, both {both}/{issued}",
        results.len()
    );
}
